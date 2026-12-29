export const THERAPY_CLIENT_GENDERS = ["male", "female"] as const;

export type TherapyClientGender = (typeof THERAPY_CLIENT_GENDERS)[number];

export function parseTherapyClientGender(raw: string | null | undefined): TherapyClientGender | null {
  const value = (raw ?? "").trim();
  if (!value) return null;
  return THERAPY_CLIENT_GENDERS.includes(value as TherapyClientGender) ? (value as TherapyClientGender) : null;
}
