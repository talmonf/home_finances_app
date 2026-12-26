/** Account emails are matched without regard to case. Store them lowercase. */
export function normalizeAccountEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Prisma filter that finds an account email regardless of stored capitalization. */
export function accountEmailEquals(email: string): {
  equals: string;
  mode: "insensitive";
} {
  return {
    equals: normalizeAccountEmail(email),
    mode: "insensitive",
  };
}
