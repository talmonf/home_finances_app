import { HouseholdDateField } from "@/components/household-date-field";
import { HouseholdPreferencesProvider } from "@/components/household-preferences-context";
import { PasswordInputWithToggle } from "@/components/PasswordInputWithToggle";
import { getAuthSession, prisma, requireSuperAdmin } from "@/lib/auth";
import { DASHBOARD_SECTIONS } from "@/lib/dashboard-sections";
import { normalizeHouseholdDateDisplayFormat } from "@/lib/household-date-format";
import { passwordPolicyHint, validatePassword } from "@/lib/password-policy";
import { accountEmailEquals, normalizeAccountEmail } from "@/lib/account-email";
import Link from "next/link";
import { revalidatePath } from "next/cache";
import { redirect, notFound } from "next/navigation";
import bcrypt from "bcryptjs";

export const dynamic = "force-dynamic";

type PageProps = {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{
    created?: string;
    updated?: string;
    member?: string;
    error?: string;
  }>;
};

export default async function HouseholdUsersPage({
  params,
  searchParams,
}: PageProps) {
  const session = await getAuthSession();
  if (!session?.user?.isSuperAdmin) {
    redirect("/");
  }

  const resolvedParams = await params;
  const resolvedSearchParams = searchParams ? await searchParams : undefined;

  // Guard against missing or invalid route parameter to avoid Prisma errors
  if (!resolvedParams?.id) {
    notFound();
  }

  const householdId = resolvedParams.id;

  const household = await prisma.households.findUnique({
    where: { id: householdId },
  });

  if (!household) {
    notFound();
  }

  const users = await prisma.users.findMany({
    where: { household_id: householdId },
    orderBy: { created_at: "asc" },
  });
  const householdSectionRows = await prisma.household_enabled_sections.findMany({
    where: { household_id: householdId },
    select: { section_id: true, enabled: true },
  });
  const householdSectionEnabledById = new Map(
    householdSectionRows.map((row) => [row.section_id, row.enabled] as const),
  );
  const householdVisibleSections = DASHBOARD_SECTIONS.filter(
    (section) => householdSectionEnabledById.get(section.id) ?? true,
  );
  const isClinicOnlyHousehold =
    householdVisibleSections.length === 1 &&
    householdVisibleSections[0]?.id === "privateClinic";
  const familyMembers = await prisma.family_members.findMany({
    where: { household_id: householdId, is_active: true },
    orderBy: { full_name: "asc" },
    select: { id: true, full_name: true },
  });

  async function createUser(formData: FormData) {
    "use server";

    await requireSuperAdmin();

    const householdId = formData.get("household_id") as string;
    const email = normalizeAccountEmail((formData.get("email") as string | null) ?? "");
    const fullName = (formData.get("full_name") as string | null)?.trim();
    const role = (formData.get("role") as string | null)?.trim();
    const userType = (formData.get("user_type") as string | null)?.trim();
    const familyMemberId = (formData.get("family_member_id") as string | null)?.trim() || null;
    const password = (formData.get("password") as string | null) ?? "";

    if (!email || !fullName || !role || !userType || !password) {
      redirect(
        `/admin/households/${householdId}?error=${encodeURIComponent("All fields are required")}`,
      );
    }

    const pwCheck = validatePassword(password);
    if (!pwCheck.ok) {
      redirect(
        `/admin/households/${householdId}?error=${encodeURIComponent(pwCheck.errors[0] ?? "Invalid password.")}`,
      );
    }

    if (role !== "admin" && role !== "member") {
      redirect(
        `/admin/households/${householdId}?error=${encodeURIComponent("Please select a role")}`,
      );
    }

    const allowedUserTypes = [
      "family_member",
      "financial_advisor",
      "other",
    ] as const;
    if (
      !allowedUserTypes.includes(
        userType as (typeof allowedUserTypes)[number],
      )
    ) {
      redirect(
        `/admin/households/${householdId}?error=${encodeURIComponent("Invalid user type")}`,
      );
    }

    const userTypeValue = userType as (typeof allowedUserTypes)[number];
    if (familyMemberId) {
      const linkedMember = await prisma.family_members.findFirst({
        where: {
          id: familyMemberId,
          household_id: householdId,
          is_active: true,
        },
        select: { id: true },
      });
      if (!linkedMember) {
        redirect(
          `/admin/households/${householdId}?error=${encodeURIComponent("Invalid family member selection")}`,
        );
      }
    }

    const emailTaken = await prisma.users.findFirst({
      where: { email: accountEmailEquals(email) },
      select: { id: true },
    });
    if (emailTaken) {
      redirect(
        `/admin/households/${householdId}?error=${encodeURIComponent("That email is already in use by another user.")}`,
      );
    }

    const superAdminTaken = await prisma.super_admins.findFirst({
      where: { email: accountEmailEquals(email) },
      select: { id: true },
    });
    if (superAdminTaken) {
      redirect(
        `/admin/households/${householdId}?error=${encodeURIComponent("That email is already in use by another user.")}`,
      );
    }

    const passwordHash = await bcrypt.hash(password, 12);

    const now = new Date();
    await prisma.users.create({
      data: {
        id: crypto.randomUUID(),
        household_id: householdId,
        email,
        password_hash: passwordHash,
        full_name: fullName,
        role: role as "admin" | "member",
        user_type: userTypeValue,
        family_member_id: familyMemberId,
        is_active: true,
        must_change_password: true,
        password_changed_at: now,
        show_useful_links: false,
      },
    });

    revalidatePath(`/admin/households/${householdId}`);
    redirect(`/admin/households/${householdId}?created=1`);
  }

  async function createHouseholdFamilyMember(formData: FormData) {
    "use server";

    await requireSuperAdmin();

    const hid = (formData.get("household_id") as string | null)?.trim();
    const fullName = (formData.get("full_name") as string | null)?.trim();
    const dobRaw = (formData.get("date_of_birth") as string | null)?.trim();

    if (!hid || !fullName) {
      redirect(
        `/admin/households/${householdId}?error=${encodeURIComponent("Name is required for a family member.")}`,
      );
    }

    const date_of_birth = dobRaw ? new Date(dobRaw) : null;
    if (dobRaw && date_of_birth && Number.isNaN(date_of_birth.getTime())) {
      redirect(
        `/admin/households/${householdId}?error=${encodeURIComponent("Invalid date of birth.")}`,
      );
    }

    await prisma.family_members.create({
      data: {
        id: crypto.randomUUID(),
        household_id: hid,
        full_name: fullName,
        date_of_birth: date_of_birth && !Number.isNaN(date_of_birth.getTime()) ? date_of_birth : null,
        is_active: true,
      },
    });

    revalidatePath(`/admin/households/${hid}`);
    revalidatePath(`/admin/households/${hid}/edit`);
    redirect(`/admin/households/${hid}?member=1`);
  }

  async function toggleUserActive(userId: string, nextActive: boolean) {
    "use server";

    await requireSuperAdmin();

    await prisma.users.update({
      where: { id: userId },
      data: { is_active: nextActive },
    });

    revalidatePath(`/admin/households/${householdId}`);
    redirect(`/admin/households/${householdId}?updated=1`);
  }

  return (
    <div className="flex min-h-screen justify-center bg-slate-950 px-4 py-10">
      <div className="w-full max-w-screen-2xl space-y-8 rounded-2xl bg-slate-900 p-8 shadow-xl shadow-slate-950/60 ring-1 ring-slate-700">
        <header className="space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="mb-2 flex flex-wrap items-center gap-3 text-sm text-slate-400">
                <Link href="/admin/households" className="hover:text-slate-200">
                  ← Households
                </Link>
                <span className="text-slate-600">·</span>
                <Link
                  href={`/admin/households/${householdId}/edit`}
                  className="hover:text-slate-200"
                >
                  Edit household
                </Link>
                <span className="text-slate-600">·</span>
                <Link
                  href={`/admin/households/${householdId}/edit#private-clinic-tabs`}
                  className="hover:text-slate-200"
                >
                  Clinic tabs
                </Link>
              </div>
              <h1 className="text-2xl font-semibold text-slate-50">
                Household users
              </h1>
              <p className="text-sm text-slate-400">
                Manage users for{" "}
                <span className="font-semibold text-slate-100">
                  {household.name}
                </span>
                .
              </p>
            </div>
          </div>

          {(resolvedSearchParams?.created ||
            resolvedSearchParams?.updated ||
            resolvedSearchParams?.member ||
            resolvedSearchParams?.error) && (
            <div
              className={`flex items-center justify-between rounded-lg border px-3 py-2 text-xs ${
                resolvedSearchParams.error
                  ? "border-rose-600 bg-rose-950/60 text-rose-100"
                  : "border-emerald-600 bg-emerald-950/60 text-emerald-100"
              }`}
            >
              <span>
                {resolvedSearchParams.error
                  ? decodeURIComponent(resolvedSearchParams.error)
                  : resolvedSearchParams.member
                    ? "Family member added."
                    : resolvedSearchParams.created
                      ? "User created successfully."
                      : "User updated successfully."}
              </span>
            </div>
          )}

          {isClinicOnlyHousehold ? (
            <div className="rounded-lg border border-sky-700/70 bg-sky-950/30 px-3 py-2 text-xs text-sky-100">
              This is a clinic-only household. Household-level defaults and Clinic configuration are managed in{" "}
              <Link
                href={`/admin/households/${householdId}/edit`}
                className="font-medium underline underline-offset-2 hover:text-sky-200"
              >
                Edit household
              </Link>
              . Use Edit on the existing user below for account-specific changes (email, password, role, and per-user
              overrides).
            </div>
          ) : null}
        </header>

        <section className="rounded-xl border border-slate-700 bg-slate-900/60 p-4">
          <h2 className="mb-1 text-sm font-semibold text-slate-200">Diagnostics</h2>
          <p className="mb-3 text-xs text-slate-400">
            Household-scoped troubleshooting tools for storage and transcription.
          </p>
          <div className="flex flex-wrap gap-2">
            <Link
              href="/api/admin/storage/cors-diagnostic"
              target="_blank"
              rel="noreferrer"
              className="rounded-lg border border-slate-600 px-3 py-1 text-xs font-medium text-slate-100 hover:border-sky-400 hover:text-sky-300"
            >
              Storage diagnostics
            </Link>
            <Link
              href={`/api/admin/transcription/diagnostic?household_id=${householdId}`}
              target="_blank"
              rel="noreferrer"
              className="rounded-lg border border-slate-600 px-3 py-1 text-xs font-medium text-slate-100 hover:border-sky-400 hover:text-sky-300"
            >
              Transcription diagnostics (this household)
            </Link>
          </div>
        </section>

        {!isClinicOnlyHousehold ? (
          <>
            <section className="rounded-xl border border-slate-700 bg-slate-900/60 p-4">
              <h2 className="mb-3 text-sm font-semibold text-slate-200">Family members</h2>
              <p className="mb-3 text-xs text-slate-500">
                People in this household (for jobs, clinic, petrol tanker, etc.). You can link users to a member when
                creating or editing a user.
              </p>
              {familyMembers.length > 0 ? (
                <ul className="mb-4 space-y-1 text-sm text-slate-300">
                  {familyMembers.map((m) => (
                    <li key={m.id}>
                      {m.full_name?.trim() || "(Unnamed)"}{" "}
                      <span className="text-xs text-slate-600">{m.id}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mb-4 text-sm text-slate-500">No family members yet.</p>
              )}
              <form action={createHouseholdFamilyMember} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <input type="hidden" name="household_id" value={household.id} />
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">Full name</label>
                  <input
                    name="full_name"
                    required
                    placeholder="e.g. Clinic holder"
                    className="block w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-slate-50"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">Date of birth (optional)</label>
                  <HouseholdPreferencesProvider
                    dateDisplayFormat={normalizeHouseholdDateDisplayFormat(household.date_display_format)}
                    uiLanguage="en"
                  >
                    <HouseholdDateField
                      name="date_of_birth"
                      className="block w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-slate-50"
                    />
                  </HouseholdPreferencesProvider>
                </div>
                <div className="flex items-end">
                  <button
                    type="submit"
                    className="inline-flex w-full items-center justify-center rounded-lg bg-slate-700 px-4 py-2 text-sm font-semibold text-slate-100 hover:bg-slate-600 sm:w-auto"
                  >
                    Add family member
                  </button>
                </div>
              </form>
            </section>

            <section className="rounded-xl border border-slate-700 bg-slate-900/60 p-4">
              <h2 className="mb-3 text-sm font-semibold text-slate-200">
                Add user
              </h2>
              <form
                action={createUser}
                className="grid gap-4 md:grid-cols-2 lg:grid-cols-3"
              >
                <input type="hidden" name="household_id" value={household.id} />
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    Email
                  </label>
                  <input
                    name="email"
                    type="email"
                    required
                    className="block w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-slate-50 shadow-sm outline-none placeholder:text-slate-500 focus:border-sky-500 focus:ring-1 focus:ring-sky-500"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    Full name
                  </label>
                  <input
                    name="full_name"
                    required
                    className="block w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-slate-50 shadow-sm outline-none placeholder:text-slate-500 focus:border-sky-500 focus:ring-1 focus:ring-sky-500"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    Role
                  </label>
                  <select
                    name="role"
                    required
                    className="block w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-slate-50 shadow-sm outline-none focus:border-sky-500 focus:ring-1 focus:ring-sky-500"
                    defaultValue=""
                  >
                    <option value="">Select role</option>
                    <option value="admin">Admin</option>
                    <option value="member">Member</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    User type
                  </label>
                  <select
                    name="user_type"
                    required
                    className="block w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-slate-50 shadow-sm outline-none focus:border-sky-500 focus:ring-1 focus:ring-sky-500"
                    defaultValue=""
                  >
                    <option value="">Select user type</option>
                    <option value="family_member">Family member</option>
                    <option value="financial_advisor">Financial advisor</option>
                    <option value="other">Other</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    Password
                  </label>
                  <PasswordInputWithToggle
                    name="password"
                    required
                    autoComplete="new-password"
                    className="block w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-slate-50 shadow-sm outline-none placeholder:text-slate-500 focus:border-sky-500 focus:ring-1 focus:ring-sky-500"
                  />
                  <p className="mt-1 text-xs text-slate-500">{passwordPolicyHint()} User must change it on first sign-in.</p>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    Linked family member (optional)
                  </label>
                  <select
                    name="family_member_id"
                    defaultValue=""
                    className="block w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-slate-50 shadow-sm outline-none focus:border-sky-500 focus:ring-1 focus:ring-sky-500"
                  >
                    <option value="">None</option>
                    {familyMembers.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.full_name?.trim() || "(Unnamed)"}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex items-end justify-end md:col-span-2 lg:col-span-3">
                  <button
                    type="submit"
                    className="inline-flex items-center rounded-lg bg-sky-500 px-4 py-2 text-sm font-semibold text-slate-950 shadow-sm transition hover:bg-sky-400"
                  >
                    Create user
                  </button>
                </div>
              </form>
            </section>
          </>
        ) : null}

        <section className="rounded-xl border border-slate-700 bg-slate-900/60 p-4">
          <h2 className="mb-3 text-sm font-semibold text-slate-200">
            Existing users
          </h2>
          {users.length === 0 ? (
            <p className="text-sm text-slate-400">
              No users have been created for this household yet.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full text-left text-sm text-slate-200">
                <thead>
                  <tr className="border-b border-slate-700 text-xs uppercase text-slate-400">
                    <th className="py-2 pr-4">Email</th>
                    <th className="py-2 pr-4">Name</th>
                    <th className="py-2 pr-4">Role</th>
                    <th className="py-2 pr-4">User type</th>
                    <th className="py-2 pr-4">Created</th>
                    <th className="py-2 pr-4">Status</th>
                    <th className="py-2 pr-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((u) => (
                    <tr
                      key={u.id}
                      className="border-b border-slate-800 last:border-0"
                    >
                      <td className="py-2 pr-4 text-xs text-slate-200">
                        {u.email}
                      </td>
                      <td className="py-2 pr-4 text-xs text-slate-200">
                        {u.full_name}
                      </td>
                      <td className="py-2 pr-4 text-xs text-slate-300">
                        {u.role === "admin" ? "Admin" : "Member"}
                      </td>
                      <td className="py-2 pr-4 text-xs text-slate-300">
                        {u.user_type === "family_member"
                          ? "Family member"
                          : u.user_type === "financial_advisor"
                            ? "Financial advisor"
                            : "Other"}
                      </td>
                      <td className="py-2 pr-4 text-xs text-slate-400">
                        {new Date(u.created_at).toLocaleDateString("en-CA")}
                      </td>
                      <td className="py-2 pr-4 text-xs">
                        {u.is_active ? (
                          <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-emerald-300">
                            Active
                          </span>
                        ) : (
                          <span className="rounded-full bg-slate-500/15 px-2 py-0.5 text-slate-300">
                            Inactive
                          </span>
                        )}
                      </td>
                      <td className="py-2 pr-4 text-right">
                        <div className="flex flex-wrap items-center justify-end gap-2">
                          <Link
                            href={`/admin/households/${householdId}/users/${u.id}`}
                            className="rounded-lg border border-slate-600 px-3 py-1 text-xs font-medium text-slate-100 hover:border-sky-400 hover:text-sky-300"
                          >
                            Edit
                          </Link>
                          <form
                            action={async () => {
                              "use server";
                              await toggleUserActive(u.id, !u.is_active);
                            }}
                          >
                            <button
                              type="submit"
                              className="rounded-lg border border-slate-600 px-3 py-1 text-xs font-medium text-slate-100 hover:border-sky-400 hover:text-sky-300"
                            >
                              {u.is_active ? "Deactivate" : "Activate"}
                            </button>
                          </form>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

