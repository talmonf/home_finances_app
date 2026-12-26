import type { DefaultSession, NextAuthOptions, User as NextAuthUser } from "next-auth";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { getServerSession } from "next-auth/next";
import CredentialsProvider from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { PrismaClient } from "@/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import pg from "pg";
import {
  DEFAULT_HOUSEHOLD_DATE_DISPLAY_FORMAT,
  normalizeHouseholdDateDisplayFormat,
  type HouseholdDateDisplayFormat,
} from "@/lib/household-date-format";
import { LOGIN_UI_LANGUAGE_COOKIE } from "@/lib/login-ui-language-cookie";
import { DEFAULT_UI_LANGUAGE, normalizeUiLanguage, type UiLanguage } from "@/lib/ui-language";
import { SESSION_OBFUSCATE_COOKIE } from "@/lib/session-obfuscate-cookie";
import { householdMemberLoginPath } from "@/lib/household-member-login-path";
import { isPasswordExpired } from "@/lib/password-policy";
import { accountEmailEquals, normalizeAccountEmail } from "@/lib/account-email";

const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClient;
};

function createPrismaClient() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error("DATABASE_URL environment variable is not set");
  }

  const pool = new pg.Pool({
    connectionString: url,
  });

  const adapter = new PrismaPg(pool);

  return new PrismaClient({ adapter });
}

export const prisma = globalForPrisma.prisma ?? createPrismaClient();

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}

declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      role: "admin" | "member";
      householdId?: string | null;
      isSuperAdmin?: boolean;
      passwordActionRequired?: boolean;
    } & DefaultSession["user"];
  }

  interface User {
    id: string;
    role: "admin" | "member";
    householdId?: string | null;
    isSuperAdmin?: boolean;
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    id?: string;
    role?: "admin" | "member";
    householdId?: string | null;
    isSuperAdmin?: boolean;
    passwordActionRequired?: boolean;
  }
}

async function resolveUiLanguageForSignIn(
  credentials: Record<string, unknown>,
): Promise<UiLanguage> {
  const raw = credentials.ui_language;
  if (raw === "en" || raw === "he") {
    return raw;
  }
  if (typeof raw === "string") {
    return normalizeUiLanguage(raw);
  }

  const cookieStore = await cookies();
  const cookieLang = cookieStore.get(LOGIN_UI_LANGUAGE_COOKIE)?.value;
  if (cookieLang === "en" || cookieLang === "he") {
    return cookieLang;
  }

  return DEFAULT_UI_LANGUAGE;
}

async function computePasswordActionRequired(
  userId: string,
  isSuperAdmin: boolean,
): Promise<boolean> {
  if (isSuperAdmin) {
    const row = await prisma.super_admins.findUnique({
      where: { id: userId },
      select: { must_change_password: true, password_changed_at: true },
    });
    if (!row) return false;
    return row.must_change_password || isPasswordExpired(row.password_changed_at);
  }

  const row = await prisma.users.findUnique({
    where: { id: userId },
    select: { must_change_password: true, password_changed_at: true },
  });
  if (!row) return false;
  return row.must_change_password || isPasswordExpired(row.password_changed_at);
}

export const authOptions: NextAuthOptions = {
  useSecureCookies: process.env.NODE_ENV === "production",
  session: {
    strategy: "jwt",
    // 2 hours of inactivity (rolling expiry)
    maxAge: 2 * 60 * 60, // 2 hours in seconds
    // How often to write the session back, in seconds.
    // Keeps active users signed in while enforcing the 2-hour idle timeout.
    updateAge: 30 * 60, // 30 minutes
  },
  providers: [
    CredentialsProvider({
      name: "Email and Password",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
        ui_language: { label: "UI language", type: "text" },
      },
      async authorize(credentials) {
        if (!credentials?.email || !credentials.password) {
          return null;
        }

        const creds = credentials as Record<string, unknown>;
        const email = normalizeAccountEmail(credentials.email);
        if (!email) {
          return null;
        }

        const superAdmin = await prisma.super_admins.findFirst({
          where: { email: accountEmailEquals(email) },
        });

        if (superAdmin) {
          const valid = await bcrypt.compare(
            credentials.password,
            superAdmin.password_hash,
          );
          if (!valid) return null;

          return {
            id: superAdmin.id,
            name: superAdmin.full_name,
            email: superAdmin.email,
            role: "admin",
            householdId: null,
            isSuperAdmin: true,
          };
        }

        const user = await prisma.users.findFirst({
          where: { email: accountEmailEquals(email) },
          include: { household: true },
        });

        if (!user || !user.is_active) {
          return null;
        }

        const valid = await bcrypt.compare(
          credentials.password,
          user.password_hash,
        );
        if (!valid) return null;

        const loginUiLanguage = await resolveUiLanguageForSignIn(creds);
        await prisma.users.update({
          where: { id: user.id },
          data: { ui_language: loginUiLanguage },
        });

        return {
          id: user.id,
          name: user.full_name,
          email: user.email,
          role: user.role,
          householdId: user.household_id,
          isSuperAdmin: false,
        };
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        const u = user as NextAuthUser & {
          id: string;
          role: "admin" | "member";
          householdId?: string | null;
          isSuperAdmin?: boolean;
        };
        token.id = u.id;
        token.sub = u.id;
        token.role = u.role;
        token.householdId = u.householdId ?? null;
        token.isSuperAdmin = u.isSuperAdmin ?? false;
      }

      const userId = (token.id as string | undefined) ?? (token.sub as string | undefined);
      const isSuperAdmin = (token.isSuperAdmin as boolean) ?? false;
      if (userId) {
        token.passwordActionRequired = await computePasswordActionRequired(userId, isSuperAdmin);
      } else {
        token.passwordActionRequired = false;
      }

      return token;
    },
    async session({ session, token }) {
      if (session.user) {
        session.user.id = token.id as string;
        session.user.role = (token.role as "admin" | "member") ?? "member";
        session.user.householdId = (token.householdId as string | null) ?? null;
        session.user.isSuperAdmin = (token.isSuperAdmin as boolean) ?? false;
        session.user.passwordActionRequired = (token.passwordActionRequired as boolean) ?? false;
      }
      return session;
    },
  },
  pages: {
    signIn: "/login",
  },
};

export function getAuthSession() {
  return getServerSession(authOptions);
}

export async function requireSuperAdmin() {
  const session = await getAuthSession();
  if (!session?.user?.isSuperAdmin) {
    throw new Error("Not authorized");
  }
  return session;
}

export async function requireHouseholdAdmin() {
  const session = await getAuthSession();
  if (!session?.user || session.user.isSuperAdmin) {
    throw new Error("Not authorized");
  }
  if (session.user.role !== "admin") {
    throw new Error("Not authorized");
  }
  return session;
}

export async function requireHouseholdMember() {
  const session = await getAuthSession();
  if (session?.user && !session.user.isSuperAdmin) {
    return session;
  }

  const headerList = await headers();
  const pathname = headerList.get("x-pathname") ?? "";
  // API callers expect an error response. Pages and actions should send the
  // visitor to sign in instead of an uncaught "Not authorized" crash.
  if (pathname.startsWith("/api/")) {
    throw new Error("Not authorized");
  }

  console.warn("[auth] household page requires a household account", {
    pathname: pathname || "/",
    signedIn: Boolean(session?.user),
    superAdmin: Boolean(session?.user?.isSuperAdmin),
  });
  redirect(householdMemberLoginPath(pathname));
}

export async function getCurrentHouseholdId() {
  const session = await getAuthSession();
  return session?.user?.householdId ?? null;
}

export async function getCurrentHouseholdDateDisplayFormat(): Promise<HouseholdDateDisplayFormat> {
  const session = await getAuthSession();
  const userId = session?.user?.id;
  const householdId = session?.user?.householdId ?? null;
  if (!householdId) return DEFAULT_HOUSEHOLD_DATE_DISPLAY_FORMAT;

  if (userId && !session?.user?.isSuperAdmin) {
    const userRow = await prisma.users.findFirst({
      where: { id: userId, household_id: householdId },
      select: { date_display_format: true },
    });
    if (userRow?.date_display_format) {
      return normalizeHouseholdDateDisplayFormat(userRow.date_display_format);
    }
  }

  const row = await prisma.households.findUnique({
    where: { id: householdId },
    select: { date_display_format: true },
  });
  return normalizeHouseholdDateDisplayFormat(row?.date_display_format);
}

export async function getCurrentUiLanguage(): Promise<UiLanguage> {
  const session = await getAuthSession();
  const userId = session?.user?.id;
  const householdId = session?.user?.householdId ?? null;
  if (!householdId) return DEFAULT_UI_LANGUAGE;

  if (userId && !session?.user?.isSuperAdmin) {
    const userRow = await prisma.users.findFirst({
      where: { id: userId, household_id: householdId },
      select: { ui_language: true },
    });
    if (userRow?.ui_language) {
      return normalizeUiLanguage(userRow.ui_language);
    }
  }

  const row = await prisma.households.findUnique({
    where: { id: householdId },
    select: { ui_language: true },
  });
  return normalizeUiLanguage(row?.ui_language);
}

/** When true, views mask personal and financial details (session cookie; demo / screen sharing). */
export async function getCurrentObfuscateSensitive(): Promise<boolean> {
  const session = await getAuthSession();
  if (!session?.user?.householdId || session.user.isSuperAdmin) {
    return false;
  }
  const cookieStore = await cookies();
  return cookieStore.get(SESSION_OBFUSCATE_COOKIE)?.value === "1";
}

/** Per-user (super-admin managed): dashboard section useful-links banner and related UI. */
export async function getCurrentShowUsefulLinks(): Promise<boolean> {
  const session = await getAuthSession();
  const userId = session?.user?.id;
  const householdId = session?.user?.householdId ?? null;
  if (!householdId || session?.user?.isSuperAdmin) {
    return true;
  }
  if (!userId) return true;
  const row = await prisma.users.findFirst({
    where: { id: userId, household_id: householdId },
    select: { show_useful_links: true },
  });
  return row?.show_useful_links ?? false;
}

/** Super-admin can disable per-entity Links (URL) panels for a household. */
export async function getHouseholdShowEntityUrlPanels(): Promise<boolean> {
  const session = await getAuthSession();
  const householdId = session?.user?.householdId ?? null;
  if (!householdId || session?.user?.isSuperAdmin) {
    return true;
  }

  const row = await prisma.households.findUnique({
    where: { id: householdId },
    select: { show_entity_url_panels: true },
  });
  return row?.show_entity_url_panels ?? true;
}

