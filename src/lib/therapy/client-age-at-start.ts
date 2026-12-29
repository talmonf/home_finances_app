import { ageInYearsOnDate } from "@/lib/family-member-age";

function utcDateFromIsoYmd(iso: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return null;
  }
  return date;
}

/**
 * Completed years of age on the hospitalization/care start date.
 * Uses the start date, not today. Returns null when either date is missing or invalid,
 * or when the start date is before the date of birth.
 */
export function ageAtStartFromIsoDates(
  dateOfBirthIso: string | null | undefined,
  startDateIso: string | null | undefined,
): number | null {
  if (!dateOfBirthIso?.trim() || !startDateIso?.trim()) return null;
  const dateOfBirth = utcDateFromIsoYmd(dateOfBirthIso);
  const startDate = utcDateFromIsoYmd(startDateIso);
  if (!dateOfBirth || !startDate) return null;
  return ageAtStartFromDates(dateOfBirth, startDate);
}

export function ageAtStartFromDates(dateOfBirth: Date | null | undefined, startDate: Date | null | undefined): number | null {
  if (!dateOfBirth || !startDate) return null;
  if (Number.isNaN(dateOfBirth.getTime()) || Number.isNaN(startDate.getTime())) return null;
  const age = ageInYearsOnDate(dateOfBirth, startDate);
  return age < 0 ? null : age;
}

export const AGE_AT_START_MAX_YEARS = 130;

export function parseAgeAtStartYears(
  raw: string | null | undefined,
): { ok: true; value: number | null } | { ok: false } {
  const value = raw?.trim() ?? "";
  if (!value) return { ok: true, value: null };
  if (!/^\d+$/.test(value)) return { ok: false };
  const age = Number(value);
  if (!Number.isInteger(age) || age < 0 || age > AGE_AT_START_MAX_YEARS) return { ok: false };
  return { ok: true, value: age };
}

/** Prefer calculated age when date of birth and start date are both present; otherwise keep the entered age. */
export function resolveAgeAtStartForSave(params: {
  dateOfBirth: Date | null;
  startDate: Date | null;
  enteredAge: number | null;
}): number | null {
  return ageAtStartFromDates(params.dateOfBirth, params.startDate) ?? params.enteredAge;
}
