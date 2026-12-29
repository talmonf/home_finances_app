"use server";

import {
  prisma,
  requireHouseholdMember,
  getCurrentHouseholdId,
  getCurrentHouseholdDateDisplayFormat,
  requireSuperAdmin,
  getAuthSession,
} from "@/lib/auth";
import { parseFilledAtFieldForServer } from "@/lib/petrol-fillup-filled-at";
import { ensureDefaultExpenseCategories, ensureTherapySettings } from "@/lib/therapy/bootstrap";
import {
  ensureAppointmentInstance,
  insertSeriesSkipException,
  isoDateOnly,
} from "@/lib/therapy/series-occurrences";
import {
  appointmentToSnapshot,
  logTherapyAppointmentAudit,
} from "@/lib/therapy/appointment-audit";
import {
  parseTherapyOccurredAtDatetimeLocal,
  parseTherapyOccurredAtFromForm,
} from "@/lib/therapy/occurred-at-form";
import { parseVisitCount, parseVisitWeeks } from "@/lib/therapy/visit-frequency";
import {
  parseTherapyClientEndReason,
  programNameShowsEndReason,
  type TherapyClientEndReason,
} from "@/lib/therapy/client-end-reason";
import { clientListedForConsultationDate } from "@/lib/therapy/client-service-dates";
import { parseTherapyClientGender } from "@/lib/therapy/client-gender";
import { parseAgeAtStartYears, resolveAgeAtStartForSave } from "@/lib/therapy/client-age-at-start";
import { startOfTodayLocal } from "@/lib/private-clinic/reminders-logic";
import {
  getSystemDefaultSessionMinutes,
  positiveMinutesBetween,
  resolveSessionDurationMinutes,
} from "@/lib/therapy/session-duration";
import { isEligiblePetrolTankerOnFillDate } from "@/lib/family-member-age";
import { getJobMorningIntegration } from "@/lib/morning/integration";
import { issueTherapyReceiptViaMorning } from "@/lib/morning/receipt-issue-service";
import {
  parseReceiptNumberingChoice,
  resolveIssueViaMorningOnCreate,
} from "@/lib/morning/receipt-numbering";
import {
  assertReceiptNumberAvailable,
  isPendingReceiptNumber,
  makePendingReceiptNumber,
} from "@/lib/therapy/receipt-number";
import {
  cancelRecurringGoogleInstance,
  deleteGoogleCalendarEvent,
  isGmailAddress,
  saveGoogleSeriesSyncFailure,
  saveGoogleSeriesSyncSuccess,
  saveGoogleConsultationSyncFailure,
  saveGoogleConsultationSyncSuccess,
  saveGoogleSyncFailure,
  saveGoogleSyncSuccess,
  upsertGoogleCalendarEvent,
  upsertRecurringGoogleCalendarEvent,
  type GoogleCalendarUserConfig,
} from "@/lib/google-calendar/calendar";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { PRIVATE_CLINIC_NAV_ITEMS } from "@/lib/private-clinic-nav";
import type {
  TherapyAppointmentRecurrence,
  TherapyAppointmentStatus,
  TherapyBillingBasis,
  TherapyBillingTiming,
  TherapyClientHoldReason,
  TherapyConsultationStatus,
  TherapyClientRelationshipType,
  TherapyFamilyMemberPosition,
  TherapyReceiptKind,
  TherapyReceiptPaymentMethod,
  TherapyReceiptRecipientType,
  TherapyTreatmentPaymentMethod,
  TherapyVisitType,
} from "@/generated/prisma/enums";
import type { Prisma } from "@/generated/prisma/client";
import { TherapyAppointmentAuditAction } from "@/generated/prisma/enums";
import { logPrivateClinicAction } from "@/lib/usage-audit/log";
import type { PrivateClinicNavKey } from "@/lib/private-clinic-nav";
import { endOfUtcDayForReceipt, loadReceiptPeriodPreview } from "@/lib/private-clinic/receipt-period-preview";
import {
  clinicCalendarTodayUtc,
  dayIsCoveredByHold,
  holdPeriodRangesOverlap,
  parseDashboardYmd,
} from "@/lib/private-clinic/clinic-dashboard-range";

const BASE = "/dashboard/private-clinic";

async function logClinicUsage(
  feature: PrivateClinicNavKey,
  action: string,
  opts?: {
    resourceType?: string;
    resourceId?: string;
    metadata?: Record<string, unknown>;
  },
) {
  const session = await getAuthSession();
  if (!session?.user) return;
  await logPrivateClinicAction(session, feature, action, opts);
}
const ADMIN_HOUSEHOLDS = "/admin/households";
const APPOINTMENT_TIME_ZONE = "Asia/Jerusalem";

/** Stored on `therapy_appointments.cancellation_reason` when visits end due to client status or end date. */
const CLIENT_DISCHARGE_APPOINTMENT_CANCELLATION = "Client inactive or end of care";

async function syncReceiptPaymentDateToAllocatedTreatments(
  householdId: string,
  receiptId: string,
  paymentDate: Date | null,
  treatmentIds?: string[],
) {
  await prisma.therapy_treatments.updateMany({
    where: {
      household_id: householdId,
      ...(treatmentIds?.length ? { id: { in: treatmentIds } } : {}),
      receipt_allocations: { some: { receipt_id: receiptId, household_id: householdId } },
    },
    data: { payment_date: paymentDate },
  });
}
const CLIENT_STATUS_OPTIONS = new Set([
  "none",
  "exists",
  "filed_in_hospitalization",
  "filed_recognized",
  "filed_rejected",
  "filed_appeal",
  "filed_worsening",
]);

async function resolveTherapyClientEndReasonForSave(params: {
  householdId: string;
  endDate: Date | null;
  defaultProgramId: string | null;
  endReasonRaw: string;
  formData: FormData;
  fallbackPath: string;
}): Promise<TherapyClientEndReason | null> {
  const { householdId, endDate, defaultProgramId, endReasonRaw, formData, fallbackPath } = params;
  if (!endDate || !defaultProgramId) return null;

  const program = await prisma.therapy_service_programs.findFirst({
    where: { id: defaultProgramId, household_id: householdId },
    select: { name: true },
  });
  if (!program || !programNameShowsEndReason(program.name)) return null;

  const end_reason = parseTherapyClientEndReason(endReasonRaw);
  if (!end_reason) {
    redirectTherapyClientFormError(formData, fallbackPath, "end-reason");
  }
  return end_reason;
}

const APPOINTMENT_CHANGE_REASON_OTHER = "other";

function parseAppointmentChangeReason(
  formData: FormData,
  fieldName: "cancellation_reason" | "reschedule_reason",
  notesFieldName: "cancellation_notes" | "reschedule_notes",
): string | null {
  const reason = (formData.get(fieldName) as string | null)?.trim() || "";
  if (!reason) return null;
  if (reason !== APPOINTMENT_CHANGE_REASON_OTHER) return reason;
  const notes = (formData.get(notesFieldName) as string | null)?.trim() || "";
  if (!notes) return null;
  return `Other: ${notes}`;
}

function getAppointmentChangeReasonAndNotes(
  formData: FormData,
  fieldName: "cancellation_reason" | "reschedule_reason",
  notesFieldName: "cancellation_notes" | "reschedule_notes",
): { reason: string; notes: string | null } | null {
  const reason = (formData.get(fieldName) as string | null)?.trim() || "";
  if (!reason) return null;
  const notes = (formData.get(notesFieldName) as string | null)?.trim() || "";
  if (reason === APPOINTMENT_CHANGE_REASON_OTHER && !notes) return null;
  return { reason, notes: notes || null };
}

function redirectPrivateClinicScoped(
  formData: FormData,
  kind: "success" | "error",
  fallbackPath: string,
  errorKey?: string,
): never {
  const field = kind === "success" ? "redirect_on_success" : "redirect_on_error";
  let path = (formData.get(field) as string | null)?.trim() || fallbackPath;
  if (!path.startsWith(`${BASE}/`)) path = fallbackPath;
  if (kind === "error" && errorKey) {
    const sep = path.includes("?") ? "&" : "?";
    redirect(`${path}${sep}error=${encodeURIComponent(errorKey)}`);
  }
  redirect(path);
}

function redirectTherapyClientFormError(formData: FormData, fallbackPath: string, errorKey: string): never {
  let path = (formData.get("redirect_on_error") as string)?.trim() || fallbackPath;
  if (!path.startsWith(`${BASE}/clients`)) path = fallbackPath;
  const sep = path.includes("?") ? "&" : "?";
  redirect(`${path}${sep}error=${encodeURIComponent(errorKey)}`);
}

async function requireSuperAdminHouseholdFromForm(formData: FormData): Promise<string> {
  await requireSuperAdmin();
  const householdId = (formData.get("household_id") as string | null)?.trim();
  if (!householdId) redirect(ADMIN_HOUSEHOLDS);
  return householdId;
}

/** Super admin (admin UI): household from form. Household users: current household from session (ignores form). */
async function householdIdForTherapyHouseholdScopedForms(formData: FormData): Promise<{
  householdId: string;
  isSuperAdminContext: boolean;
}> {
  const session = await getAuthSession();
  if (session?.user?.isSuperAdmin) {
    await requireSuperAdmin();
    const householdId = (formData.get("household_id") as string | null)?.trim();
    if (!householdId) redirect(ADMIN_HOUSEHOLDS);
    return { householdId, isSuperAdminContext: true };
  }
  await requireHouseholdMember();
  const householdId = await getCurrentHouseholdId();
  if (!householdId) redirect("/");
  return { householdId, isSuperAdminContext: false };
}

function redirectAfterTherapyHouseholdScopedSave(
  isSuperAdminContext: boolean,
  householdId: string,
  query: string,
): never {
  if (isSuperAdminContext) {
    redirect(`${ADMIN_HOUSEHOLDS}/${householdId}/edit?${query}`);
  }
  redirect(`${BASE}/settings?${query}`);
}

async function householdIdOrRedirect(): Promise<string> {
  await requireHouseholdMember();
  const id = await getCurrentHouseholdId();
  if (!id) redirect("/");
  return id;
}

async function assertJob(householdId: string, jobId: string) {
  const j = await prisma.jobs.findFirst({
    where: { id: jobId, household_id: householdId, is_private_clinic: true },
    select: { id: true },
  });
  return j?.id ?? null;
}

async function assertJobForFamilyMember(householdId: string, familyMemberId: string, jobId: string) {
  const j = await prisma.jobs.findFirst({
    where: {
      id: jobId,
      household_id: householdId,
      family_member_id: familyMemberId,
      is_private_clinic: true,
    },
    select: { id: true },
  });
  return j?.id ?? null;
}

async function assertProgram(householdId: string, programId: string) {
  const p = await prisma.therapy_service_programs.findFirst({
    where: { id: programId, household_id: householdId },
    select: { id: true, job_id: true },
  });
  return p;
}

async function assertClient(householdId: string, clientId: string) {
  const c = await prisma.therapy_clients.findFirst({
    where: { id: clientId, household_id: householdId },
    select: { id: true },
  });
  return c?.id ?? null;
}

async function assertFamily(householdId: string, familyId: string) {
  const f = await prisma.therapy_families.findFirst({
    where: { id: familyId, household_id: householdId },
    select: { id: true },
  });
  return f?.id ?? null;
}

function parseMoney(raw: string | null | undefined): string | null {
  const value = raw?.trim();
  if (!value) return null;
  const parsed = Number(value.replace(",", "."));
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return parsed.toFixed(2);
}

function parseOptionalKm(raw: string | null | undefined): string | null {
  const value = raw?.trim();
  if (!value) return null;
  const parsed = Number(value.replace(",", "."));
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return parsed.toFixed(2);
}

/** Client passed to `prisma.$transaction` — subset of PrismaClient used by therapy travel sync. */
type PrismaTherapyTx = Omit<
  typeof prisma,
  "$connect" | "$disconnect" | "$on" | "$transaction" | "$extends" | "$use"
>;

/**
 * Keeps `therapy_travel_entries` in sync when travel is toggled from the treatment form.
 * When disabled, deletes every row linked to this treatment (including rare duplicates from imports).
 */
async function syncTherapyTravelForTreatmentInTx(
  tx: PrismaTherapyTx,
  args: {
    householdId: string;
    treatmentId: string;
    jobId: string;
    occurredAt: Date;
    currency: string;
    enabled: boolean;
    travelAmount: string | null;
    travelKm: string | null;
  },
): Promise<void> {
  const { householdId, treatmentId, jobId, occurredAt, currency, enabled, travelAmount, travelKm } = args;
  if (!enabled) {
    await tx.therapy_travel_entries.deleteMany({
      where: { household_id: householdId, treatment_id: treatmentId },
    });
    return;
  }
  if (!travelAmount) return;
  const cur = currency.trim() || "ILS";
  const newest = await tx.therapy_travel_entries.findFirst({
    where: { household_id: householdId, treatment_id: treatmentId },
    orderBy: { created_at: "desc" },
    select: { id: true },
  });
  if (newest) {
    await tx.therapy_travel_entries.update({
      where: { id: newest.id },
      data: {
        job_id: jobId,
        occurred_at: occurredAt,
        amount: travelAmount,
        km: travelKm,
        currency: cur,
        consultation_id: null,
      },
    });
  } else {
    await tx.therapy_travel_entries.create({
      data: {
        id: crypto.randomUUID(),
        household_id: householdId,
        job_id: jobId,
        treatment_id: treatmentId,
        consultation_id: null,
        occurred_at: occurredAt,
        amount: travelAmount,
        km: travelKm,
        currency: cur,
      },
    });
  }
}

function parseTreatmentTravelFromForm(formData: FormData): {
  enabled: boolean;
  travelAmount: string | null;
  travelKm: string | null;
} {
  const enabled = formData.get("treatment_travel_enabled") === "1";
  const travelAmount = parseMoney((formData.get("treatment_travel_amount") as string) || null);
  const travelKm = parseOptionalKm((formData.get("treatment_travel_km") as string) || null);
  return { enabled, travelAmount, travelKm };
}

function parseDate(raw: string | null | undefined): Date | null {
  if (!raw?.trim()) return null;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

function parseTherapyClientDemographics(
  formData: FormData,
):
  | {
      ok: true;
      date_of_birth: Date | null;
      age_at_start: number | null;
      gender: ReturnType<typeof parseTherapyClientGender>;
    }
  | { ok: false; error: "date-of-birth" | "gender" | "age-at-start" } {
  const dateOfBirthRaw = (formData.get("date_of_birth") as string | null)?.trim() || "";
  const date_of_birth = dateOfBirthRaw ? parseDate(dateOfBirthRaw) : null;
  if (dateOfBirthRaw && !date_of_birth) return { ok: false, error: "date-of-birth" };

  const genderRaw = (formData.get("gender") as string | null)?.trim() || "";
  const gender = parseTherapyClientGender(genderRaw);
  if (genderRaw && !gender) return { ok: false, error: "gender" };

  const ageParsed = parseAgeAtStartYears((formData.get("age_at_start") as string | null) ?? null);
  if (!ageParsed.ok) return { ok: false, error: "age-at-start" };

  return { ok: true, date_of_birth, age_at_start: ageParsed.value, gender };
}

function getTimeZoneOffsetMinutes(atUtcInstant: Date, timeZone: string): number {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
  const parts = formatter.formatToParts(atUtcInstant);
  const map = new Map(parts.map((part) => [part.type, part.value]));
  const asIfUtc = Date.UTC(
    Number(map.get("year")),
    Number(map.get("month")) - 1,
    Number(map.get("day")),
    Number(map.get("hour")),
    Number(map.get("minute")),
    Number(map.get("second")),
  );
  return (asIfUtc - atUtcInstant.getTime()) / 60000;
}

function parseDatetimeLocalInTimeZone(
  raw: string | null | undefined,
  timeZone: string,
): Date | null {
  if (!raw?.trim()) return null;
  const match = raw.match(
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/,
  );
  if (!match) return null;
  const [, y, m, d, hh, mm, ss] = match;
  const year = Number(y);
  const month = Number(m);
  const day = Number(d);
  const hour = Number(hh);
  const minute = Number(mm);
  const second = Number(ss ?? "0");

  const utcGuess = Date.UTC(year, month - 1, day, hour, minute, second);
  const offset1 = getTimeZoneOffsetMinutes(new Date(utcGuess), timeZone);
  let adjustedUtc = utcGuess - offset1 * 60_000;
  const offset2 = getTimeZoneOffsetMinutes(new Date(adjustedUtc), timeZone);
  if (offset2 !== offset1) {
    adjustedUtc = utcGuess - offset2 * 60_000;
  }
  const result = new Date(adjustedUtc);
  return Number.isNaN(result.getTime()) ? null : result;
}

function parsePositiveInt(raw: string | null | undefined): number | null {
  const value = raw?.trim();
  if (!value) return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return null;
  const rounded = Math.trunc(parsed);
  return rounded > 0 ? rounded : null;
}

const APPOINTMENT_NOTE_MAX_LEN = 2000;

function parseAppointmentNote(formData: FormData): string | null {
  const raw = (formData.get("note") as string | null)?.trim() || "";
  if (!raw) return null;
  return raw.length > APPOINTMENT_NOTE_MAX_LEN ? raw.slice(0, APPOINTMENT_NOTE_MAX_LEN) : raw;
}

function parseLitres(raw: string | null | undefined): string | null {
  const value = raw?.trim();
  if (!value) return null;
  const parsed = Number(value.replace(",", "."));
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return parsed.toFixed(3);
}

function parseDateRequired(raw: string | null | undefined): Date | null {
  const d = parseDate(raw);
  return d;
}

function parseVisitType(raw: string | null | undefined): TherapyVisitType | null {
  if (raw === "clinic" || raw === "home" || raw === "phone" || raw === "video") return raw;
  return null;
}

function parseSupportedVisitTypes(values: FormDataEntryValue[]): TherapyVisitType[] {
  const selected = values
    .map((v) => parseVisitType(typeof v === "string" ? v : null))
    .filter((v): v is TherapyVisitType => v !== null);
  if (selected.length === 0) return [...THERAPY_VISIT_TYPES];
  return [...new Set(selected)];
}

function isDateInPast(date: Date): boolean {
  const value = new Date(date);
  value.setHours(0, 0, 0, 0);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return value < today;
}

function parseTherapyClientRelationshipType(raw: string | null | undefined): TherapyClientRelationshipType | null {
  if (
    raw === "mother" ||
    raw === "father" ||
    raw === "husband" ||
    raw === "wife" ||
    raw === "referred_by"
  ) {
    return raw;
  }
  return null;
}

function parseRecipientType(raw: string | null | undefined): TherapyReceiptRecipientType | null {
  if (raw === "organization" || raw === "client") return raw;
  return null;
}

function parseReceiptPaymentMethod(raw: string | null | undefined): TherapyReceiptPaymentMethod | null {
  if (raw === "cash" || raw === "bank_transfer" || raw === "digital_card" || raw === "credit_card") {
    return raw;
  }
  return null;
}

function parseReceiptKind(raw: string | null | undefined): TherapyReceiptKind | null {
  if (raw === "regular" || raw === "salary_fictitious") return raw;
  return null;
}

function defaultReceiptKindFromEmploymentType(employmentType: string | null | undefined): TherapyReceiptKind {
  return employmentType === "employee" ? "salary_fictitious" : "regular";
}

async function resolveReceiptKindForJob(
  householdId: string,
  jobId: string,
  requestedKindRaw: string | null | undefined,
): Promise<TherapyReceiptKind | null> {
  const requestedKind = parseReceiptKind(requestedKindRaw);
  if (requestedKind) return requestedKind;
  const job = await prisma.jobs.findFirst({
    where: { id: jobId, household_id: householdId },
    select: { employment_type: true },
  });
  if (!job) return null;
  return defaultReceiptKindFromEmploymentType(job.employment_type);
}

function parseTreatmentPaymentMethod(raw: string | null | undefined): TherapyTreatmentPaymentMethod | null {
  if (raw === "bank_transfer" || raw === "digital_payment" || raw === "cash") return raw;
  return null;
}

async function resolveTherapyTreatmentPaymentFields(
  householdId: string,
  formData: FormData,
  forceClear = false,
): Promise<{
  payment_date: Date | null;
  payment_method: TherapyTreatmentPaymentMethod | null;
  payment_bank_account_id: string | null;
  payment_digital_payment_method_id: string | null;
}> {
  if (forceClear) {
    return {
      payment_date: null,
      payment_method: null,
      payment_bank_account_id: null,
      payment_digital_payment_method_id: null,
    };
  }
  const payment_date = parseDate((formData.get("payment_date") as string)?.trim() || null);
  const payment_method = parseTreatmentPaymentMethod((formData.get("payment_method") as string)?.trim() || null);

  let payment_bank_account_id: string | null = null;
  let payment_digital_payment_method_id: string | null = null;

  if (payment_method === "bank_transfer") {
    const bankRaw = (formData.get("payment_bank_account_id") as string)?.trim() || "";
    if (bankRaw) {
      const ba = await prisma.bank_accounts.findFirst({
        where: { id: bankRaw, household_id: householdId },
        select: { id: true },
      });
      payment_bank_account_id = ba?.id ?? null;
    }
  } else if (payment_method === "digital_payment") {
    const digRaw = (formData.get("payment_digital_payment_method_id") as string)?.trim() || "";
    if (digRaw) {
      const d = await prisma.digital_payment_methods.findFirst({
        where: { id: digRaw, household_id: householdId },
        select: { id: true },
      });
      payment_digital_payment_method_id = d?.id ?? null;
    }
  }

  return {
    payment_date,
    payment_method,
    payment_bank_account_id,
    payment_digital_payment_method_id,
  };
}

function isOrganizationPaidPrivateClinicJob(job: {
  is_private_clinic: boolean;
  external_reporting_system: string | null;
}): boolean {
  return job.is_private_clinic && Boolean(job.external_reporting_system);
}

function parseAppointmentStatus(raw: string | null | undefined): TherapyAppointmentStatus | null {
  if (raw === "scheduled" || raw === "cancelled" || raw === "completed") return raw;
  return null;
}

function parseSeriesRecurrence(raw: string | null | undefined): TherapyAppointmentRecurrence | null {
  if (raw === "weekly" || raw === "biweekly") return raw;
  return null;
}

function parseBillingBasis(raw: string | null | undefined): TherapyBillingBasis | null {
  if (raw === "per_treatment" || raw === "per_month") return raw;
  return null;
}

function parseBillingTiming(raw: string | null | undefined): TherapyBillingTiming | null {
  if (raw === "in_advance" || raw === "in_arrears") return raw;
  return null;
}

function parseKupatHolim(
  raw: string | null | undefined,
): "clalit" | "maccabi" | "meuhedet" | "leumit" | null {
  if (raw === "clalit" || raw === "maccabi" || raw === "meuhedet" || raw === "leumit") return raw;
  return null;
}

function parsePersonalClientBillingFields(formData: FormData, isPersonalClient: boolean) {
  if (!isPersonalClient) {
    return {
      agreed_fee_amount: null,
      agreed_fee_currency: "ILS",
      default_payment_method: null,
    };
  }
  const amountRaw = (formData.get("agreed_fee_amount") as string | null)?.trim() || "";
  let agreed_fee_amount: string | null = null;
  if (amountRaw) {
    const n = Number(amountRaw);
    if (Number.isFinite(n) && n > 0) agreed_fee_amount = amountRaw;
  }
  const currencyRaw = (formData.get("agreed_fee_currency") as string | null)?.trim() || "ILS";
  const default_payment_method = parseTreatmentPaymentMethod(
    (formData.get("default_payment_method") as string | null)?.trim() || null,
  );
  return {
    agreed_fee_amount,
    agreed_fee_currency: currencyRaw || "ILS",
    default_payment_method,
  };
}

async function assertFamilyTherapyEnabled(householdId: string): Promise<void> {
  const settings = await prisma.therapy_settings.findUnique({
    where: { household_id: householdId },
    select: { family_therapy_enabled: true },
  });
  if (!settings?.family_therapy_enabled) {
    redirect(`${BASE}`);
  }
}

type EmploymentType = "freelancer" | "employee" | "self_employed" | "contractor_via_company";

function parseEmploymentType(raw: string | null | undefined): EmploymentType | null {
  if (
    raw === "freelancer" ||
    raw === "employee" ||
    raw === "self_employed" ||
    raw === "contractor_via_company"
  ) {
    return raw;
  }
  return null;
}

async function getCurrentUserFamilyMemberId(householdId: string): Promise<string | null> {
  const session = await requireHouseholdMember();
  const userId = session.user.id;
  if (!userId) return null;
  const user = await prisma.users.findFirst({
    where: { id: userId, household_id: householdId, is_active: true },
    select: { family_member_id: true },
  });
  return user?.family_member_id ?? null;
}

async function validateFamilyMemberInHousehold(householdId: string, familyMemberId: string): Promise<boolean> {
  const m = await prisma.family_members.findFirst({
    where: { id: familyMemberId, household_id: householdId, is_active: true },
    select: { id: true },
  });
  return !!m;
}

/** Job create: use linked member, or `family_member_id` from form when user is not linked. */
async function resolveFamilyMemberIdForJobCreate(
  householdId: string,
  formData: FormData,
): Promise<{ ok: true; family_member_id: string } | { ok: false; code: "family" | "member" }> {
  const userFm = await getCurrentUserFamilyMemberId(householdId);
  if (userFm) return { ok: true, family_member_id: userFm };
  const raw = (formData.get("family_member_id") as string | null)?.trim() || "";
  if (!raw) return { ok: false, code: "family" };
  if (!(await validateFamilyMemberInHousehold(householdId, raw))) return { ok: false, code: "member" };
  return { ok: true, family_member_id: raw };
}

async function assertJobForCurrentUserScope(
  householdId: string,
  userFamilyMemberId: string | null,
  jobId: string,
): Promise<boolean> {
  if (userFamilyMemberId) {
    return !!(await assertJobForFamilyMember(householdId, userFamilyMemberId, jobId));
  }
  return !!(await assertJob(householdId, jobId));
}

async function assertClientForCurrentUserScope(
  householdId: string,
  userFamilyMemberId: string | null,
  clientId: string,
): Promise<boolean> {
  if (!userFamilyMemberId) {
    return !!(await assertClient(householdId, clientId));
  }
  const c = await prisma.therapy_clients.findFirst({
    where: {
      id: clientId,
      household_id: householdId,
      OR: [
        { default_job: { family_member_id: userFamilyMemberId, is_private_clinic: true } },
        {
          client_jobs: {
            some: { job: { family_member_id: userFamilyMemberId, is_private_clinic: true } },
          },
        },
      ],
    },
    select: { id: true },
  });
  return !!c;
}

async function assertClientsCoverConsultationDate(
  householdId: string,
  clientIds: string[],
  occurredAtRaw: string,
): Promise<boolean> {
  if (clientIds.length === 0) return true;
  const isoYmd = occurredAtRaw.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoYmd)) return false;
  const rows = await prisma.therapy_clients.findMany({
    where: { household_id: householdId, id: { in: clientIds } },
    select: { id: true, is_active: true, start_date: true, end_date: true },
  });
  if (rows.length !== new Set(clientIds).size) return false;
  return rows.every((row) =>
    clientListedForConsultationDate(
      { isActive: row.is_active, startDate: row.start_date, endDate: row.end_date },
      isoYmd,
    ),
  );
}

async function hasAssociatedTreatmentsForClients(householdId: string, clientIds: string[]): Promise<boolean> {
  if (clientIds.length === 0) return false;
  const [primaryCount, participantCount] = await Promise.all([
    prisma.therapy_treatments.count({
      where: { household_id: householdId, client_id: { in: clientIds } },
    }),
    prisma.therapy_treatment_participants.count({
      where: { household_id: householdId, client_id: { in: clientIds } },
    }),
  ]);
  return primaryCount > 0 || participantCount > 0;
}

/** Client on a receipt must be active, unless re-saving the same inactive client on update. */
async function assertReceiptClientPicker(
  householdId: string,
  userFamilyMemberId: string | null,
  clientId: string,
  priorClientId: string | null | undefined,
): Promise<string | null> {
  if (!(await assertClientForCurrentUserScope(householdId, userFamilyMemberId, clientId))) return null;
  const row = await prisma.therapy_clients.findFirst({
    where: {
      id: clientId,
      household_id: householdId,
      OR: [{ is_active: true }, ...(priorClientId === clientId ? [{ id: clientId }] : [])],
    },
    select: { id: true },
  });
  return row?.id ?? null;
}

async function jobIdsForCurrentUserScope(householdId: string, userFamilyMemberId: string | null): Promise<Set<string>> {
  const rows = await prisma.jobs.findMany({
    where: {
      household_id: householdId,
      is_private_clinic: true,
      ...(userFamilyMemberId ? { family_member_id: userFamilyMemberId } : {}),
    },
    select: { id: true },
  });
  return new Set(rows.map((r) => r.id));
}

async function validateCarInHousehold(householdId: string, carId: string): Promise<boolean> {
  const car = await prisma.cars.findFirst({
    where: { id: carId, household_id: householdId },
    select: { id: true },
  });
  return !!car;
}

async function resolveTankedUpByFamilyMemberId(
  householdId: string,
  raw: string | null | undefined,
  filledAt: Date,
): Promise<{ id: string | null; error: string | null }> {
  const trimmed = typeof raw === "string" ? raw.trim() : "";
  if (!trimmed) {
    return { id: null, error: null };
  }
  const member = await prisma.family_members.findFirst({
    where: { id: trimmed, household_id: householdId, is_active: true },
    select: { id: true, date_of_birth: true },
  });
  if (!member) return { id: null, error: "Invalid family member." };
  if (!member.date_of_birth || !isEligiblePetrolTankerOnFillDate(member.date_of_birth, filledAt)) {
    return { id: null, error: "Choose a family member who is 16 or older on the fill date." };
  }
  return { id: member.id, error: null };
}

// --- Settings ---

function trimOptionalNoteHe(raw: string | null | undefined): string | null {
  const t = raw?.trim();
  return t ? t : null;
}

/** Household users: treatment note labels only (English + optional Hebrew). Tab visibility is super-admin only. */
export async function updateTherapyNoteLabelsFromDashboard(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  await ensureTherapySettings(householdId);

  const note_1_label = (formData.get("note_1_label") as string | null)?.trim() ?? "";
  const note_2_label = (formData.get("note_2_label") as string | null)?.trim() ?? "";
  const note_3_label = (formData.get("note_3_label") as string | null)?.trim() ?? "";
  const note_1_visible = formData.get("note_1_visible") === "on";
  const note_2_visible = formData.get("note_2_visible") === "on";
  const note_3_visible = formData.get("note_3_visible") === "on";
  const note_1_label_he = trimOptionalNoteHe(formData.get("note_1_label_he") as string | null);
  const note_2_label_he = trimOptionalNoteHe(formData.get("note_2_label_he") as string | null);
  const note_3_label_he = trimOptionalNoteHe(formData.get("note_3_label_he") as string | null);

  await prisma.therapy_settings.update({
    where: { household_id: householdId },
    data: {
      note_1_label,
      note_2_label,
      note_3_label,
      note_1_visible,
      note_2_visible,
      note_3_visible,
      note_1_label_he,
      note_2_label_he,
      note_3_label_he,
    },
  });

  revalidatePath(BASE, "layout");
  revalidatePath(`${BASE}/settings`);
  revalidatePath(`${BASE}/treatments`);
  redirect(`${BASE}/settings?saved=1`);
}

export async function updateTherapySettings(formData: FormData) {
  const householdId = await requireSuperAdminHouseholdFromForm(formData);
  await ensureTherapySettings(householdId);

  const note_1_label = (formData.get("note_1_label") as string | null)?.trim() ?? "";
  const note_2_label = (formData.get("note_2_label") as string | null)?.trim() ?? "";
  const note_3_label = (formData.get("note_3_label") as string | null)?.trim() ?? "";
  const note_1_visible = formData.get("note_1_visible") === "on";
  const note_2_visible = formData.get("note_2_visible") === "on";
  const note_3_visible = formData.get("note_3_visible") === "on";
  const note_1_label_he = trimOptionalNoteHe(formData.get("note_1_label_he") as string | null);
  const note_2_label_he = trimOptionalNoteHe(formData.get("note_2_label_he") as string | null);
  const note_3_label_he = trimOptionalNoteHe(formData.get("note_3_label_he") as string | null);

  await prisma.therapy_settings.update({
    where: { household_id: householdId },
    data: {
      note_1_label,
      note_2_label,
      note_3_label,
      note_1_visible,
      note_2_visible,
      note_3_visible,
      note_1_label_he,
      note_2_label_he,
      note_3_label_he,
    },
  });

  revalidatePath(BASE, "layout");
  revalidatePath(`${ADMIN_HOUSEHOLDS}/${householdId}/edit`);
  redirect(`${ADMIN_HOUSEHOLDS}/${householdId}/edit?saved=1`);
}

export async function updateTherapyNavTabs(formData: FormData) {
  const householdId = await requireSuperAdminHouseholdFromForm(formData);
  await ensureTherapySettings(householdId);

  const nav: Record<string, boolean> = {};
  for (const item of PRIVATE_CLINIC_NAV_ITEMS) {
    nav[item.key] = formData.get(`nav_${item.key}`) === "on";
  }

  await prisma.therapy_settings.update({
    where: { household_id: householdId },
    data: { nav_tabs_json: nav },
  });

  revalidatePath(BASE, "layout");
  revalidatePath(`${ADMIN_HOUSEHOLDS}/${householdId}/edit`);
  redirect(`${ADMIN_HOUSEHOLDS}/${householdId}/edit?saved=nav`);
}

// --- Jobs ---

export async function createTherapyJob(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const resolvedFm = await resolveFamilyMemberIdForJobCreate(householdId, formData);
  if (!resolvedFm.ok) {
    redirectPrivateClinicScoped(formData, "error", `${BASE}/jobs`, resolvedFm.code);
  }
  const { family_member_id } = resolvedFm;

  const employment_type = parseEmploymentType((formData.get("employment_type") as string)?.trim() || null);
  const start_date_raw = (formData.get("start_date") as string)?.trim() || "";
  const end_date_raw = (formData.get("end_date") as string)?.trim() || "";
  const job_title = (formData.get("job_title") as string)?.trim() || "";
  const default_session_length_minutes = parsePositiveInt(
    (formData.get("default_session_length_minutes") as string | null) ?? null,
  );

  if (!employment_type || !job_title) {
    redirectPrivateClinicScoped(formData, "error", `${BASE}/jobs`, "missing");
  }
  const start_date = parseDate(start_date_raw || null);
  const end_date = parseDate(end_date_raw || null);
  if (start_date_raw && !start_date) redirectPrivateClinicScoped(formData, "error", `${BASE}/jobs`, "start");
  if (end_date_raw && !end_date) redirectPrivateClinicScoped(formData, "error", `${BASE}/jobs`, "end");
  if (start_date && end_date && end_date < start_date) {
    redirectPrivateClinicScoped(formData, "error", `${BASE}/jobs`, "range");
  }

  await prisma.jobs.create({
    data: {
      id: crypto.randomUUID(),
      household_id: householdId,
      family_member_id,
      employment_type,
      start_date,
      end_date,
      job_title,
      employer_name: (formData.get("employer_name") as string)?.trim() || null,
      external_reporting_system: (formData.get("external_reporting_system") as string)?.trim() || null,
      employer_tax_number: (formData.get("employer_tax_number") as string)?.trim() || null,
      employer_address: (formData.get("employer_address") as string)?.trim() || null,
      notes: (formData.get("notes") as string)?.trim() || null,
      default_session_length_minutes,
      is_active: formData.has("is_active"),
      is_private_clinic: formData.has("is_private_clinic"),
    },
  });

  revalidatePath(`${BASE}/jobs`);
  revalidatePath(`${BASE}/programs`);
  revalidatePath(`${BASE}/getting-started`);
  redirectPrivateClinicScoped(formData, "success", `${BASE}/jobs?created=1`);
}

export async function updateTherapyJob(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const userFm = await getCurrentUserFamilyMemberId(householdId);

  const id = (formData.get("id") as string)?.trim() || "";
  if (!id) redirectPrivateClinicScoped(formData, "error", `${BASE}/jobs`, "id");

  const row = await prisma.jobs.findFirst({
    where: userFm
      ? { id, household_id: householdId, family_member_id: userFm }
      : { id, household_id: householdId },
    select: { id: true },
  });
  if (!row) redirectPrivateClinicScoped(formData, "error", `${BASE}/jobs`, "notfound");

  const employment_type = parseEmploymentType((formData.get("employment_type") as string)?.trim() || null);
  const start_date_raw = (formData.get("start_date") as string)?.trim() || "";
  const end_date_raw = (formData.get("end_date") as string)?.trim() || "";
  const job_title = (formData.get("job_title") as string)?.trim() || "";
  const default_session_length_minutes = parsePositiveInt(
    (formData.get("default_session_length_minutes") as string | null) ?? null,
  );

  if (!employment_type || !job_title) {
    redirectPrivateClinicScoped(formData, "error", `${BASE}/jobs`, "missing");
  }
  const start_date = parseDate(start_date_raw || null);
  const end_date = parseDate(end_date_raw || null);
  if (start_date_raw && !start_date) redirectPrivateClinicScoped(formData, "error", `${BASE}/jobs`, "start");
  if (end_date_raw && !end_date) redirectPrivateClinicScoped(formData, "error", `${BASE}/jobs`, "end");
  if (start_date && end_date && end_date < start_date) {
    redirectPrivateClinicScoped(formData, "error", `${BASE}/jobs`, "range");
  }

  await prisma.jobs.update({
    where: { id },
    data: {
      employment_type,
      start_date,
      end_date,
      job_title,
      employer_name: (formData.get("employer_name") as string)?.trim() || null,
      external_reporting_system: (formData.get("external_reporting_system") as string)?.trim() || null,
      employer_tax_number: (formData.get("employer_tax_number") as string)?.trim() || null,
      employer_address: (formData.get("employer_address") as string)?.trim() || null,
      notes: (formData.get("notes") as string)?.trim() || null,
      default_session_length_minutes,
      is_active: formData.has("is_active"),
      is_private_clinic: formData.has("is_private_clinic"),
    },
  });

  revalidatePath(`${BASE}/jobs`);
  revalidatePath(`${BASE}/programs`);
  revalidatePath(`${BASE}/jobs/${id}/edit`);
  redirectPrivateClinicScoped(formData, "success", `${BASE}/jobs?updated=1`);
}

// --- Petrol ---

export async function createPrivateClinicPetrolFillup(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const dateDisplayFormat = await getCurrentHouseholdDateDisplayFormat();
  const car_id = (formData.get("car_id") as string | null)?.trim() || "";
  const filled_at = parseFilledAtFieldForServer(
    (formData.get("filled_at") as string | null)?.trim() || null,
    dateDisplayFormat,
  );
  const amount_paid = parseMoney((formData.get("amount_paid") as string | null) ?? null);
  const litres = parseLitres((formData.get("litres") as string | null) ?? null);
  const odometerRaw = (formData.get("odometer_km") as string | null)?.trim();
  const odometer_km = odometerRaw ? Math.trunc(Number(odometerRaw)) : NaN;

  if (!car_id || !filled_at || !amount_paid || !litres || !Number.isFinite(odometer_km) || odometer_km < 0) {
    const msg = !filled_at
      ? "Enter a valid fill date (not in the future)."
      : "Date, amount, litres, and odometer are required.";
    redirect(`${BASE}/petrol?${car_id ? `carId=${encodeURIComponent(car_id)}&` : ""}error=${encodeURIComponent(msg)}`);
  }
  if (!(await validateCarInHousehold(householdId, car_id))) {
    redirect(`${BASE}/petrol?carId=${encodeURIComponent(car_id)}&error=${encodeURIComponent("Invalid car")}`);
  }

  const tankedUp = await resolveTankedUpByFamilyMemberId(
    householdId,
    formData.get("tanked_up_by_family_member_id") as string,
    filled_at,
  );
  if (tankedUp.error) {
    redirect(`${BASE}/petrol?carId=${encodeURIComponent(car_id)}&error=${encodeURIComponent(tankedUp.error)}`);
  }

  const linked_transaction_id = await resolveTransactionLink(householdId, formData.get("linked_transaction_id") as string);
  if (linked_transaction_id) {
    const taken = await prisma.car_petrol_fillups.findFirst({
      where: { transaction_id: linked_transaction_id },
      select: { id: true },
    });
    if (taken) {
      redirect(`${BASE}/petrol?carId=${encodeURIComponent(car_id)}&error=${encodeURIComponent("That transaction is already linked to another petrol record.")}`);
    }
  }

  await prisma.car_petrol_fillups.create({
    data: {
      id: crypto.randomUUID(),
      household_id: householdId,
      car_id,
      filled_at,
      amount_paid,
      currency: (formData.get("currency") as string | null)?.trim() || "ILS",
      litres,
      odometer_km,
      transaction_id: linked_transaction_id,
      tanked_up_by_family_member_id: tankedUp.id,
      notes: (formData.get("notes") as string | null)?.trim() || null,
    },
  });

  revalidatePath(`${BASE}/petrol`);
  revalidatePath("/dashboard/petrol-fillups");
  revalidatePath(`/dashboard/cars/${car_id}`);
  redirect(`${BASE}/petrol?carId=${encodeURIComponent(car_id)}&saved=1`);
}

export async function updatePrivateClinicPetrolFillup(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const dateDisplayFormat = await getCurrentHouseholdDateDisplayFormat();
  const id = (formData.get("id") as string | null)?.trim() || "";
  const car_id = (formData.get("car_id") as string | null)?.trim() || "";
  const filled_at = parseFilledAtFieldForServer(
    (formData.get("filled_at") as string | null)?.trim() || null,
    dateDisplayFormat,
  );
  const amount_paid = parseMoney((formData.get("amount_paid") as string | null) ?? null);
  const litres = parseLitres((formData.get("litres") as string | null) ?? null);
  const odometerRaw = (formData.get("odometer_km") as string | null)?.trim();
  const odometer_km = odometerRaw ? Math.trunc(Number(odometerRaw)) : NaN;

  if (!id || !car_id || !filled_at || !amount_paid || !litres || !Number.isFinite(odometer_km) || odometer_km < 0) {
    const msg = !filled_at
      ? "Enter a valid fill date (not in the future)."
      : "Date, amount, litres, and odometer are required.";
    redirect(`${BASE}/petrol?${car_id ? `carId=${encodeURIComponent(car_id)}&` : ""}error=${encodeURIComponent(msg)}`);
  }

  const existing = await prisma.car_petrol_fillups.findFirst({
    where: { id, household_id: householdId, car_id },
    select: { id: true },
  });
  if (!existing) {
    redirect(`${BASE}/petrol?carId=${encodeURIComponent(car_id)}&error=${encodeURIComponent("Fill-up not found.")}`);
  }

  const tankedUp = await resolveTankedUpByFamilyMemberId(
    householdId,
    formData.get("tanked_up_by_family_member_id") as string,
    filled_at,
  );
  if (tankedUp.error) {
    redirect(`${BASE}/petrol?carId=${encodeURIComponent(car_id)}&edit=${encodeURIComponent(id)}&error=${encodeURIComponent(tankedUp.error)}`);
  }

  const linked_transaction_id = await resolveTransactionLink(householdId, formData.get("linked_transaction_id") as string);
  if (linked_transaction_id) {
    const taken = await prisma.car_petrol_fillups.findFirst({
      where: { transaction_id: linked_transaction_id, id: { not: id } },
      select: { id: true },
    });
    if (taken) {
      redirect(`${BASE}/petrol?carId=${encodeURIComponent(car_id)}&edit=${encodeURIComponent(id)}&error=${encodeURIComponent("That transaction is already linked to another petrol record.")}`);
    }
  }

  await prisma.car_petrol_fillups.update({
    where: { id },
    data: {
      filled_at,
      amount_paid,
      currency: (formData.get("currency") as string | null)?.trim() || "ILS",
      litres,
      odometer_km,
      transaction_id: linked_transaction_id,
      tanked_up_by_family_member_id: tankedUp.id,
      notes: (formData.get("notes") as string | null)?.trim() || null,
    },
  });

  revalidatePath(`${BASE}/petrol`);
  revalidatePath("/dashboard/petrol-fillups");
  revalidatePath(`/dashboard/cars/${car_id}`);
  redirect(`${BASE}/petrol?carId=${encodeURIComponent(car_id)}&saved=1`);
}

export async function deletePrivateClinicPetrolFillup(id: string, carId: string) {
  const householdId = await householdIdOrRedirect();
  await prisma.car_petrol_fillups.deleteMany({
    where: { id, car_id: carId, household_id: householdId },
  });
  revalidatePath(`${BASE}/petrol`);
  revalidatePath("/dashboard/petrol-fillups");
  revalidatePath(`/dashboard/cars/${carId}`);
  redirect(`${BASE}/petrol?carId=${encodeURIComponent(carId)}&deleted=1`);
}

// --- Programs ---

export async function createTherapyProgram(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const userFm = await getCurrentUserFamilyMemberId(householdId);
  const fallbackSuccess = `${BASE}/programs?created=1`;
  const fallbackError = `${BASE}/programs`;
  const job_id = (formData.get("job_id") as string)?.trim() || "";
  const name = (formData.get("name") as string)?.trim() || "";
  if (!job_id || !name) redirectPrivateClinicScoped(formData, "error", fallbackError, "missing");
  if (!(await assertJobForCurrentUserScope(householdId, userFm, job_id))) {
    redirectPrivateClinicScoped(formData, "error", fallbackError, "job");
  }

  const visits_per_period_count = parseVisitCount(formData.get("visits_per_period_count") as string | null);
  const visits_per_period_weeks = parseVisitWeeks(formData.get("visits_per_period_weeks") as string | null);
  const default_session_length_minutes = parsePositiveInt(
    (formData.get("default_session_length_minutes") as string | null) ?? null,
  );
  const start_date = parseDate((formData.get("start_date") as string | null) ?? null);
  const end_date = parseDate((formData.get("end_date") as string | null) ?? null);
  const supported_visit_types = parseSupportedVisitTypes(formData.getAll("supported_visit_types"));
  const is_active = formData.has("is_active") && !(end_date && isDateInPast(end_date));

  await prisma.therapy_service_programs.create({
    data: {
      id: crypto.randomUUID(),
      household_id: householdId,
      job_id,
      name,
      start_date,
      end_date,
      description: (formData.get("description") as string)?.trim() || null,
      sort_order: Number(formData.get("sort_order") || 0) || 0,
      is_active,
      supported_visit_types,
      visits_per_period_count,
      visits_per_period_weeks,
      default_session_length_minutes,
    },
  });

  revalidatePath(`${BASE}/programs`);
  redirectPrivateClinicScoped(formData, "success", fallbackSuccess);
}

export async function updateTherapyProgram(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const userFm = await getCurrentUserFamilyMemberId(householdId);
  const id = (formData.get("id") as string)?.trim() || "";
  const job_id = (formData.get("job_id") as string)?.trim() || "";
  const fallbackError = `${BASE}/programs`;
  if (!id) redirectPrivateClinicScoped(formData, "error", fallbackError, "id");
  const row = await prisma.therapy_service_programs.findFirst({
    where: { id, household_id: householdId },
  });
  if (!row) redirectPrivateClinicScoped(formData, "error", fallbackError, "notfound");
  if (!(await assertJobForCurrentUserScope(householdId, userFm, row.job_id))) {
    redirectPrivateClinicScoped(formData, "error", fallbackError, "job");
  }
  if (!job_id || !(await assertJobForCurrentUserScope(householdId, userFm, job_id))) {
    redirectPrivateClinicScoped(formData, "error", fallbackError, "job");
  }

  const visits_per_period_count = parseVisitCount(formData.get("visits_per_period_count") as string | null);
  const visits_per_period_weeks = parseVisitWeeks(formData.get("visits_per_period_weeks") as string | null);
  const default_session_length_minutes = parsePositiveInt(
    (formData.get("default_session_length_minutes") as string | null) ?? null,
  );
  const start_date = parseDate((formData.get("start_date") as string | null) ?? null);
  const end_date = parseDate((formData.get("end_date") as string | null) ?? null);
  const supported_visit_types = parseSupportedVisitTypes(formData.getAll("supported_visit_types"));
  const is_active = formData.has("is_active") && !(end_date && isDateInPast(end_date));

  await prisma.therapy_service_programs.update({
    where: { id },
    data: {
      job_id,
      name: (formData.get("name") as string)?.trim() || row.name,
      start_date,
      end_date,
      description: (formData.get("description") as string)?.trim() || null,
      sort_order: Number(formData.get("sort_order") || row.sort_order) || 0,
      is_active,
      supported_visit_types,
      visits_per_period_count,
      visits_per_period_weeks,
      default_session_length_minutes,
    },
  });

  revalidatePath(`${BASE}/programs`);
  revalidatePath(`${BASE}/programs/${id}/edit`);
  redirectPrivateClinicScoped(formData, "success", `${BASE}/programs/${id}/edit?updated=1`);
}

export async function deleteTherapyProgram(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const userFm = await getCurrentUserFamilyMemberId(householdId);
  const id = (formData.get("id") as string)?.trim() || "";
  const fallbackSuccess = `${BASE}/programs?updated=1`;
  const fallbackError = `${BASE}/programs`;
  if (!id) redirectPrivateClinicScoped(formData, "error", fallbackError, "id");
  const row = await prisma.therapy_service_programs.findFirst({
    where: { id, household_id: householdId },
    select: { job_id: true },
  });
  if (!row) redirectPrivateClinicScoped(formData, "error", fallbackError, "notfound");
  if (!(await assertJobForCurrentUserScope(householdId, userFm, row.job_id))) {
    redirectPrivateClinicScoped(formData, "error", fallbackError, "job");
  }
  const [treatmentsCount, receiptsCount, seriesCount, appointmentsCount, clientsCount, consultationsCount] =
    await Promise.all([
    prisma.therapy_treatments.count({ where: { household_id: householdId, program_id: id } }),
    prisma.therapy_receipts.count({ where: { household_id: householdId, program_id: id } }),
    prisma.therapy_appointment_series.count({ where: { household_id: householdId, program_id: id } }),
    prisma.therapy_appointments.count({ where: { household_id: householdId, program_id: id } }),
    prisma.therapy_clients.count({ where: { household_id: householdId, default_program_id: id } }),
    prisma.therapy_consultations.count({ where: { household_id: householdId, program_id: id } }),
  ]);
  if (treatmentsCount || receiptsCount || seriesCount || appointmentsCount || clientsCount || consultationsCount) {
    redirectPrivateClinicScoped(formData, "error", `${BASE}/programs/${id}/edit`, "linked");
  }
  revalidatePath(`${BASE}/programs/${id}/edit`);
  await prisma.therapy_service_programs.deleteMany({
    where: { id, household_id: householdId },
  });
  revalidatePath(`${BASE}/programs`);
  redirectPrivateClinicScoped(formData, "success", fallbackSuccess);
}

const THERAPY_VISIT_TYPES: TherapyVisitType[] = ["clinic", "home", "phone", "video"];

export async function saveTherapyJobVisitTypeDefaults(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const userFamilyMemberId = await getCurrentUserFamilyMemberId(householdId);
  const job_id = (formData.get("job_id") as string)?.trim() || "";
  if (!job_id) redirectPrivateClinicScoped(formData, "error", `${BASE}/jobs`, "missing");
  if (!(await assertJobForCurrentUserScope(householdId, userFamilyMemberId, job_id))) {
    redirectPrivateClinicScoped(formData, "error", `${BASE}/jobs`, "job");
  }

  for (const vt of THERAPY_VISIT_TYPES) {
    const amountStr = parseMoney(formData.get(`amount_${vt}`) as string);
    const currencyRaw = (formData.get(`currency_${vt}`) as string)?.trim() || "ILS";
    const currency = currencyRaw.slice(0, 12) || "ILS";

    const existing = await prisma.therapy_visit_type_default_amounts.findFirst({
      where: {
        household_id: householdId,
        job_id,
        program_id: null,
        visit_type: vt,
      },
    });

    if (!amountStr) {
      if (existing) {
        await prisma.therapy_visit_type_default_amounts.delete({ where: { id: existing.id } });
      }
    } else if (existing) {
      await prisma.therapy_visit_type_default_amounts.update({
        where: { id: existing.id },
        data: { amount: amountStr, currency },
      });
    } else {
      await prisma.therapy_visit_type_default_amounts.create({
        data: {
          id: crypto.randomUUID(),
          household_id: householdId,
          job_id,
          program_id: null,
          visit_type: vt,
          amount: amountStr,
          currency,
        },
      });
    }
  }

  revalidatePath(`${BASE}/jobs`);
  revalidatePath(`${BASE}/jobs/${job_id}/edit`);
  revalidatePath(`${BASE}/treatments`);
  redirectPrivateClinicScoped(formData, "success", `${BASE}/jobs?updated=1`);
}

export async function saveTherapyProgramVisitTypeDefaults(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const userFamilyMemberId = await getCurrentUserFamilyMemberId(householdId);
  const program_id = (formData.get("program_id") as string)?.trim() || "";
  const fallbackError = `${BASE}/programs`;
  if (!program_id) redirectPrivateClinicScoped(formData, "error", fallbackError, "missing");

  const prog = await assertProgram(householdId, program_id);
  if (!prog) redirectPrivateClinicScoped(formData, "error", fallbackError, "notfound");
  if (!(await assertJobForCurrentUserScope(householdId, userFamilyMemberId, prog.job_id))) {
    redirectPrivateClinicScoped(formData, "error", fallbackError, "job");
  }

  const job_id = prog.job_id;

  for (const vt of THERAPY_VISIT_TYPES) {
    const amountStr = parseMoney(formData.get(`amount_${vt}`) as string);
    const currencyRaw = (formData.get(`currency_${vt}`) as string)?.trim() || "ILS";
    const currency = currencyRaw.slice(0, 12) || "ILS";

    const existing = await prisma.therapy_visit_type_default_amounts.findFirst({
      where: {
        household_id: householdId,
        program_id,
        visit_type: vt,
      },
    });

    if (!amountStr) {
      if (existing) {
        await prisma.therapy_visit_type_default_amounts.delete({ where: { id: existing.id } });
      }
    } else if (existing) {
      await prisma.therapy_visit_type_default_amounts.update({
        where: { id: existing.id },
        data: { amount: amountStr, currency, job_id },
      });
    } else {
      await prisma.therapy_visit_type_default_amounts.create({
        data: {
          id: crypto.randomUUID(),
          household_id: householdId,
          job_id,
          program_id,
          visit_type: vt,
          amount: amountStr,
          currency,
        },
      });
    }
  }

  revalidatePath(`${BASE}/programs`);
  revalidatePath(`${BASE}/programs/${program_id}/edit`);
  revalidatePath(`${BASE}/treatments`);
  redirectPrivateClinicScoped(formData, "success", `${BASE}/programs/${program_id}/edit?updated=1`);
}

async function saveConsultationTypeDefaultRows(params: {
  householdId: string;
  jobId: string;
  programId: string | null;
  formData: FormData;
}) {
  const scope = params.programId
    ? { household_id: params.householdId, program_id: params.programId }
    : { household_id: params.householdId, job_id: params.jobId, program_id: null };
  const existingRows = await prisma.therapy_consultation_type_default_amounts.findMany({
    where: scope,
    select: { consultation_type_id: true },
  });
  const types = await prisma.therapy_consultation_types.findMany({
    where: {
      household_id: params.householdId,
      OR: [
        { is_active: true },
        ...(existingRows.length
          ? [{ id: { in: existingRows.map((row) => row.consultation_type_id) } }]
          : []),
      ],
    },
    select: { id: true },
  });

  for (const type of types) {
    const amountStr = parseMoney(params.formData.get(`amount_${type.id}`) as string);
    const currencyRaw = (params.formData.get(`currency_${type.id}`) as string)?.trim() || "ILS";
    const currency = currencyRaw.slice(0, 12) || "ILS";
    const existing = await prisma.therapy_consultation_type_default_amounts.findFirst({
      where: { ...scope, consultation_type_id: type.id },
    });

    if (!amountStr) {
      if (existing) {
        await prisma.therapy_consultation_type_default_amounts.delete({ where: { id: existing.id } });
      }
    } else if (existing) {
      await prisma.therapy_consultation_type_default_amounts.update({
        where: { id: existing.id },
        data: { amount: amountStr, currency, job_id: params.jobId },
      });
    } else {
      await prisma.therapy_consultation_type_default_amounts.create({
        data: {
          id: crypto.randomUUID(),
          household_id: params.householdId,
          job_id: params.jobId,
          program_id: params.programId,
          consultation_type_id: type.id,
          amount: amountStr,
          currency,
        },
      });
    }
  }
}

export async function saveTherapyJobConsultationTypeDefaults(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const userFamilyMemberId = await getCurrentUserFamilyMemberId(householdId);
  const job_id = (formData.get("job_id") as string)?.trim() || "";
  if (!job_id) redirectPrivateClinicScoped(formData, "error", `${BASE}/jobs`, "missing");
  if (!(await assertJobForCurrentUserScope(householdId, userFamilyMemberId, job_id))) {
    redirectPrivateClinicScoped(formData, "error", `${BASE}/jobs`, "job");
  }

  await saveConsultationTypeDefaultRows({
    householdId,
    jobId: job_id,
    programId: null,
    formData,
  });

  revalidatePath(`${BASE}/jobs`);
  revalidatePath(`${BASE}/jobs/${job_id}/edit`);
  revalidatePath(`${BASE}/consultations`);
  redirectPrivateClinicScoped(formData, "success", `${BASE}/jobs?updated=1`);
}

export async function saveTherapyProgramConsultationTypeDefaults(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const userFamilyMemberId = await getCurrentUserFamilyMemberId(householdId);
  const program_id = (formData.get("program_id") as string)?.trim() || "";
  const fallbackError = `${BASE}/programs`;
  if (!program_id) redirectPrivateClinicScoped(formData, "error", fallbackError, "missing");

  const prog = await assertProgram(householdId, program_id);
  if (!prog) redirectPrivateClinicScoped(formData, "error", fallbackError, "notfound");
  if (!(await assertJobForCurrentUserScope(householdId, userFamilyMemberId, prog.job_id))) {
    redirectPrivateClinicScoped(formData, "error", fallbackError, "job");
  }

  await saveConsultationTypeDefaultRows({
    householdId,
    jobId: prog.job_id,
    programId: program_id,
    formData,
  });

  revalidatePath(`${BASE}/programs`);
  revalidatePath(`${BASE}/programs/${program_id}/edit`);
  revalidatePath(`${BASE}/consultations`);
  redirectPrivateClinicScoped(formData, "success", `${BASE}/programs/${program_id}/edit?updated=1`);
}

// --- Clients ---

export async function createTherapyClient(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const userFamilyMemberId = await getCurrentUserFamilyMemberId(householdId);
  const fallbackErrorPath = `${BASE}/clients/new`;
  const first_name = (formData.get("first_name") as string)?.trim() || "";
  const default_job_id = (formData.get("default_job_id") as string)?.trim() || "";
  const family_id_raw = (formData.get("family_id") as string)?.trim() || "";
  const default_program_id_raw = (formData.get("default_program_id") as string)?.trim() || "";
  const default_visit_type_raw = (formData.get("default_visit_type") as string)?.trim() || "";
  if (!first_name || !default_job_id) {
    redirectTherapyClientFormError(formData, fallbackErrorPath, "missing");
  }
  if (!(await assertJobForCurrentUserScope(householdId, userFamilyMemberId, default_job_id))) {
    redirectTherapyClientFormError(formData, fallbackErrorPath, "job");
  }
  let default_program_id: string | null = null;
  if (default_program_id_raw) {
    const prog = await assertProgram(householdId, default_program_id_raw);
    if (!prog || prog.job_id !== default_job_id) {
      redirectTherapyClientFormError(formData, fallbackErrorPath, "program");
    }
    default_program_id = prog.id;
  }
  const default_visit_type = default_visit_type_raw ? parseVisitType(default_visit_type_raw) : null;
  if (default_visit_type_raw && !default_visit_type) {
    redirectTherapyClientFormError(formData, fallbackErrorPath, "visit-type");
  }
  const kupat_holim = parseKupatHolim((formData.get("kupat_holim") as string | null) ?? null);

  const family_id = family_id_raw ? await assertFamily(householdId, family_id_raw) : null;
  const billing_basis = parseBillingBasis((formData.get("billing_basis") as string | null) ?? null);
  const billing_timing = parseBillingTiming((formData.get("billing_timing") as string | null) ?? null);
  const personalBilling = parsePersonalClientBillingFields(formData, family_id == null);

  const jobIdsRaw = formData.getAll("job_ids") as string[];
  const jobIds = [...new Set(jobIdsRaw.map((s) => String(s).trim()).filter(Boolean))];
  if (!jobIds.includes(default_job_id)) jobIds.push(default_job_id);
  const allowedJobIds = await jobIdsForCurrentUserScope(householdId, userFamilyMemberId);

  const id = crypto.randomUUID();
  const mobile = (formData.get("mobile_phone") as string)?.trim() || "";
  const home = (formData.get("home_phone") as string)?.trim() || "";
  const phones = [mobile, home].filter(Boolean).join("\n") || null;
  let visits_per_period_count = parseVisitCount(formData.get("visits_per_period_count") as string | null);
  let visits_per_period_weeks = parseVisitWeeks(formData.get("visits_per_period_weeks") as string | null);
  if (default_program_id) {
    const prog = await prisma.therapy_service_programs.findFirst({
      where: { id: default_program_id, household_id: householdId },
      select: { visits_per_period_count: true, visits_per_period_weeks: true },
    });
    if (prog) {
      if (visits_per_period_count === null && prog.visits_per_period_count != null) {
        visits_per_period_count = prog.visits_per_period_count;
      }
      if (visits_per_period_weeks === null && prog.visits_per_period_weeks != null) {
        visits_per_period_weeks = prog.visits_per_period_weeks;
      }
    }
  }
  if (visits_per_period_count === null) visits_per_period_count = 1;
  if (visits_per_period_weeks === null) visits_per_period_weeks = 1;
  const disability_status_raw = (formData.get("disability_status") as string)?.trim() || "";
  const rehab_basket_status_raw = (formData.get("rehab_basket_status") as string)?.trim() || "";
  const disability_status = CLIENT_STATUS_OPTIONS.has(disability_status_raw) ? disability_status_raw : null;
  const rehab_basket_status = CLIENT_STATUS_OPTIONS.has(rehab_basket_status_raw) ? rehab_basket_status_raw : null;
  const startDate = parseDate((formData.get("start_date") as string) || null);
  const endDate = parseDate((formData.get("end_date") as string) || null);
  if (startDate && endDate && endDate < startDate) {
    redirectTherapyClientFormError(formData, fallbackErrorPath, "range");
  }
  const demographics = parseTherapyClientDemographics(formData);
  if (!demographics.ok) {
    redirectTherapyClientFormError(formData, fallbackErrorPath, demographics.error);
  }
  if (demographics.date_of_birth && startDate && demographics.date_of_birth > startDate) {
    redirectTherapyClientFormError(formData, fallbackErrorPath, "date-of-birth-after-start");
  }
  const end_reason = await resolveTherapyClientEndReasonForSave({
    householdId,
    endDate,
    defaultProgramId: default_program_id,
    endReasonRaw: (formData.get("end_reason") as string) || "",
    formData,
    fallbackPath: fallbackErrorPath,
  });
  const default_session_length_minutes = parsePositiveInt(
    (formData.get("default_session_length_minutes") as string | null) ?? null,
  );

  await prisma.$transaction(async (tx) => {
    await tx.therapy_clients.create({
      data: {
        id,
        household_id: householdId,
        first_name,
        last_name: (formData.get("last_name") as string)?.trim() || null,
        id_number: (formData.get("id_number") as string)?.trim() || null,
        date_of_birth: demographics.date_of_birth,
        age_at_start: resolveAgeAtStartForSave({
          dateOfBirth: demographics.date_of_birth,
          startDate,
          enteredAge: demographics.age_at_start,
        }),
        gender: demographics.gender,
        start_date: startDate,
        end_date: endDate,
        end_reason,
        notes: (formData.get("notes") as string)?.trim() || null,
        team_members: (formData.get("team_members") as string)?.trim() || null,
        default_job_id,
        default_program_id,
        default_visit_type,
        default_session_length_minutes,
        kupat_holim,
        family_id,
        billing_basis,
        billing_timing,
        email: (formData.get("email") as string)?.trim() || null,
        phones,
        address: (formData.get("address") as string)?.trim() || null,
        visits_per_period_count,
        visits_per_period_weeks,
        disability_status,
        rehab_basket_status,
        agreed_fee_amount: personalBilling.agreed_fee_amount,
        agreed_fee_currency: personalBilling.agreed_fee_currency,
        default_payment_method: personalBilling.default_payment_method,
      },
    });

    for (const jid of jobIds) {
      if (!allowedJobIds.has(jid)) continue;
      await tx.therapy_clients_jobs.create({
        data: {
          id: crypto.randomUUID(),
          household_id: householdId,
          client_id: id,
          job_id: jid,
          is_primary: jid === default_job_id,
        },
      });
    }
  });

  await logClinicUsage("clients", "create", { resourceType: "client", resourceId: id });
  revalidatePath(`${BASE}/clients`);
  revalidatePath(`${BASE}/clients/new`);
  revalidatePath(`${BASE}/reminders`);
  redirect(`${BASE}/clients?created=1`);
}

export async function updateTherapyClient(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const userFamilyMemberId = await getCurrentUserFamilyMemberId(householdId);
  const id = (formData.get("id") as string)?.trim() || "";
  if (!(await assertClientForCurrentUserScope(householdId, userFamilyMemberId, id))) {
    redirectTherapyClientFormError(formData, `${BASE}/clients`, "notfound");
  }

  const default_job_id = (formData.get("default_job_id") as string)?.trim() || "";
  const family_id_raw = (formData.get("family_id") as string)?.trim() || "";
  const default_program_id_raw = (formData.get("default_program_id") as string)?.trim() || "";
  const default_visit_type_raw = (formData.get("default_visit_type") as string)?.trim() || "";
  if (!default_job_id) {
    redirectTherapyClientFormError(formData, `${BASE}/clients/${id}/edit`, "missing");
  }
  if (!(await assertJobForCurrentUserScope(householdId, userFamilyMemberId, default_job_id))) {
    redirectTherapyClientFormError(formData, `${BASE}/clients/${id}/edit`, "job");
  }
  let default_program_id: string | null = null;
  if (default_program_id_raw) {
    const prog = await assertProgram(householdId, default_program_id_raw);
    if (!prog || prog.job_id !== default_job_id) {
      redirectTherapyClientFormError(formData, `${BASE}/clients/${id}/edit`, "program");
    }
    default_program_id = prog.id;
  }
  const default_visit_type = default_visit_type_raw ? parseVisitType(default_visit_type_raw) : null;
  if (default_visit_type_raw && !default_visit_type) {
    redirectTherapyClientFormError(formData, `${BASE}/clients/${id}/edit`, "visit-type");
  }
  const kupat_holim = parseKupatHolim((formData.get("kupat_holim") as string | null) ?? null);

  const family_id = family_id_raw ? await assertFamily(householdId, family_id_raw) : null;
  const billing_basis = parseBillingBasis((formData.get("billing_basis") as string | null) ?? null);
  const billing_timing = parseBillingTiming((formData.get("billing_timing") as string | null) ?? null);
  const personalBilling = parsePersonalClientBillingFields(formData, family_id == null);

  const jobIdsRaw = formData.getAll("job_ids") as string[];
  const jobIds = [...new Set(jobIdsRaw.map((s) => String(s).trim()).filter(Boolean))];
  if (!jobIds.includes(default_job_id)) jobIds.push(default_job_id);
  const allowedJobIds = await jobIdsForCurrentUserScope(householdId, userFamilyMemberId);
  const mobile = (formData.get("mobile_phone") as string)?.trim() || "";
  const home = (formData.get("home_phone") as string)?.trim() || "";
  const phones = [mobile, home].filter(Boolean).join("\n") || null;
  const visits_per_period_count = parseVisitCount(formData.get("visits_per_period_count") as string | null);
  const visits_per_period_weeks = parseVisitWeeks(formData.get("visits_per_period_weeks") as string | null);
  const disability_status_raw = (formData.get("disability_status") as string)?.trim() || "";
  const rehab_basket_status_raw = (formData.get("rehab_basket_status") as string)?.trim() || "";
  const disability_status = CLIENT_STATUS_OPTIONS.has(disability_status_raw) ? disability_status_raw : null;
  const rehab_basket_status = CLIENT_STATUS_OPTIONS.has(rehab_basket_status_raw) ? rehab_basket_status_raw : null;
  const startDate = parseDate((formData.get("start_date") as string) || null);
  const endDate = parseDate((formData.get("end_date") as string) || null);
  if (startDate && endDate && endDate < startDate) {
    redirectTherapyClientFormError(formData, `${BASE}/clients/${id}/edit`, "range");
  }
  const demographics = parseTherapyClientDemographics(formData);
  if (!demographics.ok) {
    redirectTherapyClientFormError(formData, `${BASE}/clients/${id}/edit`, demographics.error);
  }
  if (demographics.date_of_birth && startDate && demographics.date_of_birth > startDate) {
    redirectTherapyClientFormError(formData, `${BASE}/clients/${id}/edit`, "date-of-birth-after-start");
  }
  const end_reason = await resolveTherapyClientEndReasonForSave({
    householdId,
    endDate,
    defaultProgramId: default_program_id,
    endReasonRaw: (formData.get("end_reason") as string) || "",
    formData,
    fallbackPath: `${BASE}/clients/${id}/edit`,
  });
  const default_session_length_minutes = parsePositiveInt(
    (formData.get("default_session_length_minutes") as string | null) ?? null,
  );

  try {
    await prisma.$transaction(async (tx) => {
      await tx.therapy_clients.update({
        where: { id },
        data: {
          first_name: (formData.get("first_name") as string)?.trim() || "",
          last_name: (formData.get("last_name") as string)?.trim() || null,
          id_number: (formData.get("id_number") as string)?.trim() || null,
          date_of_birth: demographics.date_of_birth,
          age_at_start: resolveAgeAtStartForSave({
            dateOfBirth: demographics.date_of_birth,
            startDate,
            enteredAge: demographics.age_at_start,
          }),
          gender: demographics.gender,
          start_date: startDate,
          end_date: endDate,
          end_reason,
          notes: (formData.get("notes") as string)?.trim() || null,
          team_members: (formData.get("team_members") as string)?.trim() || null,
          default_job_id,
          default_program_id,
          default_visit_type,
          default_session_length_minutes,
          kupat_holim,
          family_id,
          billing_basis,
          billing_timing,
          email: (formData.get("email") as string)?.trim() || null,
          phones,
          address: (formData.get("address") as string)?.trim() || null,
          visits_per_period_count,
          visits_per_period_weeks,
          disability_status,
          rehab_basket_status,
          is_active: formData.has("is_active"),
          agreed_fee_amount: personalBilling.agreed_fee_amount,
          agreed_fee_currency: personalBilling.agreed_fee_currency,
          default_payment_method: personalBilling.default_payment_method,
        },
      });

      await tx.therapy_clients_jobs.deleteMany({ where: { client_id: id, household_id: householdId } });
      for (const jid of jobIds) {
        if (!allowedJobIds.has(jid)) continue;
        await tx.therapy_clients_jobs.create({
          data: {
            id: crypto.randomUUID(),
            household_id: householdId,
            client_id: id,
            job_id: jid,
            is_primary: jid === default_job_id,
          },
        });
      }
    });
  } catch (error) {
    console.error("updateTherapyClient failed", { householdId, clientId: id, error });
    redirectTherapyClientFormError(formData, `${BASE}/clients/${id}/edit`, "save-failed");
  }

  const session = await getAuthSession();
  const userId = session?.user?.id;
  if (userId) {
    const cancelledCount = await cancelScheduledTherapyAppointmentsAfterClientCareChange({
      householdId,
      userId,
      userFamilyMemberId,
      clientId: id,
      newIsActive: formData.has("is_active"),
      newEndDate: endDate,
    });
    if (cancelledCount > 0) {
      revalidatePath(`${BASE}/appointments`);
      revalidatePath(`${BASE}/reports`);
    }
  }

  await logClinicUsage("clients", "update", { resourceType: "client", resourceId: id });
  revalidatePath(`${BASE}/clients`);
  revalidatePath(`${BASE}/clients/${id}/edit`);
  revalidatePath(`${BASE}/upcoming-visits`);
  revalidatePath(`${BASE}/reminders`);
  revalidatePath(`${BASE}/dashboard`);
  redirect(`${BASE}/clients?updated=1`);
}

export async function deleteTherapyClient(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const userFamilyMemberId = await getCurrentUserFamilyMemberId(householdId);
  const id = (formData.get("id") as string | null)?.trim() || "";
  if (!id) redirect(`${BASE}/clients?error=missing`);
  if (!(await assertClientForCurrentUserScope(householdId, userFamilyMemberId, id))) {
    redirect(`${BASE}/clients?error=notfound`);
  }
  if (await hasAssociatedTreatmentsForClients(householdId, [id])) {
    redirectTherapyClientFormError(formData, `${BASE}/clients/${id}/edit`, "has-treatments");
  }

  await prisma.therapy_clients.delete({
    where: { id },
  });

  await logClinicUsage("clients", "delete", { resourceType: "client", resourceId: id });
  revalidatePath(`${BASE}/clients`);
  revalidatePath(`${BASE}/families`);
  revalidatePath(`${BASE}/treatments`);
  revalidatePath(`${BASE}/receipts`);
  redirect(`${BASE}/clients?updated=1`);
}

export async function addTherapyClientRelationship(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const userFamilyMemberId = await getCurrentUserFamilyMemberId(householdId);
  const from_client_id = (formData.get("from_client_id") as string)?.trim() || "";
  const to_client_id = (formData.get("to_client_id") as string)?.trim() || "";
  const relRaw = (formData.get("relationship") as string)?.trim() || "";
  const fallbackEdit = from_client_id ? `${BASE}/clients/${from_client_id}/edit` : `${BASE}/clients`;

  if (!from_client_id || !to_client_id || !relRaw) {
    redirectTherapyClientFormError(formData, fallbackEdit, "rel-missing");
  }
  if (from_client_id === to_client_id) {
    redirectTherapyClientFormError(formData, `${BASE}/clients/${from_client_id}/edit`, "rel-self");
  }
  const relationship = parseTherapyClientRelationshipType(relRaw);
  if (!relationship) {
    redirectTherapyClientFormError(formData, `${BASE}/clients/${from_client_id}/edit`, "rel-type");
  }
  if (!(await assertClientForCurrentUserScope(householdId, userFamilyMemberId, from_client_id))) {
    redirectTherapyClientFormError(formData, `${BASE}/clients`, "notfound");
  }
  if (!(await assertClientForCurrentUserScope(householdId, userFamilyMemberId, to_client_id))) {
    redirectTherapyClientFormError(formData, `${BASE}/clients/${from_client_id}/edit`, "rel-client");
  }

  try {
    await prisma.therapy_client_relationships.create({
      data: {
        id: crypto.randomUUID(),
        household_id: householdId,
        from_client_id,
        to_client_id,
        relationship,
      },
    });
  } catch (e: unknown) {
    const code = e && typeof e === "object" && "code" in e ? String((e as { code: string }).code) : "";
    if (code === "P2002") {
      redirectTherapyClientFormError(formData, `${BASE}/clients/${from_client_id}/edit`, "rel-duplicate");
    }
    throw e;
  }

  revalidatePath(`${BASE}/clients`);
  revalidatePath(`${BASE}/clients/${from_client_id}/edit`);
  redirect(`${BASE}/clients/${from_client_id}/edit?updated=1`);
}

export async function removeTherapyClientRelationship(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const userFamilyMemberId = await getCurrentUserFamilyMemberId(householdId);
  const id = (formData.get("id") as string)?.trim() || "";
  const from_client_id = (formData.get("from_client_id") as string)?.trim() || "";
  if (!id || !from_client_id) {
    redirectTherapyClientFormError(formData, `${BASE}/clients`, "rel-missing");
  }
  if (!(await assertClientForCurrentUserScope(householdId, userFamilyMemberId, from_client_id))) {
    redirectTherapyClientFormError(formData, `${BASE}/clients`, "notfound");
  }
  const row = await prisma.therapy_client_relationships.findFirst({
    where: { id, household_id: householdId, from_client_id },
    select: { id: true },
  });
  if (!row) {
    redirectTherapyClientFormError(formData, `${BASE}/clients/${from_client_id}/edit`, "rel-notfound");
  }
  await prisma.therapy_client_relationships.delete({ where: { id } });
  revalidatePath(`${BASE}/clients`);
  revalidatePath(`${BASE}/clients/${from_client_id}/edit`);
  redirect(`${BASE}/clients/${from_client_id}/edit?updated=1`);
}

function parseHoldReasonField(raw: string): TherapyClientHoldReason | null | "invalid" {
  const s = raw.trim();
  if (!s) return null;
  if (s === "hospital" || s === "other") return s;
  return "invalid";
}

function holdConflict(
  periods: { started_on: Date; ended_on: Date | null }[],
): "overlap" | "open" | null {
  if (periods.filter((p) => p.ended_on == null).length > 1) return "open";
  for (let i = 0; i < periods.length; i++) {
    for (let j = i + 1; j < periods.length; j++) {
      if (holdPeriodRangesOverlap(periods[i]!, periods[j]!)) return "overlap";
    }
  }
  return null;
}

function revalidateTherapyClientHoldPaths(clientId: string) {
  revalidatePath(`${BASE}/clients`);
  revalidatePath(`${BASE}/clients/${clientId}/edit`);
  revalidatePath(`${BASE}/upcoming-visits`);
  revalidatePath(`${BASE}/dashboard`);
  revalidatePath(`${BASE}/reminders`);
}

async function redirectAfterTherapyClientHoldChange(
  householdId: string,
  clientId: string,
): Promise<never> {
  const open = await prisma.therapy_client_hold_periods.findFirst({
    where: { household_id: householdId, client_id: clientId, ended_on: null },
    select: { id: true },
  });
  const holds = open ? "" : "&holds=1";
  redirect(`${BASE}/clients/${clientId}/edit?updated=1${holds}`);
}

async function syncTherapyClientOnHoldFlag(
  tx: Prisma.TransactionClient,
  householdId: string,
  clientId: string,
) {
  const periods = await tx.therapy_client_hold_periods.findMany({
    where: { household_id: householdId, client_id: clientId },
    select: { started_on: true, ended_on: true },
  });
  const on_hold = dayIsCoveredByHold(clinicCalendarTodayUtc(), periods);
  await tx.therapy_clients.update({
    where: { id: clientId },
    data: { on_hold },
  });
}

export async function placeTherapyClientOnHold(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const userFamilyMemberId = await getCurrentUserFamilyMemberId(householdId);
  const client_id = (formData.get("client_id") as string)?.trim() || "";
  const fallbackEdit = client_id ? `${BASE}/clients/${client_id}/edit` : `${BASE}/clients`;
  if (!client_id) {
    redirectTherapyClientFormError(formData, fallbackEdit, "notfound");
  }
  if (!(await assertClientForCurrentUserScope(householdId, userFamilyMemberId, client_id))) {
    redirectTherapyClientFormError(formData, `${BASE}/clients`, "notfound");
  }
  const started_on = parseDashboardYmd((formData.get("started_on") as string) || "");
  if (!started_on) {
    redirectTherapyClientFormError(formData, fallbackEdit, "hold-start");
  }
  const reason = parseHoldReasonField((formData.get("reason") as string) || "");
  if (reason === "invalid") {
    redirectTherapyClientFormError(formData, fallbackEdit, "hold-reason");
  }
  const notes = (formData.get("notes") as string)?.trim() || null;

  const existing = await prisma.therapy_client_hold_periods.findMany({
    where: { household_id: householdId, client_id },
    select: { started_on: true, ended_on: true },
  });
  const conflict = holdConflict([...existing, { started_on, ended_on: null }]);
  if (conflict === "open") {
    redirectTherapyClientFormError(formData, fallbackEdit, "hold-open");
  }
  if (conflict === "overlap") {
    redirectTherapyClientFormError(formData, fallbackEdit, "hold-overlap");
  }

  await prisma.$transaction(async (tx) => {
    await tx.therapy_client_hold_periods.create({
      data: {
        id: crypto.randomUUID(),
        household_id: householdId,
        client_id,
        started_on,
        ended_on: null,
        reason,
        notes,
      },
    });
    await syncTherapyClientOnHoldFlag(tx, householdId, client_id);
  });

  await logClinicUsage("clients", "hold-place", { resourceType: "client", resourceId: client_id });
  revalidateTherapyClientHoldPaths(client_id);
  await redirectAfterTherapyClientHoldChange(householdId, client_id);
}

export async function updateTherapyClientHoldPeriod(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const userFamilyMemberId = await getCurrentUserFamilyMemberId(householdId);
  const client_id = (formData.get("client_id") as string)?.trim() || "";
  const id = (formData.get("id") as string)?.trim() || "";
  const fallbackEdit = client_id ? `${BASE}/clients/${client_id}/edit` : `${BASE}/clients`;
  if (!client_id || !id) {
    redirectTherapyClientFormError(formData, fallbackEdit, "hold-notfound");
  }
  if (!(await assertClientForCurrentUserScope(householdId, userFamilyMemberId, client_id))) {
    redirectTherapyClientFormError(formData, `${BASE}/clients`, "notfound");
  }
  const started_on = parseDashboardYmd((formData.get("started_on") as string) || "");
  if (!started_on) {
    redirectTherapyClientFormError(formData, fallbackEdit, "hold-start");
  }
  const endedRaw = (formData.get("ended_on") as string)?.trim() || "";
  const ended_on = endedRaw ? parseDashboardYmd(endedRaw) : null;
  if (endedRaw && !ended_on) {
    redirectTherapyClientFormError(formData, fallbackEdit, "hold-dates");
  }
  if (ended_on && ended_on < started_on) {
    redirectTherapyClientFormError(formData, fallbackEdit, "hold-dates");
  }
  const reason = parseHoldReasonField((formData.get("reason") as string) || "");
  if (reason === "invalid") {
    redirectTherapyClientFormError(formData, fallbackEdit, "hold-reason");
  }
  const notes = (formData.get("notes") as string)?.trim() || null;

  const row = await prisma.therapy_client_hold_periods.findFirst({
    where: { id, household_id: householdId, client_id },
    select: { id: true },
  });
  if (!row) {
    redirectTherapyClientFormError(formData, fallbackEdit, "hold-notfound");
  }
  const others = await prisma.therapy_client_hold_periods.findMany({
    where: { household_id: householdId, client_id, NOT: { id } },
    select: { started_on: true, ended_on: true },
  });
  const conflict = holdConflict([...others, { started_on, ended_on }]);
  if (conflict === "open") {
    redirectTherapyClientFormError(formData, fallbackEdit, "hold-open");
  }
  if (conflict === "overlap") {
    redirectTherapyClientFormError(formData, fallbackEdit, "hold-overlap");
  }

  await prisma.$transaction(async (tx) => {
    await tx.therapy_client_hold_periods.update({
      where: { id },
      data: { started_on, ended_on, reason, notes },
    });
    await syncTherapyClientOnHoldFlag(tx, householdId, client_id);
  });

  await logClinicUsage("clients", "hold-update", { resourceType: "client", resourceId: client_id });
  revalidateTherapyClientHoldPaths(client_id);
  await redirectAfterTherapyClientHoldChange(householdId, client_id);
}

export async function deleteTherapyClientHoldPeriod(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const userFamilyMemberId = await getCurrentUserFamilyMemberId(householdId);
  const client_id = (formData.get("client_id") as string)?.trim() || "";
  const id = (formData.get("id") as string)?.trim() || "";
  const fallbackEdit = client_id ? `${BASE}/clients/${client_id}/edit` : `${BASE}/clients`;
  if (!client_id || !id) {
    redirectTherapyClientFormError(formData, fallbackEdit, "hold-notfound");
  }
  if (!(await assertClientForCurrentUserScope(householdId, userFamilyMemberId, client_id))) {
    redirectTherapyClientFormError(formData, `${BASE}/clients`, "notfound");
  }

  const row = await prisma.therapy_client_hold_periods.findFirst({
    where: { id, household_id: householdId, client_id },
    select: { id: true },
  });
  if (!row) {
    redirectTherapyClientFormError(formData, fallbackEdit, "hold-notfound");
  }

  await prisma.$transaction(async (tx) => {
    await tx.therapy_client_hold_periods.delete({ where: { id } });
    await syncTherapyClientOnHoldFlag(tx, householdId, client_id);
  });

  await logClinicUsage("clients", "hold-delete", { resourceType: "client", resourceId: client_id });
  revalidateTherapyClientHoldPaths(client_id);
  await redirectAfterTherapyClientHoldChange(householdId, client_id);
}

// --- Families ---

function parseUniqueIds(values: FormDataEntryValue[]): string[] {
  const items = values.flatMap((v) =>
    String(v)
      .split(/\r?\n|,/)
      .map((x) => x.trim())
      .filter(Boolean),
  );
  return [...new Set(items)];
}

const FAMILY_MEMBER_POSITIONS = new Set<string>(["father", "mother", "son", "daughter"]);

function parseFamilyMemberPositionField(raw: unknown): TherapyFamilyMemberPosition | null {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw !== "string") return null;
  if (!FAMILY_MEMBER_POSITIONS.has(raw)) return null;
  return raw as TherapyFamilyMemberPosition;
}

type FamilySlotInput =
  | {
      kind: "existing";
      clientId: string;
      firstName: string;
      lastName: string | null;
      position: TherapyFamilyMemberPosition | null;
    }
  | { kind: "new"; firstName: string; lastName: string | null; position: TherapyFamilyMemberPosition };

function parseFamilySlotsFromForm(formData: FormData, fallbackPath: string): FamilySlotInput[] {
  const raw = (formData.get("family_members_json") as string | null)?.trim() ?? "";
  if (!raw) redirectPrivateClinicScoped(formData, "error", fallbackPath, "members-json");
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    redirectPrivateClinicScoped(formData, "error", fallbackPath, "members-json");
  }
  if (!Array.isArray(parsed) || parsed.length === 0) {
    redirectPrivateClinicScoped(formData, "error", fallbackPath, "no-members");
  }
  const out: FamilySlotInput[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== "object") redirectPrivateClinicScoped(formData, "error", fallbackPath, "members-json");
    const rec = item as Record<string, unknown>;
    const kind = rec.kind;
    if (kind === "existing") {
      const clientId = String(rec.clientId ?? "").trim();
      if (!clientId) redirectPrivateClinicScoped(formData, "error", fallbackPath, "members-json");
      const firstName = String(rec.firstName ?? "").trim();
      if (!firstName) redirectPrivateClinicScoped(formData, "error", fallbackPath, "members-json");
      const lastNameRaw = String(rec.lastName ?? "").trim();
      const position = parseFamilyMemberPositionField(rec.position);
      out.push({ kind: "existing", clientId, firstName, lastName: lastNameRaw || null, position });
    } else if (kind === "new") {
      const firstName = String(rec.firstName ?? "").trim();
      const lastNameRaw = String(rec.lastName ?? "").trim();
      const position = parseFamilyMemberPositionField(rec.position);
      if (!firstName || !position) redirectPrivateClinicScoped(formData, "error", fallbackPath, "members-json");
      out.push({ kind: "new", firstName, lastName: lastNameRaw || null, position });
    } else {
      redirectPrivateClinicScoped(formData, "error", fallbackPath, "members-json");
    }
  }
  return out;
}

async function resolveOrderedFamilyMemberRows(
  formData: FormData,
  fallbackPath: string,
  householdId: string,
  userFamilyMemberId: string | null,
  slots: FamilySlotInput[],
  newClientStartDate: Date | null,
  requestedDefaultJobIdRaw: string | null,
  familyName: string,
): Promise<{ clientId: string; member_position: TherapyFamilyMemberPosition | null }[]> {
  const newSlots = slots.filter((s): s is Extract<FamilySlotInput, { kind: "new" }> => s.kind === "new");
  let defaultJobId: string | null = null;
  if (newSlots.length > 0) {
    const requestedDefaultJobId = requestedDefaultJobIdRaw?.trim() ?? "";
    if (requestedDefaultJobId) {
      if (!(await assertJobForCurrentUserScope(householdId, userFamilyMemberId, requestedDefaultJobId))) {
        redirectPrivateClinicScoped(formData, "error", fallbackPath, "job");
      }
      defaultJobId = requestedDefaultJobId;
    } else {
      const defaultJob = await prisma.jobs.findFirst({
        where: {
          household_id: householdId,
          is_private_clinic: true,
          is_active: true,
          ...(userFamilyMemberId ? { family_member_id: userFamilyMemberId } : {}),
        },
        orderBy: [{ start_date: "desc" }],
        select: { id: true },
      });
      if (!defaultJob) redirectPrivateClinicScoped(formData, "error", fallbackPath, "no-job");
      defaultJobId = defaultJob.id;
    }
  }

  const createdNewIds = await (async () => {
    if (newSlots.length === 0 || !defaultJobId) return [] as string[];
    return prisma.$transaction(async (tx) => {
      const ids: string[] = [];
      for (const slot of newSlots) {
        const id = crypto.randomUUID();
        await tx.therapy_clients.create({
          data: {
            id,
            household_id: householdId,
            first_name: slot.firstName,
            last_name: familyName,
            default_job_id: defaultJobId,
            visits_per_period_count: 1,
            visits_per_period_weeks: 1,
            ...(newClientStartDate ? { start_date: newClientStartDate } : {}),
          },
        });
        await tx.therapy_clients_jobs.create({
          data: {
            id: crypto.randomUUID(),
            household_id: householdId,
            client_id: id,
            job_id: defaultJobId,
            is_primary: true,
          },
        });
        ids.push(id);
      }
      return ids;
    });
  })();

  let newIdx = 0;
  const resolved: { clientId: string; member_position: TherapyFamilyMemberPosition | null }[] = [];
  for (const slot of slots) {
    if (slot.kind === "existing") {
      if (!(await assertClientForCurrentUserScope(householdId, userFamilyMemberId, slot.clientId))) {
        redirectPrivateClinicScoped(formData, "error", fallbackPath, "client");
      }
      await prisma.therapy_clients.update({
        where: { id: slot.clientId },
        data: {
          first_name: slot.firstName,
          last_name: slot.lastName,
        },
      });
      resolved.push({ clientId: slot.clientId, member_position: slot.position });
    } else {
      const clientId = createdNewIds[newIdx++];
      if (!clientId) redirectPrivateClinicScoped(formData, "error", fallbackPath, "members-json");
      resolved.push({ clientId, member_position: slot.position });
    }
  }
  return resolved;
}

export async function createTherapyFamily(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  await assertFamilyTherapyEnabled(householdId);
  const userFamilyMemberId = await getCurrentUserFamilyMemberId(householdId);
  const fallbackPath = `${BASE}/families/new`;
  const name = (formData.get("name") as string | null)?.trim() || "";
  if (!name) redirectPrivateClinicScoped(formData, "error", fallbackPath, "missing");
  const familyStartDate = parseDate((formData.get("start_date") as string | null) ?? null);
  const familyEndDate = parseDate((formData.get("end_date") as string | null) ?? null);
  const familyDefaultJobIdRaw = (formData.get("default_job_id") as string | null) ?? null;
  const familyDefaultJobId = familyDefaultJobIdRaw?.trim() || null;
  if (!familyDefaultJobId) {
    redirectPrivateClinicScoped(formData, "error", fallbackPath, "job");
  }
  if (familyEndDate && familyStartDate && familyEndDate < familyStartDate) {
    redirectPrivateClinicScoped(formData, "error", fallbackPath, "date-range");
  }
  if (!(await assertJobForCurrentUserScope(householdId, userFamilyMemberId, familyDefaultJobId))) {
    redirectPrivateClinicScoped(formData, "error", fallbackPath, "job");
  }

  const slots = parseFamilySlotsFromForm(formData, fallbackPath);
  const memberRows = await resolveOrderedFamilyMemberRows(
    formData,
    fallbackPath,
    householdId,
    userFamilyMemberId,
    slots,
    familyStartDate,
    familyDefaultJobId,
    name,
  );
  const mainSlotRaw = Number((formData.get("main_member_slot_index") as string | null) ?? "");
  if (!Number.isInteger(mainSlotRaw) || mainSlotRaw < 0 || mainSlotRaw >= memberRows.length) {
    redirectPrivateClinicScoped(formData, "error", fallbackPath, "main-member");
  }
  const mainFamilyMemberId = memberRows[mainSlotRaw]!.clientId;

  const billing_basis = parseBillingBasis(formData.get("billing_basis") as string | null);
  const billing_timing = parseBillingTiming(formData.get("billing_timing") as string | null);

  const familyId = crypto.randomUUID();
  await prisma.$transaction(async (tx) => {
    await tx.therapy_families.create({
      data: {
        id: familyId,
        household_id: householdId,
        name,
        start_date: familyStartDate,
        end_date: familyEndDate,
        default_job_id: familyDefaultJobId,
        notes: (formData.get("notes") as string | null)?.trim() || null,
        main_family_member_id: mainFamilyMemberId,
        billing_basis,
        billing_timing,
      },
    });
    for (const row of memberRows) {
      await tx.therapy_family_members.create({
        data: {
          id: crypto.randomUUID(),
          household_id: householdId,
          family_id: familyId,
          client_id: row.clientId,
          member_position: row.member_position,
        },
      });
      await tx.therapy_clients.update({
        where: { id: row.clientId },
        data: {
          family_id: familyId,
          default_job_id: familyDefaultJobId,
          ...(familyStartDate ? { start_date: familyStartDate } : {}),
        },
      });
    }
  });

  await logClinicUsage("families", "create", { resourceType: "family", resourceId: familyId });
  revalidatePath(`${BASE}/families`);
  revalidatePath(`${BASE}/clients`);
  revalidatePath(`${BASE}/treatments`);
  revalidatePath(`${BASE}/receipts`);
  redirect(`${BASE}/families?created=1`);
}

export async function updateTherapyFamily(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  await assertFamilyTherapyEnabled(householdId);
  const userFamilyMemberId = await getCurrentUserFamilyMemberId(householdId);
  const id = (formData.get("id") as string | null)?.trim() || "";
  const fallbackPath = id ? `${BASE}/families/${id}/edit` : `${BASE}/families`;
  if (!id) redirectPrivateClinicScoped(formData, "error", `${BASE}/families`, "missing");
  const existing = await prisma.therapy_families.findFirst({
    where: { id, household_id: householdId },
    select: { id: true },
  });
  if (!existing) redirectPrivateClinicScoped(formData, "error", `${BASE}/families`, "notfound");
  const familyStartDate = parseDate((formData.get("start_date") as string | null) ?? null);
  const familyEndDate = parseDate((formData.get("end_date") as string | null) ?? null);
  const familyDefaultJobIdRaw = (formData.get("default_job_id") as string | null) ?? null;
  const familyDefaultJobId = familyDefaultJobIdRaw?.trim() || null;
  if (!familyDefaultJobId) {
    redirectPrivateClinicScoped(formData, "error", fallbackPath, "job");
  }
  if (familyEndDate && familyStartDate && familyEndDate < familyStartDate) {
    redirectPrivateClinicScoped(formData, "error", fallbackPath, "date-range");
  }
  if (!(await assertJobForCurrentUserScope(householdId, userFamilyMemberId, familyDefaultJobId))) {
    redirectPrivateClinicScoped(formData, "error", fallbackPath, "job");
  }

  const slots = parseFamilySlotsFromForm(formData, fallbackPath);
  const memberRows = await resolveOrderedFamilyMemberRows(
    formData,
    fallbackPath,
    householdId,
    userFamilyMemberId,
    slots,
    familyStartDate,
    familyDefaultJobId,
    (formData.get("name") as string | null)?.trim() || "",
  );
  const mainSlotRaw = Number((formData.get("main_member_slot_index") as string | null) ?? "");
  if (!Number.isInteger(mainSlotRaw) || mainSlotRaw < 0 || mainSlotRaw >= memberRows.length) {
    redirectPrivateClinicScoped(formData, "error", fallbackPath, "main-member");
  }
  const mainFamilyMemberId = memberRows[mainSlotRaw]!.clientId;

  const billing_basis = parseBillingBasis(formData.get("billing_basis") as string | null);
  const billing_timing = parseBillingTiming(formData.get("billing_timing") as string | null);

  await prisma.$transaction(async (tx) => {
    await tx.therapy_families.update({
      where: { id },
      data: {
        name: (formData.get("name") as string | null)?.trim() || "",
        start_date: familyStartDate,
        end_date: familyEndDate,
        default_job_id: familyDefaultJobId,
        notes: (formData.get("notes") as string | null)?.trim() || null,
        main_family_member_id: mainFamilyMemberId,
        billing_basis,
        billing_timing,
      },
    });
    await tx.therapy_family_members.deleteMany({ where: { family_id: id, household_id: householdId } });
    await tx.therapy_clients.updateMany({
      where: { household_id: householdId, family_id: id },
      data: { family_id: null },
    });
    for (const row of memberRows) {
      await tx.therapy_family_members.create({
        data: {
          id: crypto.randomUUID(),
          household_id: householdId,
          family_id: id,
          client_id: row.clientId,
          member_position: row.member_position,
        },
      });
      await tx.therapy_clients.update({
        where: { id: row.clientId },
        data: {
          family_id: id,
          default_job_id: familyDefaultJobId,
          ...(familyStartDate ? { start_date: familyStartDate } : {}),
        },
      });
    }
  });

  revalidatePath(`${BASE}/families`);
  revalidatePath(`${BASE}/clients`);
  revalidatePath(`${BASE}/treatments`);
  revalidatePath(`${BASE}/receipts`);
  redirect(`${BASE}/families/${id}/edit?updated=1`);
}

export async function deleteTherapyFamily(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  await assertFamilyTherapyEnabled(householdId);
  const id = (formData.get("id") as string | null)?.trim() || "";
  const deleteMembersAsClients = (formData.get("delete_members_as_clients") as string | null)?.trim() === "1";
  if (!id) redirect(`${BASE}/families?error=missing`);
  const row = await prisma.therapy_families.findFirst({
    where: { id, household_id: householdId },
    select: { id: true },
  });
  if (!row) redirect(`${BASE}/families?error=notfound`);

  const memberIds = (
    await prisma.therapy_family_members.findMany({
      where: { household_id: householdId, family_id: id },
      select: { client_id: true },
    })
  ).map((m) => m.client_id);

  if (deleteMembersAsClients && memberIds.length > 0) {
    if (await hasAssociatedTreatmentsForClients(householdId, memberIds)) {
      redirect(`${BASE}/families/${id}/edit?error=members-have-treatments`);
    }
  }

  await prisma.$transaction(async (tx) => {
    await tx.therapy_clients.updateMany({
      where: { household_id: householdId, family_id: id },
      data: { family_id: null },
    });
    await tx.therapy_family_members.deleteMany({ where: { household_id: householdId, family_id: id } });
    await tx.therapy_families.delete({ where: { id } });
    if (deleteMembersAsClients && memberIds.length > 0) {
      await tx.therapy_clients.deleteMany({
        where: { household_id: householdId, id: { in: memberIds } },
      });
    }
  });

  revalidatePath(`${BASE}/families`);
  revalidatePath(`${BASE}/clients`);
  revalidatePath(`${BASE}/treatments`);
  revalidatePath(`${BASE}/receipts`);
  redirect(`${BASE}/families?updated=1`);
}

// --- Treatments ---

export async function createTherapyTreatment(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const userFm = await getCurrentUserFamilyMemberId(householdId);
  const fallbackPath = `${BASE}/treatments`;
  const appointment_id = (formData.get("appointment_id") as string)?.trim() || "";
  const client_id = (formData.get("client_id") as string)?.trim() || "";
  const job_id = (formData.get("job_id") as string)?.trim() || "";
  const program_id_raw = (formData.get("program_id") as string)?.trim() || "";
  const occurred_date = (formData.get("occurred_date") as string)?.trim() || "";
  const occurred_time = (formData.get("occurred_time") as string)?.trim() || "";
  const amountStr = parseMoney(formData.get("amount") as string);
  const visit_type = parseVisitType((formData.get("visit_type") as string)?.trim() || null);

  if (!client_id || !job_id || !occurred_date || !amountStr || !visit_type) {
    redirectPrivateClinicScoped(formData, "error", fallbackPath, "missing");
  }
  if (!(await assertClientForCurrentUserScope(householdId, userFm, client_id))) {
    redirectPrivateClinicScoped(formData, "error", fallbackPath, "client");
  }
  const primaryClient = await prisma.therapy_clients.findFirst({
    where: { id: client_id, household_id: householdId },
    select: { family_id: true, billing_basis: true, billing_timing: true },
  });
  if (!(await assertJobForCurrentUserScope(householdId, userFm, job_id))) {
    redirectPrivateClinicScoped(formData, "error", fallbackPath, "job");
  }
  const selectedJob = await prisma.jobs.findFirst({
    where: {
      id: job_id,
      household_id: householdId,
      ...(userFm ? { family_member_id: userFm } : {}),
    },
    select: { is_private_clinic: true, external_reporting_system: true },
  });
  if (!selectedJob) {
    redirectPrivateClinicScoped(formData, "error", fallbackPath, "job");
  }
  const programCountForJob = await prisma.therapy_service_programs.count({
    where: { household_id: householdId, job_id },
  });
  const program_id: string | null = program_id_raw || null;
  if (programCountForJob > 0) {
    if (!program_id) redirectPrivateClinicScoped(formData, "error", fallbackPath, "missing");
  }
  if (program_id) {
    const prog = await assertProgram(householdId, program_id);
    if (!prog || prog.job_id !== job_id) redirectPrivateClinicScoped(formData, "error", fallbackPath, "program");
  }
  let appointmentToComplete: {
    id: string;
    family_id: string | null;
    client_id: string;
    job_id: string;
    program_id: string | null;
    visit_type: NonNullable<typeof visit_type>;
    participantIds: string[];
  } | null = null;
  if (appointment_id) {
    const appointment = await prisma.therapy_appointments.findFirst({
      where: { id: appointment_id, household_id: householdId },
      select: {
        id: true,
        client_id: true,
        job_id: true,
        family_id: true,
        program_id: true,
        visit_type: true,
        treatment_id: true,
        status: true,
        participants: { select: { client_id: true } },
      },
    });
    if (!appointment) {
      redirectPrivateClinicScoped(formData, "error", fallbackPath, "notfound");
    }
    if (appointment.treatment_id) {
      redirectPrivateClinicScoped(formData, "error", fallbackPath, "linked");
    }
    if (appointment.status !== "scheduled") {
      redirectPrivateClinicScoped(formData, "error", fallbackPath, "notfound");
    }
    if (appointment.client_id !== client_id) {
      redirectPrivateClinicScoped(formData, "error", fallbackPath, "client");
    }
    if (!(await assertJobForCurrentUserScope(householdId, userFm, appointment.job_id))) {
      redirectPrivateClinicScoped(formData, "error", fallbackPath, "job");
    }
    appointmentToComplete = {
      id: appointment.id,
      family_id: appointment.family_id,
      client_id: appointment.client_id,
      job_id: appointment.job_id,
      program_id: appointment.program_id,
      visit_type: appointment.visit_type,
      participantIds: appointment.participants.map((p) => p.client_id),
    };
  }

  const additionalParticipantIds = parseUniqueIds(formData.getAll("additional_participant_ids"));
  for (const participantId of additionalParticipantIds) {
    if (!(await assertClientForCurrentUserScope(householdId, userFm, participantId))) {
      redirectPrivateClinicScoped(formData, "error", fallbackPath, "client");
    }
  }

  const occurred_at = parseTherapyOccurredAtFromForm(occurred_date, occurred_time);
  if (!occurred_at) redirectPrivateClinicScoped(formData, "error", fallbackPath, "date");

  const linkRaw = (formData.get("linked_transaction_id") as string)?.trim();
  let linked_transaction_id: string | null = null;
  if (linkRaw) {
    const txRow = await prisma.transactions.findFirst({
      where: { id: linkRaw, household_id: householdId },
      select: { id: true },
    });
    linked_transaction_id = txRow?.id ?? null;
  }

  const payment = await resolveTherapyTreatmentPaymentFields(
    householdId,
    formData,
    isOrganizationPaidPrivateClinicJob(selectedJob),
  );
  const reportedToExternalSystem =
    Boolean(selectedJob.external_reporting_system) && formData.get("reported_to_external_system") === "1";

  const treatmentTravel = parseTreatmentTravelFromForm(formData);
  if (treatmentTravel.enabled && !treatmentTravel.travelAmount) {
    redirectPrivateClinicScoped(formData, "error", fallbackPath, "travel_amount");
  }
  const treatmentCurrency = (formData.get("currency") as string)?.trim() || "ILS";

  const treatmentId = crypto.randomUUID();
  const inlineReceiptNumber = (formData.get("receipt_number") as string)?.trim() || "";
  const inlineReceiptIssuedAt = parseDateRequired((formData.get("receipt_issued_at") as string)?.trim() || null);
  let nextAppointmentId: string | null = null;
  try {
    await prisma.$transaction(async (tx) => {
      await tx.therapy_treatments.create({
        data: {
          id: treatmentId,
          household_id: householdId,
          client_id,
          family_id: primaryClient?.family_id ?? null,
          job_id,
          program_id,
          occurred_at,
          amount: amountStr,
          currency: treatmentCurrency,
          visit_type,
          note_1: (formData.get("note_1") as string)?.trim() || null,
          note_2: (formData.get("note_2") as string)?.trim() || null,
          note_3: (formData.get("note_3") as string)?.trim() || null,
          linked_transaction_id,
          payment_date: payment.payment_date,
          payment_method: payment.payment_method,
          payment_bank_account_id: payment.payment_bank_account_id,
          payment_digital_payment_method_id: payment.payment_digital_payment_method_id,
          reported_to_external_system: reportedToExternalSystem,
        },
      });
      if (inlineReceiptNumber && inlineReceiptIssuedAt && amountStr) {
        const receiptId = crypto.randomUUID();
        const inlineReceiptKind = await resolveReceiptKindForJob(householdId, job_id, null);
        if (!inlineReceiptKind) {
          throw new Error("RECEIPT_JOB_INVALID");
        }
        await tx.therapy_receipts.create({
          data: {
            id: receiptId,
            household_id: householdId,
            job_id,
            client_id,
            family_id: primaryClient?.family_id ?? null,
            program_id,
            receipt_number: inlineReceiptNumber,
            issued_at: inlineReceiptIssuedAt,
            total_amount: amountStr,
            net_amount: amountStr,
            receipt_kind: inlineReceiptKind,
            currency: treatmentCurrency,
            recipient_type: "client",
            payment_method: "cash",
          },
        });
        await tx.therapy_receipt_allocations.create({
          data: {
            id: crypto.randomUUID(),
            household_id: householdId,
            receipt_id: receiptId,
            treatment_id: treatmentId,
            amount: amountStr,
          },
        });
      }
      if (appointmentToComplete) {
        const updated = await tx.therapy_appointments.updateMany({
          where: {
            id: appointmentToComplete.id,
            household_id: householdId,
            treatment_id: null,
          },
          data: { treatment_id: treatmentId, status: "completed" },
        });
        if (updated.count !== 1) {
          throw new Error("APPOINTMENT_ALREADY_LINKED");
        }
      }
      const participantIds = new Set<string>([
        client_id,
        ...(appointmentToComplete?.participantIds ?? []),
        ...additionalParticipantIds,
      ]);
      if (appointmentToComplete || additionalParticipantIds.length > 0) {
        for (const participantClientId of participantIds) {
          await tx.therapy_treatment_participants.create({
            data: {
              id: crypto.randomUUID(),
              household_id: householdId,
              treatment_id: treatmentId,
              client_id: participantClientId,
            },
          });
        }
      }
      const scheduleNext = formData.get("schedule_next") === "1";
      if (scheduleNext && appointmentToComplete) {
        const nextStartRaw = (formData.get("next_start_at") as string | null)?.trim() || "";
        const nextDuration = parsePositiveInt(
          (formData.get("next_duration_minutes") as string | null) ?? null,
        );
        const nextStart = parseDatetimeLocalInTimeZone(nextStartRaw, APPOINTMENT_TIME_ZONE);
        if (!nextStart || !nextDuration) {
          throw new Error("NEXT_APPOINTMENT_INVALID");
        }
        const nextEnd = new Date(nextStart.getTime() + nextDuration * 60 * 1000);
        const scheduledNextId = crypto.randomUUID();
        nextAppointmentId = scheduledNextId;
        await tx.therapy_appointments.create({
          data: {
            id: scheduledNextId,
            household_id: householdId,
            client_id,
            family_id: primaryClient?.family_id ?? appointmentToComplete.family_id,
            job_id,
            program_id,
            visit_type,
            start_at: nextStart,
            end_at: nextEnd,
            duration_minutes: nextDuration,
            status: "scheduled",
          },
        });
      }
      await syncTherapyTravelForTreatmentInTx(tx, {
        householdId,
        treatmentId,
        jobId: job_id,
        occurredAt: occurred_at,
        currency: treatmentCurrency,
        enabled: treatmentTravel.enabled,
        travelAmount: treatmentTravel.travelAmount,
        travelKm: treatmentTravel.travelKm,
      });
    });
  } catch (error) {
    if (error instanceof Error && error.message === "APPOINTMENT_ALREADY_LINKED") {
      redirectPrivateClinicScoped(formData, "error", fallbackPath, "linked");
    }
    if (error instanceof Error && error.message === "NEXT_APPOINTMENT_INVALID") {
      redirectPrivateClinicScoped(formData, "error", fallbackPath, "next_appt");
    }
    if (error instanceof Error && error.message === "RECEIPT_JOB_INVALID") {
      redirectPrivateClinicScoped(formData, "error", fallbackPath, "job");
    }
    throw error;
  }

  await logClinicUsage("treatments", "create", { resourceType: "treatment", resourceId: treatmentId });
  if (appointment_id) {
    await logClinicUsage("upcomingVisits", "log_treatment", {
      resourceType: "appointment",
      resourceId: appointment_id,
      metadata: { treatment_id: treatmentId },
    });
    const session = await getAuthSession();
    const userId = session?.user?.id;
    if (userId && appointmentToComplete) {
      const after = await prisma.therapy_appointments.findFirst({
        where: { id: appointmentToComplete.id, household_id: householdId },
        include: APPOINTMENT_AUDIT_INCLUDE,
      });
      if (after) {
        await logTherapyAppointmentAudit({
          householdId,
          userId,
          appointmentId: appointmentToComplete.id,
          action: TherapyAppointmentAuditAction.report_complete,
          metadata: {
            after: appointmentToSnapshot(after),
            treatment_id: treatmentId,
          },
        });
      }
      if (nextAppointmentId) {
        const createdNext = await prisma.therapy_appointments.findFirst({
          where: { id: nextAppointmentId, household_id: householdId },
          include: APPOINTMENT_AUDIT_INCLUDE,
        });
        if (createdNext) {
          await logTherapyAppointmentAudit({
            householdId,
            userId,
            appointmentId: createdNext.id,
            action: TherapyAppointmentAuditAction.create,
            metadata: {
              snapshot: appointmentToSnapshot(createdNext),
              reason: "scheduled_from_treatment",
            },
          });
          await logClinicUsage("appointments", "create", {
            resourceType: "appointment",
            resourceId: createdNext.id,
          });
          const actingUser = await prisma.users.findFirst({
            where: { id: userId, household_id: householdId },
            select: { ui_language: true },
          });
          await syncAppointmentToGoogleCalendar({
            householdId,
            actingUserId: userId,
            actingUserLanguage: actingUser?.ui_language === "he" ? "he" : "en",
            appointment: {
              id: createdNext.id,
              start_at: createdNext.start_at,
              end_at: createdNext.end_at,
              duration_minutes: createdNext.duration_minutes,
              google_calendar_event_id: createdNext.google_calendar_event_id,
              status: createdNext.status,
              client: {
                first_name: createdNext.client.first_name,
                last_name: createdNext.client.last_name,
              },
              job: { job_title: createdNext.job.job_title },
            },
          });
        }
      }
    }
  }
  revalidatePath(`${BASE}/treatments`);
  revalidatePath(`${BASE}/travel`);
  if (appointmentToComplete) {
    revalidatePath(`${BASE}/appointments`);
    revalidatePath(`${BASE}/upcoming-visits`);
    revalidatePath("/dashboard/calendar");
  }
  redirectPrivateClinicScoped(formData, "success", `${BASE}/treatments?created=1`);
}

export async function updateTherapyTreatment(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const userFm = await getCurrentUserFamilyMemberId(householdId);
  const fallbackPath = `${BASE}/treatments`;
  const id = (formData.get("id") as string)?.trim() || "";
  const row = await prisma.therapy_treatments.findFirst({
    where: { id, household_id: householdId },
  });
  if (!row) redirectPrivateClinicScoped(formData, "error", fallbackPath, "notfound");
  if (!(await assertJobForCurrentUserScope(householdId, userFm, row.job_id))) {
    redirectPrivateClinicScoped(formData, "error", fallbackPath, "notfound");
  }

  const job_id = (formData.get("job_id") as string)?.trim() || "";
  const program_id_raw = (formData.get("program_id") as string)?.trim() || "";
  const occurred_date = (formData.get("occurred_date") as string)?.trim() || "";
  const occurred_time = (formData.get("occurred_time") as string)?.trim() || "";
  const amountRaw = (formData.get("amount") as string)?.trim() ?? "";
  const amountStr = parseMoney(formData.get("amount") as string);
  const visit_type = parseVisitType((formData.get("visit_type") as string)?.trim() || null);

  if (amountRaw !== "" && amountStr == null) {
    redirectPrivateClinicScoped(formData, "error", fallbackPath, "amount");
  }
  if (!job_id || !occurred_date || !visit_type) {
    redirectPrivateClinicScoped(formData, "error", fallbackPath, "missing");
  }
  if (!(await assertJobForCurrentUserScope(householdId, userFm, job_id))) {
    redirectPrivateClinicScoped(formData, "error", fallbackPath, "job");
  }
  const primaryClient = await prisma.therapy_clients.findFirst({
    where: { id: row.client_id, household_id: householdId },
    select: { family_id: true, billing_basis: true, billing_timing: true },
  });
  const selectedJob = await prisma.jobs.findFirst({
    where: {
      id: job_id,
      household_id: householdId,
      ...(userFm ? { family_member_id: userFm } : {}),
    },
    select: { is_private_clinic: true, external_reporting_system: true },
  });
  if (!selectedJob) {
    redirectPrivateClinicScoped(formData, "error", fallbackPath, "job");
  }
  const programCountForJob = await prisma.therapy_service_programs.count({
    where: { household_id: householdId, job_id },
  });
  const program_id: string | null = program_id_raw || null;
  if (programCountForJob > 0) {
    if (!program_id) redirectPrivateClinicScoped(formData, "error", fallbackPath, "missing");
  }
  if (program_id) {
    const prog = await assertProgram(householdId, program_id);
    if (!prog || prog.job_id !== job_id) redirectPrivateClinicScoped(formData, "error", fallbackPath, "program");
  }

  const occurred_at = parseTherapyOccurredAtFromForm(occurred_date, occurred_time);
  if (!occurred_at) redirectPrivateClinicScoped(formData, "error", fallbackPath, "date");

  const linkRaw = (formData.get("linked_transaction_id") as string)?.trim();
  let linked_transaction_id: string | null = null;
  if (linkRaw) {
    const txRow = await prisma.transactions.findFirst({
      where: { id: linkRaw, household_id: householdId },
      select: { id: true },
    });
    linked_transaction_id = txRow?.id ?? null;
  }

  const payment = await resolveTherapyTreatmentPaymentFields(
    householdId,
    formData,
    isOrganizationPaidPrivateClinicJob(selectedJob),
  );
  const reportedToExternalSystem =
    Boolean(selectedJob.external_reporting_system) && formData.get("reported_to_external_system") === "1";

  const treatmentTravel = parseTreatmentTravelFromForm(formData);
  if (treatmentTravel.enabled && !treatmentTravel.travelAmount) {
    redirectPrivateClinicScoped(formData, "error", fallbackPath, "travel_amount");
  }
  const treatmentCurrency = (formData.get("currency") as string)?.trim() || "ILS";

  await prisma.$transaction(async (tx) => {
    await tx.therapy_treatments.update({
      where: { id },
      data: {
        job_id,
        family_id: primaryClient?.family_id ?? null,
        program_id,
        occurred_at,
        amount: amountStr,
        currency: treatmentCurrency,
        visit_type,
        note_1: (formData.get("note_1") as string)?.trim() || null,
        note_2: (formData.get("note_2") as string)?.trim() || null,
        note_3: (formData.get("note_3") as string)?.trim() || null,
        linked_transaction_id,
        payment_date: payment.payment_date,
        payment_method: payment.payment_method,
        payment_bank_account_id: payment.payment_bank_account_id,
        payment_digital_payment_method_id: payment.payment_digital_payment_method_id,
        reported_to_external_system: reportedToExternalSystem,
      },
    });
    await syncTherapyTravelForTreatmentInTx(tx, {
      householdId,
      treatmentId: id,
      jobId: job_id,
      occurredAt: occurred_at,
      currency: treatmentCurrency,
      enabled: treatmentTravel.enabled,
      travelAmount: treatmentTravel.travelAmount,
      travelKm: treatmentTravel.travelKm,
    });
  });

  await logClinicUsage("treatments", "update", { resourceType: "treatment", resourceId: id });
  revalidatePath(`${BASE}/treatments`);
  revalidatePath(`${BASE}/travel`);
  redirectPrivateClinicScoped(formData, "success", `${BASE}/treatments?updated=1`);
}

export async function setTherapyTreatmentExternalReportingStatus(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const userFm = await getCurrentUserFamilyMemberId(householdId);
  const fallbackPath = `${BASE}/treatments`;
  const treatmentId = (formData.get("treatment_id") as string)?.trim() || "";
  if (!treatmentId) redirectPrivateClinicScoped(formData, "error", fallbackPath, "id");

  const row = await prisma.therapy_treatments.findFirst({
    where: { id: treatmentId, household_id: householdId },
    select: { id: true, job_id: true },
  });
  if (!row) redirectPrivateClinicScoped(formData, "error", fallbackPath, "notfound");
  if (!(await assertJobForCurrentUserScope(householdId, userFm, row.job_id))) {
    redirectPrivateClinicScoped(formData, "error", fallbackPath, "notfound");
  }

  const job = await prisma.jobs.findFirst({
    where: { id: row.job_id, household_id: householdId },
    select: { external_reporting_system: true },
  });
  if (!job?.external_reporting_system) {
    redirectPrivateClinicScoped(formData, "error", fallbackPath, "job");
  }

  await prisma.therapy_treatments.update({
    where: { id: row.id },
    data: {
      reported_to_external_system: formData.get("reported_to_external_system") === "1",
    },
  });

  revalidatePath(`${BASE}/treatments`);
  redirectPrivateClinicScoped(formData, "success", `${BASE}/treatments?updated=1`);
}

export async function deleteTherapyTreatment(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const userFm = await getCurrentUserFamilyMemberId(householdId);
  const fallbackPath = `${BASE}/treatments`;
  const ids = Array.from(
    new Set(
      [
        (formData.get("id") as string | null)?.trim() || "",
        ...formData.getAll("treatment_ids").map((value) => (typeof value === "string" ? value.trim() : "")),
      ].filter(Boolean),
    ),
  );
  if (ids.length === 0) redirectPrivateClinicScoped(formData, "error", fallbackPath, "id");

  const rows = await prisma.therapy_treatments.findMany({
    where: { id: { in: ids }, household_id: householdId },
    select: {
      id: true,
      job_id: true,
      receipt_allocations: { select: { receipt_id: true }, take: 1 },
    },
  });
  if (rows.length !== ids.length) redirectPrivateClinicScoped(formData, "error", fallbackPath, "notfound");
  for (const row of rows) {
    if (!(await assertJobForCurrentUserScope(householdId, userFm, row.job_id))) {
      redirectPrivateClinicScoped(formData, "error", fallbackPath, "notfound");
    }
  }
  if (rows.some((row) => row.receipt_allocations.length > 0)) {
    redirectPrivateClinicScoped(formData, "error", fallbackPath, "receipt-linked");
  }

  await prisma.therapy_treatments.deleteMany({ where: { id: { in: ids }, household_id: householdId } });
  await logClinicUsage("treatments", "delete", {
    resourceType: "treatment",
    resourceId: ids.length === 1 ? ids[0] : undefined,
    metadata: { treatmentIds: ids, count: ids.length },
  });
  revalidatePath(`${BASE}/treatments`);
  redirectPrivateClinicScoped(formData, "success", `${BASE}/treatments?deleted=1`);
}

// --- Receipts ---

export async function createTherapyReceipt(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const userFm = await getCurrentUserFamilyMemberId(householdId);
  const fallbackPath = `${BASE}/receipts`;
  const job_id = (formData.get("job_id") as string)?.trim() || "";
  const receipt_number = (formData.get("receipt_number") as string)?.trim() || "";
  const issued_at = parseDateRequired((formData.get("issued_at") as string) || null);
  const totalStr = parseMoney(formData.get("total_amount") as string);
  const netStr = parseMoney(formData.get("net_amount") as string) ?? totalStr;
  const receipt_kind = await resolveReceiptKindForJob(
    householdId,
    job_id,
    (formData.get("receipt_kind") as string | null) ?? null,
  );
  const recipient_type = parseRecipientType((formData.get("recipient_type") as string)?.trim() || null);
  const payment_method = parseReceiptPaymentMethod((formData.get("payment_method") as string)?.trim() || null);
  const covered_period_start = parseDate((formData.get("covered_period_start") as string)?.trim() || null);
  const covered_period_end = parseDate((formData.get("covered_period_end") as string)?.trim() || null);
  const payment_date = parseDate((formData.get("payment_date") as string)?.trim() || null);
  const autoLinkSuggestedOnCreate = (formData.get("auto_link_suggested_on_create") as string)?.trim() === "1";
  const program_id_raw = (formData.get("program_id") as string)?.trim() || "";
  const client_id_raw = (formData.get("client_id") as string)?.trim() || "";

  const morningIntegration = job_id ? await getJobMorningIntegration(householdId, job_id) : null;
  const morningEnabled = Boolean(
    morningIntegration?.enabled &&
      morningIntegration.api_key_id_encrypted &&
      morningIntegration.api_secret_encrypted,
  );
  const numberingMode = morningIntegration?.receipt_numbering_mode ?? "ask_each_time";
  const formChoice = parseReceiptNumberingChoice(formData.get("receipt_numbering_choice") as string);
  const issueViaMorning = resolveIssueViaMorningOnCreate({
    morningIntegrationEnabled: morningEnabled,
    numberingMode,
    formChoice,
  });
  const id = crypto.randomUUID();
  const resolvedReceiptNumber = issueViaMorning ? makePendingReceiptNumber(id) : receipt_number;

  if (
    !job_id ||
    (!issueViaMorning && !receipt_number) ||
    !issued_at ||
    !totalStr ||
    !netStr ||
    !receipt_kind ||
    !recipient_type ||
    !payment_method
  ) {
    redirectPrivateClinicScoped(formData, "error", fallbackPath, "missing");
  }
  if (issueViaMorning && recipient_type !== "client") {
    redirectPrivateClinicScoped(formData, "error", fallbackPath, "morning_client_only");
  }
  if (!issueViaMorning) {
    const duplicate = await assertReceiptNumberAvailable(householdId, resolvedReceiptNumber, issued_at);
    if (!duplicate.ok) {
      redirectPrivateClinicScoped(formData, "error", fallbackPath, "duplicate_receipt_number");
    }
  }
  if (!(await assertJobForCurrentUserScope(householdId, userFm, job_id))) {
    redirectPrivateClinicScoped(formData, "error", fallbackPath, "job");
  }

  const program_id: string | null = program_id_raw || null;
  if (program_id) {
    const prog = await assertProgram(householdId, program_id);
    if (!prog || prog.job_id !== job_id) {
      redirectPrivateClinicScoped(formData, "error", fallbackPath, "program");
    }
  }

  let resolved_client_id: string | null = null;
  let resolved_family_id: string | null = null;
  if (recipient_type === "client") {
    if (!client_id_raw) redirectPrivateClinicScoped(formData, "error", fallbackPath, "missing");
    const ok = await assertReceiptClientPicker(householdId, userFm, client_id_raw, null);
    if (!ok) redirectPrivateClinicScoped(formData, "error", fallbackPath, "client");
    resolved_client_id = ok;
    const c = await prisma.therapy_clients.findFirst({
      where: { id: ok, household_id: householdId },
      select: { family_id: true },
    });
    resolved_family_id = c?.family_id ?? null;
  }

  const linkRaw = (formData.get("linked_transaction_id") as string)?.trim();
  let linked_transaction_id: string | null = null;
  if (linkRaw) {
    const txRow = await prisma.transactions.findFirst({
      where: { id: linkRaw, household_id: householdId },
      select: { id: true },
    });
    linked_transaction_id = txRow?.id ?? null;
  }

  await prisma.therapy_receipts.create({
    data: {
      id,
      household_id: householdId,
      job_id,
      client_id: resolved_client_id,
      family_id: resolved_family_id,
      program_id,
      receipt_number: resolvedReceiptNumber,
      issued_at,
      total_amount: totalStr,
      net_amount: netStr,
      receipt_kind,
      currency: (formData.get("currency") as string)?.trim() || "ILS",
      recipient_type,
      payment_method,
      covered_period_start,
      covered_period_end,
      payment_date,
      notes: (formData.get("notes") as string)?.trim() || null,
      linked_transaction_id,
      receipt_number_source: issueViaMorning ? "pending_morning" : "manual",
      morning_issue_status: issueViaMorning ? "pending" : null,
    },
  });

  await syncReceiptPaymentDateToAllocatedTreatments(householdId, id, payment_date);

  let autoLinkApplied = false;
  let autoLinkAttempted = false;
  if (autoLinkSuggestedOnCreate && covered_period_start && covered_period_end) {
    autoLinkAttempted = true;
    const preview = await loadReceiptPeriodPreview({
      householdId,
      jobId: job_id,
      coveredPeriodStart: covered_period_start,
      coveredPeriodEnd: covered_period_end,
    });
    const suggestedTotal = preview.totals.combined;
    const grossTotal = Number(totalStr.toString());
    const totalsMatch = Math.abs(suggestedTotal - grossTotal) < 0.005;

    if (
      totalsMatch &&
      (preview.treatmentRows.length > 0 || preview.consultationRows.length > 0 || preview.travelRows.length > 0)
    ) {
      await prisma.$transaction(async (tx) => {
        for (const row of preview.treatmentRows) {
          await tx.therapy_receipt_allocations.upsert({
            where: { receipt_id_treatment_id: { receipt_id: id, treatment_id: row.id } },
            create: {
              id: crypto.randomUUID(),
              household_id: householdId,
              receipt_id: id,
              treatment_id: row.id,
              amount: row.amount!,
            },
            update: { amount: row.amount! },
          });
        }
        for (const row of preview.consultationRows) {
          await tx.therapy_receipt_consultation_allocations.upsert({
            where: {
              receipt_id_consultation_id: {
                receipt_id: id,
                consultation_id: row.id,
              },
            },
            create: {
              id: crypto.randomUUID(),
              household_id: householdId,
              receipt_id: id,
              consultation_id: row.id,
              amount: row.amount,
            },
            update: { amount: row.amount },
          });
        }
        for (const row of preview.travelRows) {
          await tx.therapy_receipt_travel_allocations.upsert({
            where: {
              receipt_id_travel_entry_id: {
                receipt_id: id,
                travel_entry_id: row.id,
              },
            },
            create: {
              id: crypto.randomUUID(),
              household_id: householdId,
              receipt_id: id,
              travel_entry_id: row.id,
              amount: row.amount,
            },
            update: { amount: row.amount },
          });
        }
      });
      autoLinkApplied = true;
      if (payment_date) {
        await syncReceiptPaymentDateToAllocatedTreatments(householdId, id, payment_date);
      }
      revalidatePath(`${BASE}/treatments`);
      revalidatePath(`${BASE}/consultations`);
      revalidatePath(`${BASE}/travel`);
    }
  }

  if (payment_date) {
    revalidatePath(`${BASE}/treatments`);
  }
  if (issueViaMorning) {
    const issue = await issueTherapyReceiptViaMorning(householdId, id);
    if (!issue.ok) {
      await logClinicUsage("receipts", "create", { resourceType: "receipt", resourceId: id });
      revalidatePath(`${BASE}/receipts`);
      const errParams = new URLSearchParams();
      errParams.set("modal", "edit");
      errParams.set("edit_id", id);
      errParams.set("created", "1");
      errParams.set("morningError", issue.error);
      redirectPrivateClinicScoped(formData, "success", `${BASE}/receipts?${errParams.toString()}`);
    }
  }
  await logClinicUsage("receipts", "create", { resourceType: "receipt", resourceId: id });
  revalidatePath(`${BASE}/receipts`);
  const successParams = new URLSearchParams();
  successParams.set("modal", "edit");
  successParams.set("edit_id", id);
  successParams.set("created", "1");
  if (autoLinkAttempted) {
    successParams.set("autoLink", "1");
    successParams.set("autoLinkApplied", autoLinkApplied ? "1" : "0");
  }
  redirectPrivateClinicScoped(formData, "success", `${BASE}/receipts?${successParams.toString()}`);
}

export async function updateTherapyReceipt(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const userFm = await getCurrentUserFamilyMemberId(householdId);
  const fallbackPath = `${BASE}/receipts`;
  const id = (formData.get("id") as string)?.trim() || "";
  const row = await prisma.therapy_receipts.findFirst({
    where: { id, household_id: householdId },
  });
  if (!row) redirectPrivateClinicScoped(formData, "error", fallbackPath, "notfound");
  if (!(await assertJobForCurrentUserScope(householdId, userFm, row.job_id))) {
    redirectPrivateClinicScoped(formData, "error", fallbackPath, "notfound");
  }

  const job_id = (formData.get("job_id") as string)?.trim() || "";
  const issued_at = parseDateRequired((formData.get("issued_at") as string) || null);
  const totalStr = parseMoney(formData.get("total_amount") as string);
  const netStr = parseMoney(formData.get("net_amount") as string) ?? totalStr;
  const receipt_kind =
    (await resolveReceiptKindForJob(householdId, job_id, (formData.get("receipt_kind") as string | null) ?? row.receipt_kind)) ??
    row.receipt_kind;
  if (!job_id || !issued_at || !totalStr || !netStr || !receipt_kind) redirectPrivateClinicScoped(formData, "error", fallbackPath, "missing");
  if (!(await assertJobForCurrentUserScope(householdId, userFm, job_id))) {
    redirectPrivateClinicScoped(formData, "error", fallbackPath, "job");
  }

  const linkRaw = (formData.get("linked_transaction_id") as string)?.trim();
  let linked_transaction_id: string | null = null;
  if (linkRaw) {
    const txRow = await prisma.transactions.findFirst({
      where: { id: linkRaw, household_id: householdId },
      select: { id: true },
    });
    linked_transaction_id = txRow?.id ?? null;
  }

  const recipient_type = parseRecipientType((formData.get("recipient_type") as string)?.trim() || null);
  const payment_method = parseReceiptPaymentMethod((formData.get("payment_method") as string)?.trim() || null);
  const covered_period_start = parseDate((formData.get("covered_period_start") as string)?.trim() || null);
  const covered_period_end = parseDate((formData.get("covered_period_end") as string)?.trim() || null);
  const payment_date = parseDate((formData.get("payment_date") as string)?.trim() || null);
  const program_id_raw = (formData.get("program_id") as string)?.trim() || "";
  const client_id_raw = (formData.get("client_id") as string)?.trim() || "";
  if (!recipient_type || !payment_method) redirectPrivateClinicScoped(formData, "error", fallbackPath, "badenum");

  const program_id: string | null = program_id_raw || null;
  if (program_id) {
    const prog = await assertProgram(householdId, program_id);
    if (!prog || prog.job_id !== job_id) {
      redirectPrivateClinicScoped(formData, "error", fallbackPath, "program");
    }
  }

  let resolved_client_id: string | null = null;
  let resolved_family_id: string | null = null;
  if (recipient_type === "client") {
    if (!client_id_raw) redirectPrivateClinicScoped(formData, "error", fallbackPath, "missing");
    const ok = await assertReceiptClientPicker(householdId, userFm, client_id_raw, row.client_id);
    if (!ok) redirectPrivateClinicScoped(formData, "error", fallbackPath, "client");
    resolved_client_id = ok;
    const c = await prisma.therapy_clients.findFirst({
      where: { id: ok, household_id: householdId },
      select: { family_id: true },
    });
    resolved_family_id = c?.family_id ?? null;
  }

  const morningLocked = Boolean(row.morning_document_id);
  const receiptNumberRaw = (formData.get("receipt_number") as string)?.trim() || "";
  const resolvedReceiptNumber = morningLocked
    ? row.receipt_number
    : receiptNumberRaw || row.receipt_number;

  if (!morningLocked) {
    const duplicate = await assertReceiptNumberAvailable(
      householdId,
      resolvedReceiptNumber,
      issued_at,
      id,
    );
    if (!duplicate.ok) {
      redirectPrivateClinicScoped(formData, "error", fallbackPath, "duplicate_receipt_number");
    }
  }

  const switchedToManualNumber =
    !morningLocked &&
    receiptNumberRaw &&
    !isPendingReceiptNumber(receiptNumberRaw) &&
    (row.morning_issue_status === "failed" ||
      isPendingReceiptNumber(row.receipt_number) ||
      row.receipt_number_source === "pending_morning");

  await prisma.therapy_receipts.update({
    where: { id },
    data: {
      job_id,
      client_id: resolved_client_id,
      family_id: resolved_family_id,
      program_id,
      receipt_number: resolvedReceiptNumber,
      ...(switchedToManualNumber
        ? {
            receipt_number_source: "manual" as const,
            morning_issue_status: null,
            morning_issue_error: null,
          }
        : {}),
      issued_at,
      total_amount: totalStr,
      net_amount: netStr,
      receipt_kind,
      currency: (formData.get("currency") as string)?.trim() || "ILS",
      recipient_type,
      payment_method,
      covered_period_start,
      covered_period_end,
      payment_date,
      notes: (formData.get("notes") as string)?.trim() || null,
      linked_transaction_id,
    },
  });

  await syncReceiptPaymentDateToAllocatedTreatments(householdId, id, payment_date);

  revalidatePath(`${BASE}/receipts`);
  revalidatePath(`${BASE}/receipts/${id}`);
  revalidatePath(`${BASE}/treatments`);
  redirectPrivateClinicScoped(formData, "success", `${BASE}/receipts/${id}?updated=1`);
}

export async function retryMorningReceiptIssue(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const userFm = await getCurrentUserFamilyMemberId(householdId);
  const fallbackPath = `${BASE}/receipts`;
  const id = (formData.get("id") as string)?.trim() || "";
  const row = await prisma.therapy_receipts.findFirst({
    where: { id, household_id: householdId },
  });
  if (!row) redirectPrivateClinicScoped(formData, "error", fallbackPath, "notfound");
  if (!(await assertJobForCurrentUserScope(householdId, userFm, row.job_id))) {
    redirectPrivateClinicScoped(formData, "error", fallbackPath, "notfound");
  }
  if (row.morning_document_id) {
    redirectPrivateClinicScoped(formData, "success", `${fallbackPath}?modal=edit&edit_id=${id}`);
  }

  const issue = await issueTherapyReceiptViaMorning(householdId, id);
  revalidatePath(`${BASE}/receipts`);
  revalidatePath(`${BASE}/treatments`);
  if (!issue.ok) {
    const params = new URLSearchParams();
    params.set("modal", "edit");
    params.set("edit_id", id);
    params.set("morningError", issue.error);
    redirectPrivateClinicScoped(formData, "success", `${fallbackPath}?${params.toString()}`);
  }
  redirectPrivateClinicScoped(
    formData,
    "success",
    `${fallbackPath}?modal=edit&edit_id=${id}&morningIssued=1`,
  );
}

export async function deleteTherapyReceipt(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const userFm = await getCurrentUserFamilyMemberId(householdId);
  const id = (formData.get("id") as string)?.trim() || "";
  if (!id) return;

  const row = await prisma.therapy_receipts.findFirst({
    where: { id, household_id: householdId },
    select: { id: true, job_id: true },
  });
  if (!row) return;
  if (!(await assertJobForCurrentUserScope(householdId, userFm, row.job_id))) return;

  await prisma.therapy_receipts.deleteMany({
    where: { id, household_id: householdId },
  });

  revalidatePath(`${BASE}/receipts`);
  revalidatePath(`${BASE}/treatments`);
  revalidatePath(`${BASE}/consultations`);
  revalidatePath(`${BASE}/travel`);
  redirect(`${BASE}/receipts?deleted=1`);
}

export async function upsertReceiptAllocation(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const userFm = await getCurrentUserFamilyMemberId(householdId);
  const receipt_id = (formData.get("receipt_id") as string)?.trim() || "";
  const treatment_id = (formData.get("treatment_id") as string)?.trim() || "";
  const amountStr = parseMoney(formData.get("amount") as string);
  if (!receipt_id || !treatment_id || !amountStr) return;

  const receipt = await prisma.therapy_receipts.findFirst({
    where: { id: receipt_id, household_id: householdId },
  });
  const treatment = await prisma.therapy_treatments.findFirst({
    where: { id: treatment_id, household_id: householdId },
  });
  if (!receipt || !treatment || receipt.job_id !== treatment.job_id) return;
  if (!(await assertJobForCurrentUserScope(householdId, userFm, receipt.job_id))) return;

  await prisma.therapy_receipt_allocations.upsert({
    where: {
      receipt_id_treatment_id: { receipt_id, treatment_id },
    },
    create: {
      id: crypto.randomUUID(),
      household_id: householdId,
      receipt_id,
      treatment_id,
      amount: amountStr,
    },
    update: { amount: amountStr },
  });

  revalidatePath(`${BASE}/receipts`);
  revalidatePath(`${BASE}/receipts/${receipt_id}`);
  revalidatePath(`${BASE}/treatments`);
  redirect(`${BASE}/receipts/${receipt_id}`);
}

export async function deleteReceiptAllocation(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const receiptId = (formData.get("receipt_id") as string)?.trim() || "";
  const treatmentId = (formData.get("treatment_id") as string)?.trim() || "";
  const redirectTo = (formData.get("redirect_to") as string)?.trim() || "";
  if (!receiptId || !treatmentId) return;
  await prisma.therapy_receipt_allocations.deleteMany({
    where: {
      receipt_id: receiptId,
      treatment_id: treatmentId,
      household_id: householdId,
    },
  });
  revalidatePath(`${BASE}/receipts`);
  revalidatePath(`${BASE}/receipts/${receiptId}`);
  revalidatePath(`${BASE}/treatments`);
  if (redirectTo && redirectTo.startsWith(`${BASE}/`)) {
    redirect(redirectTo);
  }
  redirect(`${BASE}/receipts/${receiptId}`);
}

export async function createTherapyReceiptForSelectedTreatments(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const userFm = await getCurrentUserFamilyMemberId(householdId);
  const fallbackPath = `${BASE}/treatments`;
  const treatmentIds = (formData.getAll("treatment_ids") as string[]).map((id) => id.trim()).filter(Boolean);
  const receiptNumber = (formData.get("receipt_number") as string)?.trim() || "";
  const issuedAt = parseDateRequired((formData.get("issued_at") as string)?.trim() || null);
  const paymentDate = parseDateRequired((formData.get("payment_date") as string)?.trim() || null);
  const receiptPaymentMethod = parseReceiptPaymentMethod((formData.get("payment_method") as string)?.trim() || null);
  const totalStr = parseMoney(formData.get("total_amount") as string);
  const netStr = totalStr;
  if (!treatmentIds.length || !receiptNumber || !issuedAt || !paymentDate || !receiptPaymentMethod || !totalStr || !netStr) {
    redirectPrivateClinicScoped(formData, "error", fallbackPath, "missing");
  }
  let treatmentPaymentMethod: TherapyTreatmentPaymentMethod | null = null;
  let paymentBankAccountId: string | null = null;
  let paymentDigitalPaymentMethodId: string | null = null;

  if (receiptPaymentMethod === "bank_transfer") {
    treatmentPaymentMethod = "bank_transfer";
    const bankRaw = (formData.get("payment_bank_account_id") as string)?.trim() || "";
    if (!bankRaw) redirectPrivateClinicScoped(formData, "error", fallbackPath, "missing");
    const ba = await prisma.bank_accounts.findFirst({
      where: { id: bankRaw, household_id: householdId, is_active: true },
      select: { id: true },
    });
    if (!ba) redirectPrivateClinicScoped(formData, "error", fallbackPath, "payment_bank_account");
    paymentBankAccountId = ba.id;
  } else if (receiptPaymentMethod === "digital_card") {
    treatmentPaymentMethod = "digital_payment";
    const digRaw = (formData.get("payment_digital_payment_method_id") as string)?.trim() || "";
    if (!digRaw) redirectPrivateClinicScoped(formData, "error", fallbackPath, "missing");
    const d = await prisma.digital_payment_methods.findFirst({
      where: { id: digRaw, household_id: householdId, is_active: true },
      select: { id: true },
    });
    if (!d) redirectPrivateClinicScoped(formData, "error", fallbackPath, "payment_digital_method");
    paymentDigitalPaymentMethodId = d.id;
  } else if (receiptPaymentMethod === "cash") {
    treatmentPaymentMethod = "cash";
  }
  const treatments = await prisma.therapy_treatments.findMany({
    where: { household_id: householdId, id: { in: treatmentIds } },
    select: { id: true, job_id: true, amount: true, currency: true, client_id: true, family_id: true, program_id: true },
  });
  if (treatments.length !== treatmentIds.length) {
    redirectPrivateClinicScoped(formData, "error", fallbackPath, "notfound");
  }
  if (treatments.some((t) => t.amount == null)) {
    redirectPrivateClinicScoped(formData, "error", fallbackPath, "amount");
  }
  const jobId = treatments[0]!.job_id;
  const receiptKind = await resolveReceiptKindForJob(householdId, jobId, null);
  if (treatments.some((t) => t.job_id !== jobId)) {
    redirectPrivateClinicScoped(formData, "error", fallbackPath, "job");
  }
  if (!(await assertJobForCurrentUserScope(householdId, userFm, jobId)) || !receiptKind) {
    redirectPrivateClinicScoped(formData, "error", fallbackPath, "job");
  }
  const duplicate = await assertReceiptNumberAvailable(householdId, receiptNumber, issuedAt);
  if (!duplicate.ok) {
    redirectPrivateClinicScoped(formData, "error", fallbackPath, "duplicate_receipt_number");
  }
  const receiptId = crypto.randomUUID();
  await prisma.$transaction(async (tx) => {
    await tx.therapy_receipts.create({
      data: {
        id: receiptId,
        household_id: householdId,
        job_id: jobId,
        client_id: treatments[0]!.client_id,
        family_id: treatments[0]!.family_id,
        program_id: treatments[0]!.program_id,
        receipt_number: receiptNumber,
        receipt_number_source: "manual",
        issued_at: issuedAt,
        total_amount: totalStr,
        net_amount: netStr,
        receipt_kind: receiptKind,
        currency: treatments[0]!.currency,
        recipient_type: "client",
        payment_method: receiptPaymentMethod,
        payment_date: paymentDate,
      },
    });
    for (const treatment of treatments) {
      const allocationAmount = treatment.amount!;
      await tx.therapy_receipt_allocations.upsert({
        where: { receipt_id_treatment_id: { receipt_id: receiptId, treatment_id: treatment.id } },
        create: {
          id: crypto.randomUUID(),
          household_id: householdId,
          receipt_id: receiptId,
          treatment_id: treatment.id,
          amount: allocationAmount,
        },
        update: { amount: allocationAmount },
      });
    }
    await tx.therapy_treatments.updateMany({
      where: {
        household_id: householdId,
        id: { in: treatmentIds },
        receipt_allocations: { some: { receipt_id: receiptId, household_id: householdId } },
      },
      data: {
        payment_date: paymentDate,
        payment_method: treatmentPaymentMethod,
        payment_bank_account_id: paymentBankAccountId,
        payment_digital_payment_method_id: paymentDigitalPaymentMethodId,
      },
    });
  });
  revalidatePath(`${BASE}/treatments`);
  revalidatePath(`${BASE}/receipts`);
  redirectPrivateClinicScoped(formData, "success", `${BASE}/receipts/${receiptId}`);
}

export async function linkTreatmentsToReceipt(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const userFm = await getCurrentUserFamilyMemberId(householdId);
  const receiptId = (formData.get("receipt_id") as string)?.trim() || "";
  const treatmentIds = (formData.getAll("treatment_ids") as string[]).map((id) => id.trim()).filter(Boolean);
  if (!receiptId || treatmentIds.length === 0) return;
  const receipt = await prisma.therapy_receipts.findFirst({
    where: { id: receiptId, household_id: householdId },
    select: {
      id: true,
      job_id: true,
      recipient_type: true,
      covered_period_start: true,
      covered_period_end: true,
      payment_date: true,
    },
  });
  if (!receipt) return;
  if (!(await assertJobForCurrentUserScope(householdId, userFm, receipt.job_id))) return;

  const orgRangeWhere =
    receipt.recipient_type === "organization" && receipt.covered_period_start && receipt.covered_period_end
      ? {
          occurred_at: {
            gte: receipt.covered_period_start,
            lte: endOfUtcDayForReceipt(receipt.covered_period_end),
          },
        }
      : {};

  const treatments = await prisma.therapy_treatments.findMany({
    where: {
      household_id: householdId,
      id: { in: treatmentIds },
      job_id: receipt.job_id,
      receipt_allocations: { none: {} },
      ...orgRangeWhere,
    },
    select: { id: true, amount: true },
  });
  if (treatments.some((t) => t.amount == null)) {
    redirect(`${BASE}/receipts/${receiptId}?error=treatmentamount`);
  }
  await prisma.$transaction(
    treatments.map((treatment) => {
      const allocationAmount = treatment.amount!;
      return prisma.therapy_receipt_allocations.upsert({
        where: { receipt_id_treatment_id: { receipt_id: receiptId, treatment_id: treatment.id } },
        create: {
          id: crypto.randomUUID(),
          household_id: householdId,
          receipt_id: receiptId,
          treatment_id: treatment.id,
          amount: allocationAmount,
        },
        update: { amount: allocationAmount },
      });
    }),
  );
  if (receipt.payment_date) {
    await syncReceiptPaymentDateToAllocatedTreatments(
      householdId,
      receiptId,
      receipt.payment_date,
      treatments.map((t) => t.id),
    );
  }
  revalidatePath(`${BASE}/receipts`);
  revalidatePath(`${BASE}/receipts/${receiptId}`);
  revalidatePath(`${BASE}/treatments`);
  redirect(`${BASE}/receipts/${receiptId}`);
}

export async function linkConsultationsToReceipt(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const userFm = await getCurrentUserFamilyMemberId(householdId);
  const receiptId = (formData.get("receipt_id") as string)?.trim() || "";
  const consultationIds = (formData.getAll("consultation_ids") as string[]).map((id) => id.trim()).filter(Boolean);
  if (!receiptId || consultationIds.length === 0) return;

  const receipt = await prisma.therapy_receipts.findFirst({
    where: { id: receiptId, household_id: householdId },
    select: {
      id: true,
      job_id: true,
      recipient_type: true,
      covered_period_start: true,
      covered_period_end: true,
    },
  });
  if (!receipt) return;
  if (!(await assertJobForCurrentUserScope(householdId, userFm, receipt.job_id))) return;

  const orgRangeWhere =
    receipt.recipient_type === "organization" && receipt.covered_period_start && receipt.covered_period_end
      ? {
          occurred_at: {
            gte: receipt.covered_period_start,
            lte: endOfUtcDayForReceipt(receipt.covered_period_end),
          },
        }
      : {};

  const consultations = await prisma.therapy_consultations.findMany({
    where: {
      household_id: householdId,
      id: { in: consultationIds },
      job_id: receipt.job_id,
      status: "completed",
      receipt_allocations: { none: {} },
      ...orgRangeWhere,
    },
    select: { id: true, amount: true, income_amount: true },
  });
  if (consultations.some((entry) => entry.amount == null && entry.income_amount == null)) {
    redirect(`${BASE}/receipts/${receiptId}?error=consultationamount`);
  }

  await prisma.$transaction(
    consultations.map((entry) => {
      const allocationAmount = entry.amount ?? entry.income_amount!;
      return prisma.therapy_receipt_consultation_allocations.upsert({
        where: {
          receipt_id_consultation_id: {
            receipt_id: receiptId,
            consultation_id: entry.id,
          },
        },
        create: {
          id: crypto.randomUUID(),
          household_id: householdId,
          receipt_id: receiptId,
          consultation_id: entry.id,
          amount: allocationAmount,
        },
        update: { amount: allocationAmount },
      });
    }),
  );
  revalidatePath(`${BASE}/receipts`);
  revalidatePath(`${BASE}/receipts/${receiptId}`);
  revalidatePath(`${BASE}/consultations`);
  redirect(`${BASE}/receipts/${receiptId}`);
}

export async function deleteConsultationReceiptAllocation(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const receiptId = (formData.get("receipt_id") as string)?.trim() || "";
  const consultationId = (formData.get("consultation_id") as string)?.trim() || "";
  if (!receiptId || !consultationId) return;
  await prisma.therapy_receipt_consultation_allocations.deleteMany({
    where: {
      household_id: householdId,
      receipt_id: receiptId,
      consultation_id: consultationId,
    },
  });
  revalidatePath(`${BASE}/receipts`);
  revalidatePath(`${BASE}/receipts/${receiptId}`);
  revalidatePath(`${BASE}/consultations`);
  redirect(`${BASE}/receipts/${receiptId}`);
}

export async function linkTravelEntriesToReceipt(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const userFm = await getCurrentUserFamilyMemberId(householdId);
  const receiptId = (formData.get("receipt_id") as string)?.trim() || "";
  const travelEntryIds = (formData.getAll("travel_entry_ids") as string[]).map((id) => id.trim()).filter(Boolean);
  if (!receiptId || travelEntryIds.length === 0) return;

  const receipt = await prisma.therapy_receipts.findFirst({
    where: { id: receiptId, household_id: householdId },
    select: {
      id: true,
      job_id: true,
      recipient_type: true,
      covered_period_start: true,
      covered_period_end: true,
    },
  });
  if (!receipt) return;
  if (!(await assertJobForCurrentUserScope(householdId, userFm, receipt.job_id))) return;

  const orgRangeWhere =
    receipt.recipient_type === "organization" && receipt.covered_period_start && receipt.covered_period_end
      ? {
          occurred_at: {
            gte: receipt.covered_period_start,
            lte: endOfUtcDayForReceipt(receipt.covered_period_end),
          },
        }
      : {};

  const travelEntries = await prisma.therapy_travel_entries.findMany({
    where: {
      household_id: householdId,
      id: { in: travelEntryIds },
      receipt_allocations: { none: {} },
      OR: [
        { job_id: receipt.job_id },
        { treatment: { job_id: receipt.job_id } },
        { consultation: { job_id: receipt.job_id } },
      ],
      ...orgRangeWhere,
    },
    select: { id: true, amount: true },
  });
  if (travelEntries.some((entry) => entry.amount == null)) {
    redirect(`${BASE}/receipts/${receiptId}?error=travelamount`);
  }

  await prisma.$transaction(
    travelEntries.map((entry) =>
      prisma.therapy_receipt_travel_allocations.upsert({
        where: {
          receipt_id_travel_entry_id: {
            receipt_id: receiptId,
            travel_entry_id: entry.id,
          },
        },
        create: {
          id: crypto.randomUUID(),
          household_id: householdId,
          receipt_id: receiptId,
          travel_entry_id: entry.id,
          amount: entry.amount!,
        },
        update: { amount: entry.amount! },
      }),
    ),
  );
  revalidatePath(`${BASE}/receipts`);
  revalidatePath(`${BASE}/receipts/${receiptId}`);
  revalidatePath(`${BASE}/travel`);
  redirect(`${BASE}/receipts/${receiptId}`);
}

export async function deleteTravelReceiptAllocation(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const receiptId = (formData.get("receipt_id") as string)?.trim() || "";
  const travelEntryId = (formData.get("travel_entry_id") as string)?.trim() || "";
  if (!receiptId || !travelEntryId) return;
  await prisma.therapy_receipt_travel_allocations.deleteMany({
    where: {
      household_id: householdId,
      receipt_id: receiptId,
      travel_entry_id: travelEntryId,
    },
  });
  revalidatePath(`${BASE}/receipts`);
  revalidatePath(`${BASE}/receipts/${receiptId}`);
  revalidatePath(`${BASE}/travel`);
  redirect(`${BASE}/receipts/${receiptId}`);
}

// --- Expenses ---

export async function createTherapyExpenseCategory(formData: FormData) {
  const { householdId, isSuperAdminContext } = await householdIdForTherapyHouseholdScopedForms(formData);
  await ensureDefaultExpenseCategories(householdId);
  const name = (formData.get("name") as string)?.trim() || "";
  const name_he = (formData.get("name_he") as string)?.trim() || null;
  if (!name) redirectAfterTherapyHouseholdScopedSave(isSuperAdminContext, householdId, "error=cat");

  await prisma.therapy_expense_categories.create({
    data: {
      id: crypto.randomUUID(),
      household_id: householdId,
      name,
      name_he,
      is_system: false,
      sort_order: 100,
    },
  });

  revalidatePath(`${BASE}/expenses`);
  revalidatePath(`${BASE}/settings`);
  if (isSuperAdminContext) {
    revalidatePath(`${ADMIN_HOUSEHOLDS}/${householdId}/edit`);
  }
  redirectAfterTherapyHouseholdScopedSave(isSuperAdminContext, householdId, "saved=cat");
}

export async function updateTherapyExpenseCategory(formData: FormData) {
  const { householdId, isSuperAdminContext } = await householdIdForTherapyHouseholdScopedForms(formData);
  const id = (formData.get("id") as string)?.trim() || "";
  const name = (formData.get("name") as string)?.trim() || "";
  const name_he = (formData.get("name_he") as string)?.trim() || null;
  if (!id || !name) redirectAfterTherapyHouseholdScopedSave(isSuperAdminContext, householdId, "error=cat");

  await prisma.therapy_expense_categories.updateMany({
    where: { id, household_id: householdId },
    data: { name, name_he },
  });

  revalidatePath(`${BASE}/expenses`);
  revalidatePath(`${BASE}/settings`);
  if (isSuperAdminContext) {
    revalidatePath(`${ADMIN_HOUSEHOLDS}/${householdId}/edit`);
  }
  redirectAfterTherapyHouseholdScopedSave(isSuperAdminContext, householdId, "saved=1");
}

export async function deleteTherapyExpenseCategory(formData: FormData) {
  const { householdId, isSuperAdminContext } = await householdIdForTherapyHouseholdScopedForms(formData);
  const id = (formData.get("id") as string)?.trim() || "";
  if (!id) redirectAfterTherapyHouseholdScopedSave(isSuperAdminContext, householdId, "error=cat");

  const category = await prisma.therapy_expense_categories.findFirst({
    where: { id, household_id: householdId },
    select: { id: true, is_system: true },
  });
  if (!category || category.is_system) redirectAfterTherapyHouseholdScopedSave(isSuperAdminContext, householdId, "error=cat");

  const usageCount = await prisma.therapy_job_expenses.count({
    where: { household_id: householdId, category_id: id },
  });
  if (usageCount > 0) {
    redirectAfterTherapyHouseholdScopedSave(isSuperAdminContext, householdId, "error=cat-in-use");
  }

  await prisma.therapy_expense_categories.delete({ where: { id } });

  revalidatePath(`${BASE}/expenses`);
  revalidatePath(`${BASE}/settings`);
  if (isSuperAdminContext) {
    revalidatePath(`${ADMIN_HOUSEHOLDS}/${householdId}/edit`);
  }
  redirectAfterTherapyHouseholdScopedSave(isSuperAdminContext, householdId, "saved=1");
}

export async function createTherapyJobExpense(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const userFm = await getCurrentUserFamilyMemberId(householdId);
  await ensureDefaultExpenseCategories(householdId);
  const fallbackSuccess = `${BASE}/expenses?created=1`;
  const fallbackError = `${BASE}/expenses`;

  const job_id = (formData.get("job_id") as string)?.trim() || "";
  const category_id = (formData.get("category_id") as string)?.trim() || "";
  const expense_date = parseDateRequired((formData.get("expense_date") as string) || null);
  const amountStr = parseMoney(formData.get("amount") as string);
  if (!job_id || !category_id || !expense_date || !amountStr) {
    redirectPrivateClinicScoped(formData, "error", fallbackError, "missing");
  }
  if (!(await assertJobForCurrentUserScope(householdId, userFm, job_id))) {
    redirectPrivateClinicScoped(formData, "error", fallbackError, "job");
  }

  const cat = await prisma.therapy_expense_categories.findFirst({
    where: { id: category_id, household_id: householdId },
  });
  if (!cat) redirectPrivateClinicScoped(formData, "error", fallbackError, "cat");

  const linkRaw = (formData.get("linked_transaction_id") as string)?.trim();
  let linked_transaction_id: string | null = null;
  if (linkRaw) {
    const txRow = await prisma.transactions.findFirst({
      where: { id: linkRaw, household_id: householdId },
      select: { id: true },
    });
    linked_transaction_id = txRow?.id ?? null;
  }

  await prisma.therapy_job_expenses.create({
    data: {
      id: crypto.randomUUID(),
      household_id: householdId,
      job_id,
      category_id,
      expense_date,
      amount: amountStr,
      currency: (formData.get("currency") as string)?.trim() || "ILS",
      notes: (formData.get("notes") as string)?.trim() || null,
      linked_transaction_id,
    },
  });

  revalidatePath(`${BASE}/expenses`);
  redirectPrivateClinicScoped(formData, "success", fallbackSuccess);
}

export async function updateTherapyJobExpense(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const userFm = await getCurrentUserFamilyMemberId(householdId);
  const id = (formData.get("id") as string)?.trim() || "";
  const row = await prisma.therapy_job_expenses.findFirst({
    where: { id, household_id: householdId },
  });
  if (!row) redirect(`${BASE}/expenses?error=notfound`);
  if (!(await assertJobForCurrentUserScope(householdId, userFm, row.job_id))) redirect(`${BASE}/expenses?error=notfound`);

  const job_id = (formData.get("job_id") as string)?.trim() || "";
  const category_id = (formData.get("category_id") as string)?.trim() || "";
  const expense_date = parseDateRequired((formData.get("expense_date") as string) || null);
  const amountStr = parseMoney(formData.get("amount") as string);
  if (!job_id || !category_id || !expense_date || !amountStr) {
    redirect(`${BASE}/expenses?error=missing`);
  }
  if (!(await assertJobForCurrentUserScope(householdId, userFm, job_id))) redirect(`${BASE}/expenses?error=job`);

  const linkRaw = (formData.get("linked_transaction_id") as string)?.trim();
  let linked_transaction_id: string | null = null;
  if (linkRaw) {
    const txRow = await prisma.transactions.findFirst({
      where: { id: linkRaw, household_id: householdId },
      select: { id: true },
    });
    linked_transaction_id = txRow?.id ?? null;
  }

  await prisma.therapy_job_expenses.update({
    where: { id },
    data: {
      job_id,
      category_id,
      expense_date,
      amount: amountStr,
      currency: (formData.get("currency") as string)?.trim() || "ILS",
      notes: (formData.get("notes") as string)?.trim() || null,
      linked_transaction_id,
    },
  });

  revalidatePath(`${BASE}/expenses`);
  redirect(`${BASE}/expenses?updated=1`);
}

export async function deleteTherapyJobExpense(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const userFm = await getCurrentUserFamilyMemberId(householdId);
  const id = (formData.get("id") as string)?.trim() || "";
  if (!id) redirect(`${BASE}/expenses?error=id`);
  const row = await prisma.therapy_job_expenses.findFirst({
    where: { id, household_id: householdId },
    select: { job_id: true },
  });
  if (!row) redirect(`${BASE}/expenses?error=notfound`);
  if (!(await assertJobForCurrentUserScope(householdId, userFm, row.job_id))) redirect(`${BASE}/expenses?error=notfound`);
  await prisma.therapy_job_expenses.deleteMany({ where: { id, household_id: householdId } });
  revalidatePath(`${BASE}/expenses`);
  redirect(`${BASE}/expenses?updated=1`);
}

// --- Appointments ---

const APPOINTMENT_AUDIT_INCLUDE = {
  client: true,
  job: true,
  program: true,
  participants: {
    include: {
      client: true,
    },
  },
} as const;

async function syncAppointmentParticipants(params: {
  householdId: string;
  appointmentId: string;
  primaryClientId: string;
  participantIdsRaw: string[];
}) {
  const additionalIds = params.participantIdsRaw.filter((id) => id !== params.primaryClientId);
  const participantIds = [...new Set([params.primaryClientId, ...additionalIds])];
  await prisma.therapy_appointment_participants.deleteMany({
    where: { household_id: params.householdId, appointment_id: params.appointmentId },
  });
  for (const clientId of participantIds) {
    await prisma.therapy_appointment_participants.create({
      data: {
        id: crypto.randomUUID(),
        household_id: params.householdId,
        appointment_id: params.appointmentId,
        client_id: clientId,
      },
    });
  }
}

function appointmentsSuccessRedirect(formData: FormData, fallback: string): never {
  let path = (formData.get("redirect_on_success") as string | null)?.trim() || fallback;
  if (!path.startsWith(`${BASE}/`)) path = fallback;
  const redirectUrl = new URL(path, "http://localhost");
  const fallbackUrl = new URL(fallback, "http://localhost");
  for (const [key, value] of fallbackUrl.searchParams.entries()) {
    if (!redirectUrl.searchParams.has(key)) {
      redirectUrl.searchParams.set(key, value);
    }
  }
  redirect(`${redirectUrl.pathname}${redirectUrl.search}`);
}

async function getGoogleCalendarUserForSync(
  householdId: string,
  userId: string,
): Promise<GoogleCalendarUserConfig | null> {
  const user = await prisma.users.findFirst({
    where: { id: userId, household_id: householdId, is_active: true },
    select: {
      id: true,
      household_id: true,
      google_calendar_enabled: true,
      google_gmail_address: true,
      google_calendar_access_token_encrypted: true,
      google_calendar_refresh_token_encrypted: true,
      google_calendar_token_expires_at: true,
    },
  });
  if (!user?.google_calendar_enabled) return null;
  if (!user.google_gmail_address || !isGmailAddress(user.google_gmail_address)) return null;
  return user;
}

async function resolveAppointmentDurationMinutes(params: {
  householdId: string;
  clientId: string | null;
  jobId: string;
  programId: string | null;
  appointmentDurationMinutes: number | null;
}) {
  const [settings, job, program, client] = await Promise.all([
    prisma.therapy_settings.findUnique({
      where: { household_id: params.householdId },
      select: { default_session_length_minutes: true },
    }),
    prisma.jobs.findFirst({
      where: { id: params.jobId, household_id: params.householdId },
      select: { default_session_length_minutes: true },
    }),
    params.programId
      ? prisma.therapy_service_programs.findFirst({
          where: { id: params.programId, household_id: params.householdId },
          select: { default_session_length_minutes: true },
        })
      : null,
    params.clientId
      ? prisma.therapy_clients.findFirst({
          where: { id: params.clientId, household_id: params.householdId },
          select: { default_session_length_minutes: true },
        })
      : null,
  ]);

  return resolveSessionDurationMinutes({
    systemDefaultMinutes: getSystemDefaultSessionMinutes(),
    therapySettingsDefaultMinutes: settings?.default_session_length_minutes ?? null,
    jobDefaultMinutes: job?.default_session_length_minutes ?? null,
    programDefaultMinutes: program?.default_session_length_minutes ?? null,
    clientDefaultMinutes: client?.default_session_length_minutes ?? null,
    appointmentDurationMinutes: params.appointmentDurationMinutes,
  });
}

function appointmentTextByLanguage(language: "he" | "en", action: "create" | "update" | "cancel") {
  if (language === "he") {
    if (action === "cancel") {
      return { summaryPrefix: "תור בוטל", descriptionPrefix: "התור בוטל במערכת הקליניקה." };
    }
    return { summaryPrefix: "תור טיפול", descriptionPrefix: "סנכרון אוטומטי ממערכת הקליניקה." };
  }
  if (action === "cancel") {
    return { summaryPrefix: "Appointment cancelled", descriptionPrefix: "This appointment was cancelled in the clinic app." };
  }
  return { summaryPrefix: "Therapy appointment", descriptionPrefix: "Automatically synced from the clinic app." };
}

async function syncAppointmentToGoogleCalendar(params: {
  householdId: string;
  actingUserId: string;
  actingUserLanguage: "he" | "en";
  appointment: {
    id: string;
    start_at: Date;
    end_at?: Date | null;
    duration_minutes: number | null;
    google_calendar_event_id: string | null;
    status: TherapyAppointmentStatus;
    client: { first_name: string; last_name: string | null };
    job: { job_title: string };
  };
}): Promise<string | null> {
  const googleUser = await getGoogleCalendarUserForSync(params.householdId, params.actingUserId);
  if (!googleUser) return null;

  try {
    if (
      params.appointment.status === "cancelled" &&
      params.appointment.google_calendar_event_id
    ) {
      await deleteGoogleCalendarEvent({
        user: googleUser,
        eventId: params.appointment.google_calendar_event_id,
      });
      await saveGoogleSyncSuccess(params.appointment.id, null);
      return null;
    }

    if (params.appointment.status === "cancelled") {
      return null;
    }

    const duration = params.appointment.duration_minutes;
    const explicitEnd = params.appointment.end_at ?? null;
    const endFromDuration =
      duration && duration > 0
        ? new Date(params.appointment.start_at.getTime() + duration * 60 * 1000)
        : null;
    const endAt =
      explicitEnd && explicitEnd.getTime() > params.appointment.start_at.getTime()
        ? explicitEnd
        : endFromDuration;
    if (!endAt) {
      const error = "Missing valid session duration; Google Calendar sync skipped.";
      await saveGoogleSyncFailure(params.appointment.id, error);
      return error;
    }
    const action = params.appointment.google_calendar_event_id ? "update" : "create";
    const text = appointmentTextByLanguage(params.actingUserLanguage, action);
    const clientFullName = [params.appointment.client.first_name, params.appointment.client.last_name]
      .filter(Boolean)
      .join(" ")
      .trim();

    const eventId = await upsertGoogleCalendarEvent({
      user: googleUser,
      existingEventId: params.appointment.google_calendar_event_id,
      summary: `${text.summaryPrefix}: ${clientFullName || params.appointment.client.first_name}`,
      description: `${text.descriptionPrefix}\n${params.actingUserLanguage === "he" ? "תפקיד" : "Role"}: ${params.appointment.job.job_title}`,
      startIsoUtc: params.appointment.start_at.toISOString(),
      endIsoUtc: endAt.toISOString(),
    });
    await saveGoogleSyncSuccess(params.appointment.id, eventId);
    return null;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Google Calendar sync failed";
    await saveGoogleSyncFailure(params.appointment.id, message);
    return message;
  }
}

async function syncSeriesToGoogleCalendar(params: {
  householdId: string;
  actingUserId: string;
  actingUserLanguage: "he" | "en";
  series: {
    id: string;
    recurrence: TherapyAppointmentRecurrence;
    day_of_week: number;
    time_of_day: Date;
    start_date: Date;
    end_date: Date | null;
    duration_minutes: number | null;
    google_calendar_event_id: string | null;
    client: { first_name: string; last_name: string | null };
    job: { job_title: string };
  };
  endSeries?: boolean;
}): Promise<string | null> {
  const googleUser = await getGoogleCalendarUserForSync(params.householdId, params.actingUserId);
  if (!googleUser) return null;

  try {
    if (params.endSeries && params.series.google_calendar_event_id) {
      await deleteGoogleCalendarEvent({
        user: googleUser,
        eventId: params.series.google_calendar_event_id,
      });
      await saveGoogleSeriesSyncSuccess(params.series.id, null);
      return null;
    }

    const duration = params.series.duration_minutes;
    if (!duration || duration <= 0) {
      const error = "Missing valid session duration; Google Calendar sync skipped.";
      await saveGoogleSeriesSyncFailure(params.series.id, error);
      return error;
    }

    const t = new Date(params.series.time_of_day);
    const startLocal = new Date(params.series.start_date);
    startLocal.setHours(t.getUTCHours(), t.getUTCMinutes(), 0, 0);
    const endLocal = new Date(startLocal.getTime() + duration * 60 * 1000);
    const text = appointmentTextByLanguage(params.actingUserLanguage, "create");
    const clientFullName = [params.series.client.first_name, params.series.client.last_name]
      .filter(Boolean)
      .join(" ")
      .trim();

    const eventId = await upsertRecurringGoogleCalendarEvent({
      user: googleUser,
      existingEventId: params.series.google_calendar_event_id,
      summary: `${text.summaryPrefix}: ${clientFullName || params.series.client.first_name}`,
      description: `${text.descriptionPrefix}\n${params.actingUserLanguage === "he" ? "תפקיד" : "Role"}: ${params.series.job.job_title}`,
      startIsoUtc: startLocal.toISOString(),
      endIsoUtc: endLocal.toISOString(),
      dayOfWeek: params.series.day_of_week,
      recurrence: params.series.recurrence,
      seriesEndDate: params.series.end_date,
    });
    await saveGoogleSeriesSyncSuccess(params.series.id, eventId);
    return null;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Google Calendar sync failed";
    await saveGoogleSeriesSyncFailure(params.series.id, message);
    return message;
  }
}

/**
 * Cancels future scheduled appointments when a client is marked inactive or given an end date.
 * Returns how many appointments were cancelled.
 */
async function cancelScheduledTherapyAppointmentsAfterClientCareChange(params: {
  householdId: string;
  userId: string;
  userFamilyMemberId: string | null;
  clientId: string;
  newIsActive: boolean;
  newEndDate: Date | null;
}): Promise<number> {
  const { householdId, userId, userFamilyMemberId, clientId, newIsActive, newEndDate } = params;
  const todayStart = startOfTodayLocal();
  const endOfCareDay = newEndDate ? endOfUtcDayForReceipt(newEndDate) : null;

  const candidates = await prisma.therapy_appointments.findMany({
    where: {
      household_id: householdId,
      client_id: clientId,
      status: "scheduled",
    },
    include: APPOINTMENT_AUDIT_INCLUDE,
  });

  let cancelled = 0;
  for (const before of candidates) {
    const inactiveRule = !newIsActive && before.start_at >= todayStart;
    const endDateRule = endOfCareDay !== null && before.start_at > endOfCareDay;
    if (!inactiveRule && !endDateRule) continue;
    if (!(await assertJobForCurrentUserScope(householdId, userFamilyMemberId, before.job_id))) continue;

    try {
      await prisma.therapy_appointments.updateMany({
        where: { id: before.id, household_id: householdId },
        data: { status: "cancelled", cancellation_reason: CLIENT_DISCHARGE_APPOINTMENT_CANCELLATION },
      });

      const after = await prisma.therapy_appointments.findFirst({
        where: { id: before.id, household_id: householdId },
        include: APPOINTMENT_AUDIT_INCLUDE,
      });
      if (!after) continue;

      await logTherapyAppointmentAudit({
        householdId,
        userId,
        appointmentId: before.id,
        action: TherapyAppointmentAuditAction.cancel,
        metadata: {
          before: appointmentToSnapshot(before),
          after: appointmentToSnapshot(after),
          reason: CLIENT_DISCHARGE_APPOINTMENT_CANCELLATION,
          notes: null,
        },
      });

      const actingUser = await prisma.users.findFirst({
        where: { id: userId, household_id: householdId },
        select: { ui_language: true },
      });
      await syncAppointmentToGoogleCalendar({
        householdId,
        actingUserId: userId,
        actingUserLanguage: actingUser?.ui_language === "he" ? "he" : "en",
        appointment: {
          id: after.id,
          start_at: after.start_at,
          duration_minutes: after.duration_minutes ?? null,
          google_calendar_event_id: after.google_calendar_event_id ?? null,
          status: after.status,
          client: {
            first_name: after.client.first_name,
            last_name: after.client.last_name,
          },
          job: { job_title: after.job.job_title },
        },
      });
      cancelled += 1;
    } catch (error) {
      console.error("cancelScheduledTherapyAppointmentsAfterClientCareChange: single appointment", {
        appointmentId: before.id,
        clientId,
        error,
      });
    }
  }

  return cancelled;
}

export async function createTherapyAppointment(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const session = await getAuthSession();
  const userId = session?.user?.id;
  if (!userId) redirect("/");
  const userFm = await getCurrentUserFamilyMemberId(householdId);
  const client_id = (formData.get("client_id") as string)?.trim() || "";
  const job_id = (formData.get("job_id") as string)?.trim() || "";
  const program_id = (formData.get("program_id") as string)?.trim() || "";
  const visit_type = parseVisitType((formData.get("visit_type") as string)?.trim() || null);
  const start_at_raw = (formData.get("start_at") as string)?.trim() || "";
  const appointmentDurationMinutesInput = parsePositiveInt(
    (formData.get("duration_minutes") as string | null) ?? null,
  );
  if (!client_id || !job_id || !visit_type || !start_at_raw || !appointmentDurationMinutesInput) {
    redirect(`${BASE}/appointments?error=missing`);
  }
  if (!(await assertClientForCurrentUserScope(householdId, userFm, client_id))) {
    redirect(`${BASE}/appointments?error=client`);
  }
  if (!(await assertJobForCurrentUserScope(householdId, userFm, job_id))) redirect(`${BASE}/appointments?error=job`);

  const start_at = parseDatetimeLocalInTimeZone(start_at_raw, APPOINTMENT_TIME_ZONE);
  if (!start_at || Number.isNaN(start_at.getTime())) redirect(`${BASE}/appointments?error=date`);

  let programIdOrNull: string | null = program_id || null;
  if (programIdOrNull) {
    const p = await assertProgram(householdId, programIdOrNull);
    if (!p || p.job_id !== job_id) programIdOrNull = null;
  }

  const appointmentId = crypto.randomUUID();
  const primaryClient = await prisma.therapy_clients.findFirst({
    where: { id: client_id, household_id: householdId },
    select: { family_id: true },
  });
  const resolvedDurationMinutes = await resolveAppointmentDurationMinutes({
    householdId,
    clientId: client_id,
    jobId: job_id,
    programId: programIdOrNull,
    appointmentDurationMinutes: appointmentDurationMinutesInput,
  });
  const explicitEndAt = parseDatetimeLocalInTimeZone(
    (formData.get("end_at") as string) || null,
    APPOINTMENT_TIME_ZONE,
  );
  const resolvedEndAt =
    explicitEndAt ??
    (resolvedDurationMinutes ? new Date(start_at.getTime() + resolvedDurationMinutes * 60 * 1000) : null);

  const created = await prisma.therapy_appointments.create({
    data: {
      id: appointmentId,
      household_id: householdId,
      client_id,
      family_id: primaryClient?.family_id ?? null,
      job_id,
      program_id: programIdOrNull,
      visit_type,
      start_at,
      end_at: resolvedEndAt,
      duration_minutes: resolvedDurationMinutes,
      status: "scheduled",
      note: parseAppointmentNote(formData),
    },
    include: APPOINTMENT_AUDIT_INCLUDE,
  });
  await syncAppointmentParticipants({
    householdId,
    appointmentId: created.id,
    primaryClientId: client_id,
    participantIdsRaw: [],
  });
  const createdWithParticipants = await prisma.therapy_appointments.findFirst({
    where: { id: created.id, household_id: householdId },
    include: APPOINTMENT_AUDIT_INCLUDE,
  });

  await logTherapyAppointmentAudit({
    householdId,
    userId,
    appointmentId: created.id,
    action: TherapyAppointmentAuditAction.create,
    metadata: { snapshot: appointmentToSnapshot(createdWithParticipants ?? created) },
  });
  await logClinicUsage("appointments", "create", {
    resourceType: "appointment",
    resourceId: created.id,
  });

  const actingUser = await prisma.users.findFirst({
    where: { id: userId, household_id: householdId },
    select: { ui_language: true },
  });
  const syncError = await syncAppointmentToGoogleCalendar({
    householdId,
    actingUserId: userId,
    actingUserLanguage: actingUser?.ui_language === "he" ? "he" : "en",
    appointment: {
      id: created.id,
      start_at: created.start_at,
      end_at: created.end_at,
      duration_minutes: resolvedDurationMinutes,
      google_calendar_event_id: created.google_calendar_event_id ?? null,
      status: created.status,
      client: {
        first_name: created.client.first_name,
        last_name: created.client.last_name,
      },
      job: { job_title: created.job.job_title },
    },
  });

  revalidatePath(`${BASE}/appointments`);
  revalidatePath(`${BASE}/upcoming-visits`);
  revalidatePath(`${BASE}/reports`);
  const createdSuffix = syncError ? "created=1&warn=google-sync" : "created=1";
  appointmentsSuccessRedirect(formData, `${BASE}/appointments?${createdSuffix}`);
}

export async function cancelTherapyAppointment(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const session = await getAuthSession();
  const userId = session?.user?.id;
  if (!userId) redirect("/");
  const userFm = await getCurrentUserFamilyMemberId(householdId);
  const id = (formData.get("id") as string)?.trim() || "";
  const cancelScope = (formData.get("cancel_scope") as string | null)?.trim() || "this_only";
  const cancellationReasonDetails = getAppointmentChangeReasonAndNotes(
    formData,
    "cancellation_reason",
    "cancellation_notes",
  );
  const cancellation_reason = parseAppointmentChangeReason(
    formData,
    "cancellation_reason",
    "cancellation_notes",
  );
  if (!id || !cancellation_reason || !cancellationReasonDetails) redirect(`${BASE}/appointments?error=missing`);

  const before = await prisma.therapy_appointments.findFirst({
    where: { id, household_id: householdId },
    include: { ...APPOINTMENT_AUDIT_INCLUDE, series: true },
  });
  if (!before) redirect(`${BASE}/appointments?error=notfound`);
  if (before.status !== "scheduled") redirect(`${BASE}/appointments/${id}/edit`);
  if (!(await assertJobForCurrentUserScope(householdId, userFm, before.job_id))) {
    redirect(`${BASE}/appointments?error=job`);
  }

  const actingUser = await prisma.users.findFirst({
    where: { id: userId, household_id: householdId },
    select: { ui_language: true },
  });
  const actingUserLanguage = actingUser?.ui_language === "he" ? "he" : "en";

  if (before.series_id && cancelScope === "this_and_future") {
    const effectiveDate =
      before.occurrence_date != null
        ? isoDateOnly(new Date(before.occurrence_date))
        : isoDateOnly(before.start_at);
    const endDay = new Date(`${effectiveDate}T00:00:00`);
    endDay.setDate(endDay.getDate() - 1);
    await prisma.therapy_appointment_series.updateMany({
      where: { id: before.series_id, household_id: householdId },
      data: { end_date: endDay, is_active: false },
    });
    if (before.series) {
      await syncSeriesToGoogleCalendar({
        householdId,
        actingUserId: userId,
        actingUserLanguage,
        series: { ...before.series, client: before.client, job: before.job },
        endSeries: true,
      });
    }
  } else if (before.series_id) {
    const occurrenceDate =
      before.occurrence_date != null
        ? isoDateOnly(new Date(before.occurrence_date))
        : isoDateOnly(before.start_at);
    await insertSeriesSkipException({
      householdId,
      seriesId: before.series_id,
      occurrenceDate,
      appointmentId: before.id,
    });
    const googleUser = await getGoogleCalendarUserForSync(householdId, userId);
    if (googleUser && before.series?.google_calendar_event_id) {
      try {
        await cancelRecurringGoogleInstance({
          user: googleUser,
          masterEventId: before.series.google_calendar_event_id,
          occurrenceStartIsoUtc: before.start_at.toISOString(),
        });
      } catch {
        /* best-effort */
      }
    }
  }

  await prisma.therapy_appointments.updateMany({
    where: { id, household_id: householdId },
    data: { status: "cancelled", cancellation_reason },
  });

  const after = await prisma.therapy_appointments.findFirst({
    where: { id, household_id: householdId },
    include: APPOINTMENT_AUDIT_INCLUDE,
  });
  if (after) {
    await logTherapyAppointmentAudit({
      householdId,
      userId,
      appointmentId: id,
      action: TherapyAppointmentAuditAction.cancel,
      metadata: {
        before: appointmentToSnapshot(before),
        after: appointmentToSnapshot(after),
        reason: cancellationReasonDetails.reason,
        notes: cancellationReasonDetails.notes,
        cancel_scope: cancelScope,
      },
    });
    if (!before.series_id) {
      await syncAppointmentToGoogleCalendar({
        householdId,
        actingUserId: userId,
        actingUserLanguage,
        appointment: {
          id: after.id,
          start_at: after.start_at,
          duration_minutes: after.duration_minutes ?? null,
          google_calendar_event_id: after.google_calendar_event_id ?? null,
          status: after.status,
          client: {
            first_name: after.client.first_name,
            last_name: after.client.last_name,
          },
          job: { job_title: after.job.job_title },
        },
      });
    }
  }

  revalidatePath(`${BASE}/appointments`);
  revalidatePath(`${BASE}/reports`);
  appointmentsSuccessRedirect(formData, `${BASE}/appointments?updated=1`);
}

export async function cancelSeriesVirtualOccurrence(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const session = await getAuthSession();
  const userId = session?.user?.id;
  if (!userId) redirect("/");
  const userFm = await getCurrentUserFamilyMemberId(householdId);
  const seriesId = (formData.get("series_id") as string)?.trim() || "";
  const occurrenceDate = (formData.get("occurrence_date") as string)?.trim() || "";
  const cancelScope = (formData.get("cancel_scope") as string | null)?.trim() || "this_only";
  const cancellationReasonDetails = getAppointmentChangeReasonAndNotes(
    formData,
    "cancellation_reason",
    "cancellation_notes",
  );
  const cancellation_reason = parseAppointmentChangeReason(
    formData,
    "cancellation_reason",
    "cancellation_notes",
  );
  if (!seriesId || !occurrenceDate || !cancellation_reason || !cancellationReasonDetails) {
    redirect(`${BASE}/appointments?error=missing`);
  }

  const series = await prisma.therapy_appointment_series.findFirst({
    where: { id: seriesId, household_id: householdId },
    include: { client: true, job: true },
  });
  if (!series) redirect(`${BASE}/appointments?error=notfound`);
  if (!(await assertJobForCurrentUserScope(householdId, userFm, series.job_id))) {
    redirect(`${BASE}/appointments?error=job`);
  }

  const actingUser = await prisma.users.findFirst({
    where: { id: userId, household_id: householdId },
    select: { ui_language: true },
  });
  const actingUserLanguage = actingUser?.ui_language === "he" ? "he" : "en";

  if (cancelScope === "this_and_future") {
    const endDay = new Date(`${occurrenceDate}T00:00:00`);
    endDay.setDate(endDay.getDate() - 1);
    await prisma.therapy_appointment_series.updateMany({
      where: { id: seriesId, household_id: householdId },
      data: { end_date: endDay, is_active: false },
    });
    await syncSeriesToGoogleCalendar({
      householdId,
      actingUserId: userId,
      actingUserLanguage,
      series,
      endSeries: true,
    });
  } else {
    await insertSeriesSkipException({ householdId, seriesId, occurrenceDate });
    const instance = await ensureAppointmentInstance({
      householdId,
      seriesId,
      occurrenceDate,
      userId,
    });
    if (instance) {
      await prisma.therapy_appointments.updateMany({
        where: { id: instance.id, household_id: householdId },
        data: { status: "cancelled", cancellation_reason },
      });
    }
    const googleUser = await getGoogleCalendarUserForSync(householdId, userId);
    if (googleUser && series.google_calendar_event_id) {
      const [y, m, d] = occurrenceDate.split("-").map(Number);
      const dateOnly = new Date(y, m - 1, d);
      const t = new Date(series.time_of_day);
      dateOnly.setHours(t.getUTCHours(), t.getUTCMinutes(), 0, 0);
      try {
        await cancelRecurringGoogleInstance({
          user: googleUser,
          masterEventId: series.google_calendar_event_id,
          occurrenceStartIsoUtc: dateOnly.toISOString(),
        });
      } catch {
        /* best-effort */
      }
    }
  }

  revalidatePath(`${BASE}/appointments`);
  revalidatePath(`${BASE}/reports`);
  appointmentsSuccessRedirect(formData, `${BASE}/appointments?updated=1`);
}

export async function openSeriesOccurrence(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const session = await getAuthSession();
  const userId = session?.user?.id;
  if (!userId) redirect("/");
  const seriesId = (formData.get("series_id") as string)?.trim() || "";
  const occurrenceDate = (formData.get("occurrence_date") as string)?.trim() || "";
  const redirectTarget = (formData.get("redirect_target") as string)?.trim() || "edit";
  const fromUpcoming = (formData.get("from_upcoming") as string)?.trim() === "1";
  const fromCalendar = (formData.get("from_calendar") as string)?.trim() === "1";
  const originQuery = fromCalendar ? "?from=calendar" : fromUpcoming ? "?fromUpcoming=1" : "";
  const reportReturnTo = fromCalendar ? "calendar" : fromUpcoming ? "upcoming" : "appointments";
  if (!seriesId || !occurrenceDate) redirect(`${BASE}/appointments?error=missing`);

  const instance = await ensureAppointmentInstance({
    householdId,
    seriesId,
    occurrenceDate,
    userId,
  });
  if (!instance) redirect(`${BASE}/appointments?error=notfound`);
  if (instance.status !== "scheduled") {
    redirect(`${BASE}/appointments/${instance.id}/edit`);
  }

  const path =
    redirectTarget === "cancel"
      ? `${BASE}/appointments/${instance.id}/cancel${originQuery}`
      : redirectTarget === "reschedule"
        ? `${BASE}/appointments/${instance.id}/reschedule${originQuery}`
        : redirectTarget === "report"
          ? `${BASE}/treatments?${new URLSearchParams({
              modal: "new",
              appointment: instance.id,
              client: instance.client_id,
              returnTo: reportReturnTo,
            }).toString()}`
          : `${BASE}/appointments/${instance.id}/edit${originQuery}`;
  redirect(path);
}

export async function rescheduleTherapyAppointment(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const session = await getAuthSession();
  const userId = session?.user?.id;
  if (!userId) redirect("/");
  const userFm = await getCurrentUserFamilyMemberId(householdId);
  const id = (formData.get("id") as string)?.trim() || "";
  const start_at_raw = (formData.get("start_at") as string)?.trim() || "";
  const appointmentDurationMinutesInput = parsePositiveInt(
    (formData.get("duration_minutes") as string | null) ?? null,
  );
  const rescheduleReasonDetails = getAppointmentChangeReasonAndNotes(
    formData,
    "reschedule_reason",
    "reschedule_notes",
  );
  const reschedule_reason = parseAppointmentChangeReason(
    formData,
    "reschedule_reason",
    "reschedule_notes",
  );
  if (!id || !start_at_raw || !reschedule_reason || !rescheduleReasonDetails) redirect(`${BASE}/appointments?error=missing`);

  const before = await prisma.therapy_appointments.findFirst({
    where: { id, household_id: householdId },
    include: APPOINTMENT_AUDIT_INCLUDE,
  });
  if (!before) redirect(`${BASE}/appointments?error=notfound`);
  if (before.status !== "scheduled") redirect(`${BASE}/appointments/${id}/edit`);
  if (!(await assertJobForCurrentUserScope(householdId, userFm, before.job_id))) {
    redirect(`${BASE}/appointments?error=job`);
  }

  const start_at = parseDatetimeLocalInTimeZone(start_at_raw, APPOINTMENT_TIME_ZONE);
  if (!start_at || Number.isNaN(start_at.getTime())) redirect(`${BASE}/appointments?error=date`);
  const explicitEndAt = parseDatetimeLocalInTimeZone(
    (formData.get("end_at") as string) || null,
    APPOINTMENT_TIME_ZONE,
  );
  const minutesFromExplicitEnd = explicitEndAt
    ? positiveMinutesBetween(start_at, explicitEndAt)
    : null;
  const resolvedDurationMinutes = await resolveAppointmentDurationMinutes({
    householdId,
    clientId: before.client_id,
    jobId: before.job_id,
    programId: before.program_id,
    appointmentDurationMinutes:
      minutesFromExplicitEnd ??
      appointmentDurationMinutesInput ??
      before.duration_minutes ??
      null,
  });
  const end_at =
    explicitEndAt ??
    (resolvedDurationMinutes ? new Date(start_at.getTime() + resolvedDurationMinutes * 60 * 1000) : null);

  await prisma.therapy_appointments.updateMany({
    where: { id, household_id: householdId },
    data: {
      start_at,
      end_at,
      reschedule_reason,
      duration_minutes:
        minutesFromExplicitEnd ??
        appointmentDurationMinutesInput ??
        before.duration_minutes ??
        null,
    },
  });

  const after = await prisma.therapy_appointments.findFirst({
    where: { id, household_id: householdId },
    include: APPOINTMENT_AUDIT_INCLUDE,
  });
  if (after) {
    await logTherapyAppointmentAudit({
      householdId,
      userId,
      appointmentId: id,
      action: TherapyAppointmentAuditAction.reschedule,
      metadata: {
        before: appointmentToSnapshot(before),
        after: appointmentToSnapshot(after),
        reason: rescheduleReasonDetails.reason,
        notes: rescheduleReasonDetails.notes,
      },
    });
    const actingUser = await prisma.users.findFirst({
      where: { id: userId, household_id: householdId },
      select: { ui_language: true },
    });
    const syncError = await syncAppointmentToGoogleCalendar({
      householdId,
      actingUserId: userId,
      actingUserLanguage: actingUser?.ui_language === "he" ? "he" : "en",
      appointment: {
        id: after.id,
        start_at: after.start_at,
        end_at: after.end_at,
        duration_minutes: minutesFromExplicitEnd ?? resolvedDurationMinutes,
        google_calendar_event_id: after.google_calendar_event_id ?? null,
        status: after.status,
        client: {
          first_name: after.client.first_name,
          last_name: after.client.last_name,
        },
        job: { job_title: after.job.job_title },
      },
    });
    revalidatePath(`${BASE}/appointments`);
    revalidatePath(`${BASE}/reports`);
    const updatedSuffix = syncError ? "updated=1&warn=google-sync" : "updated=1";
    appointmentsSuccessRedirect(formData, `${BASE}/appointments?${updatedSuffix}`);
  }

  revalidatePath(`${BASE}/appointments`);
  revalidatePath(`${BASE}/reports`);
  appointmentsSuccessRedirect(formData, `${BASE}/appointments?updated=1`);
}

export async function updateTherapyAppointment(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const session = await getAuthSession();
  const userId = session?.user?.id;
  if (!userId) redirect("/");
  const userFm = await getCurrentUserFamilyMemberId(householdId);
  const id = (formData.get("id") as string)?.trim() || "";
  const client_id = (formData.get("client_id") as string)?.trim() || "";
  const job_id = (formData.get("job_id") as string)?.trim() || "";
  const program_id = (formData.get("program_id") as string)?.trim() || "";
  const visit_type = parseVisitType((formData.get("visit_type") as string)?.trim() || null);
  const status = parseAppointmentStatus((formData.get("status") as string)?.trim() || null);
  const additionalClientIds = parseUniqueIds(formData.getAll("additional_client_ids")).filter(
    (id) => id !== client_id,
  );
  const start_at_raw = (formData.get("start_at") as string)?.trim() || "";
  const appointmentDurationMinutesInput = parsePositiveInt(
    (formData.get("duration_minutes") as string | null) ?? null,
  );
  if (!id || !client_id || !job_id || !visit_type || !status || !start_at_raw) {
    redirect(`${BASE}/appointments?error=missing`);
  }
  const start_at = parseDatetimeLocalInTimeZone(start_at_raw, APPOINTMENT_TIME_ZONE);
  if (!start_at || Number.isNaN(start_at.getTime())) redirect(`${BASE}/appointments?error=date`);

  const before = await prisma.therapy_appointments.findFirst({
    where: { id, household_id: householdId },
    include: APPOINTMENT_AUDIT_INCLUDE,
  });
  if (!before) redirect(`${BASE}/appointments?error=notfound`);
  if (!(await assertJobForCurrentUserScope(householdId, userFm, before.job_id))) {
    redirect(`${BASE}/appointments?error=job`);
  }
  if (!(await assertClientForCurrentUserScope(householdId, userFm, client_id))) {
    redirect(`${BASE}/appointments?error=client`);
  }
  for (const participantId of additionalClientIds) {
    if (!(await assertClientForCurrentUserScope(householdId, userFm, participantId))) {
      redirect(`${BASE}/appointments?error=client`);
    }
  }
  if (!(await assertJobForCurrentUserScope(householdId, userFm, job_id))) redirect(`${BASE}/appointments?error=job`);

  let programIdOrNull: string | null = program_id || null;
  if (programIdOrNull) {
    const p = await assertProgram(householdId, programIdOrNull);
    if (!p || p.job_id !== job_id) programIdOrNull = null;
  }

  const primaryClient = await prisma.therapy_clients.findFirst({
    where: { id: client_id, household_id: householdId },
    select: { family_id: true },
  });

  const explicitEndAt = parseDatetimeLocalInTimeZone(
    (formData.get("end_at") as string) || null,
    APPOINTMENT_TIME_ZONE,
  );
  const minutesFromExplicitEnd = explicitEndAt
    ? positiveMinutesBetween(start_at, explicitEndAt)
    : null;
  const resolvedDurationMinutes = await resolveAppointmentDurationMinutes({
    householdId,
    clientId: client_id,
    jobId: job_id,
    programId: programIdOrNull,
    appointmentDurationMinutes:
      minutesFromExplicitEnd ??
      appointmentDurationMinutesInput ??
      before.duration_minutes ??
      null,
  });
  const resolvedEndAt =
    explicitEndAt ??
    (resolvedDurationMinutes ? new Date(start_at.getTime() + resolvedDurationMinutes * 60 * 1000) : null);

  await prisma.therapy_appointments.updateMany({
    where: { id, household_id: householdId },
    data: {
      client_id,
      family_id: primaryClient?.family_id ?? null,
      job_id,
      program_id: programIdOrNull,
      visit_type,
      status,
      start_at,
      end_at: resolvedEndAt,
      duration_minutes:
        minutesFromExplicitEnd ??
        appointmentDurationMinutesInput ??
        before.duration_minutes ??
        null,
      cancellation_reason:
        status === "cancelled"
          ? (formData.get("cancellation_reason") as string | null)?.trim() || null
          : null,
      note: parseAppointmentNote(formData),
    },
  });
  await syncAppointmentParticipants({
    householdId,
    appointmentId: id,
    primaryClientId: client_id,
    participantIdsRaw: additionalClientIds,
  });

  const after = await prisma.therapy_appointments.findFirst({
    where: { id, household_id: householdId },
    include: APPOINTMENT_AUDIT_INCLUDE,
  });
  if (after) {
    await logTherapyAppointmentAudit({
      householdId,
      userId,
      appointmentId: id,
      action: TherapyAppointmentAuditAction.update,
      metadata: {
        before: appointmentToSnapshot(before),
        after: appointmentToSnapshot(after),
      },
    });
    const actingUser = await prisma.users.findFirst({
      where: { id: userId, household_id: householdId },
      select: { ui_language: true },
    });
    const syncError = await syncAppointmentToGoogleCalendar({
      householdId,
      actingUserId: userId,
      actingUserLanguage: actingUser?.ui_language === "he" ? "he" : "en",
      appointment: {
        id: after.id,
        start_at: after.start_at,
        end_at: after.end_at,
        duration_minutes: minutesFromExplicitEnd ?? resolvedDurationMinutes,
        google_calendar_event_id: after.google_calendar_event_id ?? null,
        status: after.status,
        client: {
          first_name: after.client.first_name,
          last_name: after.client.last_name,
        },
        job: { job_title: after.job.job_title },
      },
    });
    revalidatePath(`${BASE}/appointments`);
    revalidatePath(`${BASE}/upcoming-visits`);
    revalidatePath(`${BASE}/reports`);
    const updatedSuffix = syncError ? "updated=1&warn=google-sync" : "updated=1";
    appointmentsSuccessRedirect(formData, `${BASE}/appointments?${updatedSuffix}`);
  }

  revalidatePath(`${BASE}/appointments`);
  revalidatePath(`${BASE}/upcoming-visits`);
  revalidatePath(`${BASE}/reports`);
  appointmentsSuccessRedirect(formData, `${BASE}/appointments?updated=1`);
}



export async function createTherapyAppointmentSeries(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const session = await getAuthSession();
  const userId = session?.user?.id;
  if (!userId) redirect("/");
  const userFm = await getCurrentUserFamilyMemberId(householdId);
  const client_id = (formData.get("client_id") as string)?.trim() || "";
  const job_id = (formData.get("job_id") as string)?.trim() || "";
  const program_id = (formData.get("program_id") as string)?.trim() || "";
  const visit_type = parseVisitType((formData.get("visit_type") as string)?.trim() || null);
  const recurrence = parseSeriesRecurrence((formData.get("recurrence") as string)?.trim() || null);
  const day_of_week = Number(formData.get("day_of_week") || 0);
  const time_of_day_raw = (formData.get("time_of_day") as string)?.trim() || "";
  const start_date = parseDateRequired((formData.get("start_date") as string) || null);

  if (!client_id || !job_id || !visit_type || !recurrence || !time_of_day_raw || !start_date) {
    redirect(`${BASE}/appointments?error=missing`);
  }

  if (!(await assertClientForCurrentUserScope(householdId, userFm, client_id))) {
    redirect(`${BASE}/appointments?error=client`);
  }
  if (!(await assertJobForCurrentUserScope(householdId, userFm, job_id))) redirect(`${BASE}/appointments?error=job`);

  const [hh, mm] = time_of_day_raw.split(":").map((x) => parseInt(x, 10));
  const time_of_day = new Date(1970, 0, 1, hh || 0, mm || 0, 0, 0);

  let programIdOrNull: string | null = program_id || null;
  if (programIdOrNull) {
    const p = await assertProgram(householdId, programIdOrNull);
    if (!p || p.job_id !== job_id) programIdOrNull = null;
  }

  const end_date = parseDate((formData.get("end_date") as string) || null);
  const durationInput = parsePositiveInt((formData.get("duration_minutes") as string | null) ?? null);
  const resolvedDuration = await resolveAppointmentDurationMinutes({
    householdId,
    clientId: client_id,
    jobId: job_id,
    programId: programIdOrNull,
    appointmentDurationMinutes: durationInput,
  });

  const seriesId = crypto.randomUUID();
  const createdSeries = await prisma.therapy_appointment_series.create({
    data: {
      id: seriesId,
      household_id: householdId,
      client_id,
      job_id,
      program_id: programIdOrNull,
      visit_type,
      recurrence,
      day_of_week,
      time_of_day,
      start_date,
      end_date,
      duration_minutes: resolvedDuration,
      is_active: true,
      note: parseAppointmentNote(formData),
    },
    include: { client: true, job: true },
  });

  const actingUser = await prisma.users.findFirst({
    where: { id: userId, household_id: householdId },
    select: { ui_language: true },
  });
  const syncError = await syncSeriesToGoogleCalendar({
    householdId,
    actingUserId: userId,
    actingUserLanguage: actingUser?.ui_language === "he" ? "he" : "en",
    series: createdSeries,
  });

  revalidatePath(`${BASE}/appointments`);
  revalidatePath(`${BASE}/upcoming-visits`);
  revalidatePath(`${BASE}/reports`);
  const seriesSuffix = syncError ? "series=1&warn=google-sync" : "series=1";
  appointmentsSuccessRedirect(formData, `${BASE}/appointments?${seriesSuffix}`);
}

export async function updateTherapyAppointmentSeriesFromDate(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const session = await getAuthSession();
  const userId = session?.user?.id;
  if (!userId) redirect("/");
  const userFm = await getCurrentUserFamilyMemberId(householdId);
  const seriesId = (formData.get("series_id") as string)?.trim() || "";
  const effectiveDateRaw = (formData.get("effective_date") as string)?.trim() || "";
  const recurrence = parseSeriesRecurrence((formData.get("recurrence") as string)?.trim() || null);
  const day_of_week = Number(formData.get("day_of_week") || 0);
  const time_of_day_raw = (formData.get("time_of_day") as string)?.trim() || "";
  const end_date = parseDate((formData.get("end_date") as string) || null);
  const durationInput = parsePositiveInt((formData.get("duration_minutes") as string | null) ?? null);

  if (!seriesId || !effectiveDateRaw || !recurrence || !time_of_day_raw) {
    redirect(`${BASE}/appointments?error=missing`);
  }

  const oldSeries = await prisma.therapy_appointment_series.findFirst({
    where: { id: seriesId, household_id: householdId },
    include: { client: true, job: true },
  });
  if (!oldSeries) redirect(`${BASE}/appointments?error=notfound`);
  if (!(await assertJobForCurrentUserScope(householdId, userFm, oldSeries.job_id))) {
    redirect(`${BASE}/appointments?error=job`);
  }

  const effectiveDate = parseDateRequired(effectiveDateRaw);
  if (!effectiveDate) redirect(`${BASE}/appointments?error=date`);
  const endOld = new Date(effectiveDate);
  endOld.setDate(endOld.getDate() - 1);

  const [hh, mm] = time_of_day_raw.split(":").map((x) => parseInt(x, 10));
  const time_of_day = new Date(1970, 0, 1, hh || 0, mm || 0, 0, 0);
  const resolvedDuration = await resolveAppointmentDurationMinutes({
    householdId,
    clientId: oldSeries.client_id,
    jobId: oldSeries.job_id,
    programId: oldSeries.program_id,
    appointmentDurationMinutes: durationInput ?? oldSeries.duration_minutes,
  });

  await prisma.therapy_appointment_series.updateMany({
    where: { id: seriesId, household_id: householdId },
    data: { end_date: endOld, is_active: false },
  });

  const actingUser = await prisma.users.findFirst({
    where: { id: userId, household_id: householdId },
    select: { ui_language: true },
  });
  const actingUserLanguage = actingUser?.ui_language === "he" ? "he" : "en";

  await syncSeriesToGoogleCalendar({
    householdId,
    actingUserId: userId,
    actingUserLanguage,
    series: oldSeries,
    endSeries: true,
  });

  const newSeriesId = crypto.randomUUID();
  const newSeries = await prisma.therapy_appointment_series.create({
    data: {
      id: newSeriesId,
      household_id: householdId,
      client_id: oldSeries.client_id,
      job_id: oldSeries.job_id,
      program_id: oldSeries.program_id,
      visit_type: oldSeries.visit_type,
      recurrence,
      day_of_week,
      time_of_day,
      start_date: effectiveDate,
      end_date,
      duration_minutes: resolvedDuration,
      is_active: true,
      note: oldSeries.note,
    },
    include: { client: true, job: true },
  });

  await syncSeriesToGoogleCalendar({
    householdId,
    actingUserId: userId,
    actingUserLanguage,
    series: {
      ...newSeries,
      client: newSeries.client ?? oldSeries.client,
      job: newSeries.job ?? oldSeries.job,
    },
  });

  revalidatePath(`${BASE}/appointments`);
  revalidatePath(`${BASE}/upcoming-visits`);
  revalidatePath(`${BASE}/reports`);
  appointmentsSuccessRedirect(formData, `${BASE}/appointments?updated=1`);
}

export async function deleteTherapyAppointmentSeries(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const session = await getAuthSession();
  const userId = session?.user?.id;
  if (!userId) redirect("/");
  const userFm = await getCurrentUserFamilyMemberId(householdId);
  const id = (formData.get("id") as string)?.trim() || "";
  if (!id) redirect(`${BASE}/appointments?error=id`);
  const series = await prisma.therapy_appointment_series.findFirst({
    where: { id, household_id: householdId },
    include: { client: true, job: true },
  });
  if (!series) redirect(`${BASE}/appointments?error=notfound`);
  if (!(await assertJobForCurrentUserScope(householdId, userFm, series.job_id))) {
    redirect(`${BASE}/appointments?error=job`);
  }

  const actingUser = await prisma.users.findFirst({
    where: { id: userId, household_id: householdId },
    select: { ui_language: true },
  });
  await syncSeriesToGoogleCalendar({
    householdId,
    actingUserId: userId,
    actingUserLanguage: actingUser?.ui_language === "he" ? "he" : "en",
    series,
    endSeries: true,
  });

  const appts = await prisma.therapy_appointments.findMany({
    where: { series_id: id, household_id: householdId },
    include: APPOINTMENT_AUDIT_INCLUDE,
  });
  for (const row of appts) {
    await logTherapyAppointmentAudit({
      householdId,
      userId,
      appointmentId: row.id,
      action: TherapyAppointmentAuditAction.delete,
      metadata: {
        snapshot: appointmentToSnapshot(row),
        reason: "series_deleted",
      },
    });
  }

  await prisma.therapy_appointment_series_exceptions.deleteMany({
    where: { series_id: id, household_id: householdId },
  });
  await prisma.therapy_appointments.deleteMany({
    where: { series_id: id, household_id: householdId },
  });
  await prisma.therapy_appointment_series.deleteMany({
    where: { id, household_id: householdId },
  });
  revalidatePath(`${BASE}/appointments`);
  revalidatePath(`${BASE}/reports`);
  appointmentsSuccessRedirect(formData, `${BASE}/appointments?updated=1`);
}

/** Stop generating future visits; removes future scheduled rows for this series (audited). */
export async function endTherapyRecurringSeries(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const session = await getAuthSession();
  const userId = session?.user?.id;
  if (!userId) redirect("/");
  const userFm = await getCurrentUserFamilyMemberId(householdId);
  const seriesId = (formData.get("series_id") as string)?.trim() || "";
  if (!seriesId) redirect(`${BASE}/appointments?error=id`);

  const series = await prisma.therapy_appointment_series.findFirst({
    where: { id: seriesId, household_id: householdId },
    include: { client: true, job: true },
  });
  if (!series) redirect(`${BASE}/appointments?error=notfound`);
  if (!(await assertJobForCurrentUserScope(householdId, userFm, series.job_id))) {
    redirect(`${BASE}/appointments?error=job`);
  }

  const now = new Date();
  const future = await prisma.therapy_appointments.findMany({
    where: {
      series_id: seriesId,
      household_id: householdId,
      status: "scheduled",
      start_at: { gte: now },
    },
    include: APPOINTMENT_AUDIT_INCLUDE,
  });

  for (const row of future) {
    await logTherapyAppointmentAudit({
      householdId,
      userId,
      appointmentId: row.id,
      action: TherapyAppointmentAuditAction.delete,
      metadata: {
        snapshot: appointmentToSnapshot(row),
        reason: "recurring_series_ended",
      },
    });
  }

  await prisma.therapy_appointments.deleteMany({
    where: {
      series_id: seriesId,
      household_id: householdId,
      status: "scheduled",
      start_at: { gte: now },
    },
  });

  await prisma.therapy_appointment_series.updateMany({
    where: { id: seriesId, household_id: householdId },
    data: { is_active: false },
  });

  const actingUser = await prisma.users.findFirst({
    where: { id: userId, household_id: householdId },
    select: { ui_language: true },
  });
  await syncSeriesToGoogleCalendar({
    householdId,
    actingUserId: userId,
    actingUserLanguage: actingUser?.ui_language === "he" ? "he" : "en",
    series,
    endSeries: true,
  });

  revalidatePath(`${BASE}/appointments`);
  revalidatePath(`${BASE}/reports`);
  appointmentsSuccessRedirect(formData, `${BASE}/appointments?updated=1`);
}

async function resolveTransactionLink(
  householdId: string,
  raw: string | null | undefined,
): Promise<string | null> {
  const id = raw?.trim();
  if (!id) return null;
  const txRow = await prisma.transactions.findFirst({
    where: { id, household_id: householdId },
    select: { id: true },
  });
  return txRow?.id ?? null;
}

async function assertConsultationType(
  householdId: string,
  typeId: string,
  allowInactiveTypeId?: string | null,
) {
  return prisma.therapy_consultation_types.findFirst({
    where: {
      id: typeId,
      household_id: householdId,
      OR: [{ is_active: true }, ...(allowInactiveTypeId === typeId ? [{ id: typeId }] : [])],
    },
    select: { id: true },
  });
}

async function assertTreatmentForHousehold(householdId: string, treatmentId: string) {
  return prisma.therapy_treatments.findFirst({
    where: { id: treatmentId, household_id: householdId },
    select: { id: true, job_id: true },
  });
}

async function assertConsultationForHousehold(householdId: string, consultationId: string) {
  return prisma.therapy_consultations.findFirst({
    where: { id: consultationId, household_id: householdId, status: "completed" },
    select: { id: true, job_id: true, status: true },
  });
}

// --- Consultation types ---

export async function createTherapyConsultationType(formData: FormData) {
  const { householdId, isSuperAdminContext } = await householdIdForTherapyHouseholdScopedForms(formData);
  const name = (formData.get("name") as string)?.trim() || "";
  const name_he = (formData.get("name_he") as string)?.trim() || null;
  if (!name) redirectAfterTherapyHouseholdScopedSave(isSuperAdminContext, householdId, "error=ctype");

  await prisma.therapy_consultation_types.create({
    data: {
      id: crypto.randomUUID(),
      household_id: householdId,
      name,
      name_he,
      is_system: false,
      sort_order: 200,
    },
  });

  revalidatePath(`${BASE}/consultations`);
  revalidatePath(`${BASE}/settings`);
  if (isSuperAdminContext) {
    revalidatePath(`${ADMIN_HOUSEHOLDS}/${householdId}/edit`);
  }
  redirectAfterTherapyHouseholdScopedSave(isSuperAdminContext, householdId, "saved=ctype");
}

export async function updateTherapyConsultationType(formData: FormData) {
  const { householdId, isSuperAdminContext } = await householdIdForTherapyHouseholdScopedForms(formData);
  const id = (formData.get("id") as string)?.trim() || "";
  const name = (formData.get("name") as string)?.trim() || "";
  const name_he = (formData.get("name_he") as string)?.trim() || null;
  if (!id || !name) redirectAfterTherapyHouseholdScopedSave(isSuperAdminContext, householdId, "error=ctype");

  await prisma.therapy_consultation_types.updateMany({
    where: { id, household_id: householdId },
    data: { name, name_he },
  });

  revalidatePath(`${BASE}/consultations`);
  revalidatePath(`${BASE}/settings`);
  if (isSuperAdminContext) {
    revalidatePath(`${ADMIN_HOUSEHOLDS}/${householdId}/edit`);
  }
  redirectAfterTherapyHouseholdScopedSave(isSuperAdminContext, householdId, "saved=1");
}

export async function saveTherapyConsultationTypeInline(
  id: string,
  name: string,
  name_he: string | null,
  householdIdForAdmin?: string,
): Promise<{ ok: true } | { ok: false }> {
  const session = await getAuthSession();
  let householdId: string;
  let isSuperAdminContext = false;

  if (session?.user?.isSuperAdmin && householdIdForAdmin) {
    await requireSuperAdmin();
    householdId = householdIdForAdmin;
    isSuperAdminContext = true;
  } else {
    await requireHouseholdMember();
    const currentHouseholdId = await getCurrentHouseholdId();
    if (!currentHouseholdId) return { ok: false };
    householdId = currentHouseholdId;
  }

  const trimmedName = name.trim();
  if (!id || !trimmedName) return { ok: false };

  const updated = await prisma.therapy_consultation_types.updateMany({
    where: { id, household_id: householdId },
    data: { name: trimmedName, name_he: name_he?.trim() || null },
  });
  if (updated.count === 0) return { ok: false };

  revalidatePath(`${BASE}/consultations`);
  revalidatePath(`${BASE}/settings`);
  if (isSuperAdminContext) {
    revalidatePath(`${ADMIN_HOUSEHOLDS}/${householdId}/edit`);
  }
  return { ok: true };
}

export async function deleteTherapyConsultationType(formData: FormData) {
  const { householdId, isSuperAdminContext } = await householdIdForTherapyHouseholdScopedForms(formData);
  const id = (formData.get("id") as string)?.trim() || "";
  if (!id) redirectAfterTherapyHouseholdScopedSave(isSuperAdminContext, householdId, "error=ctype");
  const type = await prisma.therapy_consultation_types.findFirst({
    where: { id, household_id: householdId },
    select: { id: true, is_active: true },
  });
  if (!type || !type.is_active) {
    redirectAfterTherapyHouseholdScopedSave(isSuperAdminContext, householdId, "error=ctype");
  }

  const usageCount = await prisma.therapy_consultations.count({
    where: { household_id: householdId, consultation_type_id: id },
  });
  if (usageCount > 0) {
    await prisma.therapy_consultation_types.updateMany({
      where: { id, household_id: householdId },
      data: { is_active: false },
    });
    revalidatePath(`${BASE}/consultations`);
    revalidatePath(`${BASE}/settings`);
    if (isSuperAdminContext) {
      revalidatePath(`${ADMIN_HOUSEHOLDS}/${householdId}/edit`);
    }
    redirectAfterTherapyHouseholdScopedSave(isSuperAdminContext, householdId, "saved=ctype-archived");
  }

  await prisma.therapy_consultation_types.deleteMany({
    where: { id, household_id: householdId },
  });
  revalidatePath(`${BASE}/consultations`);
  revalidatePath(`${BASE}/settings`);
  if (isSuperAdminContext) {
    revalidatePath(`${ADMIN_HOUSEHOLDS}/${householdId}/edit`);
  }
  redirectAfterTherapyHouseholdScopedSave(isSuperAdminContext, householdId, "saved=ctype-removed");
}

function parseScheduledConsultationStart(raw: string): Date | null {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/.exec(raw.trim());
  if (!match) return null;
  return parseTherapyOccurredAtFromForm(match[1], match[2]);
}

function revalidateConsultationSurfaces() {
  revalidatePath(`${BASE}/consultations`);
  revalidatePath(`${BASE}/reports`);
  revalidatePath("/dashboard/calendar");
}

async function actingClinicCalendarUser(): Promise<{ id: string; language: "he" | "en" } | null> {
  const session = await getAuthSession();
  const userId = session?.user?.id;
  if (!userId) return null;
  const user = await prisma.users.findFirst({
    where: { id: userId, is_active: true },
    select: { ui_language: true },
  });
  return { id: userId, language: user?.ui_language === "he" ? "he" : "en" };
}

function consultationCalendarText(language: "he" | "en") {
  if (language === "he") {
    return { summaryPrefix: "ייעוץ", descriptionPrefix: "סנכרון אוטומטי ממערכת הקליניקה." };
  }
  return { summaryPrefix: "Consultation", descriptionPrefix: "Automatically synced from the clinic app." };
}

const CONSULTATION_CALENDAR_INCLUDE = {
  job: { select: { job_title: true } },
  consultation_type: { select: { name: true, name_he: true } },
  participants: {
    include: {
      client: { select: { first_name: true, last_name: true } },
    },
  },
} satisfies Prisma.therapy_consultationsInclude;

async function syncConsultationToGoogleCalendar(params: {
  householdId: string;
  actingUserId: string;
  actingUserLanguage: "he" | "en";
  consultation: Prisma.therapy_consultationsGetPayload<{ include: typeof CONSULTATION_CALENDAR_INCLUDE }>;
}): Promise<string | null> {
  const googleUser = await getGoogleCalendarUserForSync(params.householdId, params.actingUserId);
  if (!googleUser) return null;

  const row = params.consultation;
  try {
    if (row.status === "cancelled") {
      if (row.google_calendar_event_id) {
        await deleteGoogleCalendarEvent({
          user: googleUser,
          eventId: row.google_calendar_event_id,
        });
        await saveGoogleConsultationSyncSuccess(row.id, null);
      }
      return null;
    }

    if (row.status === "completed" && !row.google_calendar_event_id) return null;

    const duration =
      row.duration_minutes && row.duration_minutes > 0 ? row.duration_minutes : getSystemDefaultSessionMinutes();
    const endAt = new Date(row.occurred_at.getTime() + duration * 60 * 1000);
    const text = consultationCalendarText(params.actingUserLanguage);
    const typeName =
      params.actingUserLanguage === "he" && row.consultation_type.name_he?.trim()
        ? row.consultation_type.name_he.trim()
        : row.consultation_type.name;
    const clientNames = row.participants
      .map((participant) =>
        [participant.client.first_name, participant.client.last_name].filter(Boolean).join(" ").trim(),
      )
      .filter(Boolean)
      .join(", ");
    const roleLabel = params.actingUserLanguage === "he" ? "תפקיד" : "Role";
    const clientLabel = params.actingUserLanguage === "he" ? "לקוח" : "Client";
    const description = [
      text.descriptionPrefix,
      `${roleLabel}: ${row.job.job_title}`,
      clientNames ? `${clientLabel}: ${clientNames}` : null,
    ]
      .filter(Boolean)
      .join("\n");

    const eventId = await upsertGoogleCalendarEvent({
      user: googleUser,
      existingEventId: row.google_calendar_event_id,
      summary: `${text.summaryPrefix}: ${typeName}`,
      description,
      startIsoUtc: row.occurred_at.toISOString(),
      endIsoUtc: endAt.toISOString(),
    });
    await saveGoogleConsultationSyncSuccess(row.id, eventId);
    return null;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Google Calendar sync failed";
    await saveGoogleConsultationSyncFailure(row.id, message);
    return message;
  }
}

async function syncConsultationCalendarById(householdId: string, consultationId: string) {
  const actor = await actingClinicCalendarUser();
  if (!actor) return;
  const consultation = await prisma.therapy_consultations.findFirst({
    where: { id: consultationId, household_id: householdId },
    include: CONSULTATION_CALENDAR_INCLUDE,
  });
  if (!consultation) return;
  if (consultation.status === "completed" && !consultation.google_calendar_event_id) return;
  await syncConsultationToGoogleCalendar({
    householdId,
    actingUserId: actor.id,
    actingUserLanguage: actor.language,
    consultation,
  });
}

async function deleteConsultationGoogleEvent(householdId: string, eventId: string | null) {
  if (!eventId) return;
  const actor = await actingClinicCalendarUser();
  if (!actor) return;
  const googleUser = await getGoogleCalendarUserForSync(householdId, actor.id);
  if (!googleUser) return;
  try {
    await deleteGoogleCalendarEvent({ user: googleUser, eventId });
  } catch {
    // The consultation row is still removed if Google is unreachable.
  }
}

// --- Consultations (meetings) ---

export async function createTherapyConsultation(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const userFm = await getCurrentUserFamilyMemberId(householdId);
  const fallbackSuccess = `${BASE}/consultations?created=1`;
  const fallbackError = `${BASE}/consultations`;
  const job_id = (formData.get("job_id") as string)?.trim() || "";
  const program_id_raw = (formData.get("program_id") as string)?.trim() || "";
  const consultation_type_id = (formData.get("consultation_type_id") as string)?.trim() || "";
  const occurred_at_raw = (formData.get("occurred_at") as string)?.trim() || "";
  if (!job_id || !consultation_type_id || !occurred_at_raw) {
    redirectPrivateClinicScoped(formData, "error", fallbackError, "missing");
  }
  if (!(await assertJobForCurrentUserScope(householdId, userFm, job_id))) {
    redirectPrivateClinicScoped(formData, "error", fallbackError, "job");
  }
  if (!(await assertConsultationType(householdId, consultation_type_id))) {
    redirectPrivateClinicScoped(formData, "error", fallbackError, "type");
  }
  const program_id: string | null = program_id_raw || null;
  if (program_id) {
    const prog = await assertProgram(householdId, program_id);
    if (!prog || prog.job_id !== job_id) redirectPrivateClinicScoped(formData, "error", fallbackError, "program");
  }

  const occurred_at = parseTherapyOccurredAtDatetimeLocal(occurred_at_raw);
  if (!occurred_at) redirectPrivateClinicScoped(formData, "error", fallbackError, "date");

  const amountStr = parseMoney((formData.get("amount") as string) || null);
  const linked_transaction_id = await resolveTransactionLink(
    householdId,
    formData.get("linked_transaction_id") as string,
  );
  const additionalParticipantIds = parseUniqueIds(formData.getAll("additional_participant_ids"));
  for (const participantId of additionalParticipantIds) {
    if (!(await assertClientForCurrentUserScope(householdId, userFm, participantId))) {
      redirectPrivateClinicScoped(formData, "error", fallbackError, "client");
    }
  }
  if (!(await assertClientsCoverConsultationDate(householdId, additionalParticipantIds, occurred_at_raw))) {
    redirectPrivateClinicScoped(formData, "error", fallbackError, "client-dates");
  }

  const consultationId = crypto.randomUUID();
  await prisma.$transaction(async (tx) => {
    await tx.therapy_consultations.create({
      data: {
        id: consultationId,
        household_id: householdId,
        job_id,
        program_id,
        consultation_type_id,
        occurred_at,
        amount: amountStr,
        currency: (formData.get("currency") as string)?.trim() || "ILS",
        income_amount: amountStr,
        income_currency: (formData.get("currency") as string)?.trim() || "ILS",
        cost_amount: null,
        cost_currency: (formData.get("currency") as string)?.trim() || "ILS",
        notes: (formData.get("notes") as string)?.trim() || null,
        linked_transaction_id,
        linked_income_transaction_id: linked_transaction_id,
        linked_cost_transaction_id: null,
        status: "completed",
      },
    });
    for (const clientId of additionalParticipantIds) {
      await tx.therapy_consultation_participants.create({
        data: {
          id: crypto.randomUUID(),
          household_id: householdId,
          consultation_id: consultationId,
          client_id: clientId,
        },
      });
    }
  });

  await logClinicUsage("consultations", "create", {
    resourceType: "consultation",
    resourceId: consultationId,
  });
  revalidateConsultationSurfaces();
  redirectPrivateClinicScoped(formData, "success", fallbackSuccess);
}

export async function scheduleTherapyConsultation(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const userFm = await getCurrentUserFamilyMemberId(householdId);
  const fallbackSuccess = `${BASE}/consultations?created=1`;
  const fallbackError = `${BASE}/consultations`;
  const job_id = (formData.get("job_id") as string)?.trim() || "";
  const program_id_raw = (formData.get("program_id") as string)?.trim() || "";
  const consultation_type_id = (formData.get("consultation_type_id") as string)?.trim() || "";
  const occurred_at_raw = (formData.get("occurred_at") as string)?.trim() || "";
  if (!job_id || !consultation_type_id || !occurred_at_raw) {
    redirectPrivateClinicScoped(formData, "error", fallbackError, "missing");
  }
  if (!(await assertJobForCurrentUserScope(householdId, userFm, job_id))) {
    redirectPrivateClinicScoped(formData, "error", fallbackError, "job");
  }
  if (!(await assertConsultationType(householdId, consultation_type_id))) {
    redirectPrivateClinicScoped(formData, "error", fallbackError, "type");
  }
  const program_id: string | null = program_id_raw || null;
  if (program_id) {
    const prog = await assertProgram(householdId, program_id);
    if (!prog || prog.job_id !== job_id) redirectPrivateClinicScoped(formData, "error", fallbackError, "program");
  }

  const occurred_at = parseScheduledConsultationStart(occurred_at_raw);
  if (!occurred_at) redirectPrivateClinicScoped(formData, "error", fallbackError, "date");

  const submittedDuration = parsePositiveInt((formData.get("duration_minutes") as string | null) ?? null);
  const duration_minutes =
    submittedDuration ??
    (await resolveAppointmentDurationMinutes({
      householdId,
      clientId: null,
      jobId: job_id,
      programId: program_id,
      appointmentDurationMinutes: null,
    }));
  if (!duration_minutes) redirectPrivateClinicScoped(formData, "error", fallbackError, "missing");

  const additionalParticipantIds = parseUniqueIds(formData.getAll("additional_participant_ids"));
  for (const participantId of additionalParticipantIds) {
    if (!(await assertClientForCurrentUserScope(householdId, userFm, participantId))) {
      redirectPrivateClinicScoped(formData, "error", fallbackError, "client");
    }
  }
  if (!(await assertClientsCoverConsultationDate(householdId, additionalParticipantIds, occurred_at_raw))) {
    redirectPrivateClinicScoped(formData, "error", fallbackError, "client-dates");
  }

  const consultationId = crypto.randomUUID();
  await prisma.$transaction(async (tx) => {
    await tx.therapy_consultations.create({
      data: {
        id: consultationId,
        household_id: householdId,
        job_id,
        program_id,
        consultation_type_id,
        occurred_at,
        amount: null,
        currency: "ILS",
        income_amount: null,
        income_currency: "ILS",
        cost_amount: null,
        cost_currency: "ILS",
        notes: (formData.get("notes") as string)?.trim() || null,
        status: "scheduled",
        duration_minutes,
      },
    });
    for (const clientId of additionalParticipantIds) {
      await tx.therapy_consultation_participants.create({
        data: {
          id: crypto.randomUUID(),
          household_id: householdId,
          consultation_id: consultationId,
          client_id: clientId,
        },
      });
    }
  });

  await syncConsultationCalendarById(householdId, consultationId);
  await logClinicUsage("consultations", "schedule", {
    resourceType: "consultation",
    resourceId: consultationId,
  });
  revalidateConsultationSurfaces();
  redirectPrivateClinicScoped(formData, "success", fallbackSuccess);
}

export async function rescheduleTherapyConsultation(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const userFm = await getCurrentUserFamilyMemberId(householdId);
  const fallbackSuccess = `${BASE}/consultations?updated=1`;
  const fallbackError = `${BASE}/consultations`;
  const id = (formData.get("id") as string)?.trim() || "";
  const row = await prisma.therapy_consultations.findFirst({
    where: { id, household_id: householdId, status: "scheduled" },
    select: { id: true, job_id: true, program_id: true },
  });
  if (!row) redirectPrivateClinicScoped(formData, "error", fallbackError, "notfound");
  if (!(await assertJobForCurrentUserScope(householdId, userFm, row.job_id))) {
    redirectPrivateClinicScoped(formData, "error", fallbackError, "notfound");
  }

  const occurred_at_raw = (formData.get("occurred_at") as string)?.trim() || "";
  const occurred_at = parseScheduledConsultationStart(occurred_at_raw);
  if (!occurred_at) redirectPrivateClinicScoped(formData, "error", fallbackError, "date");

  const existingParticipants = await prisma.therapy_consultation_participants.findMany({
    where: { household_id: householdId, consultation_id: id },
    select: { client_id: true },
  });
  if (
    !(await assertClientsCoverConsultationDate(
      householdId,
      existingParticipants.map((participant) => participant.client_id),
      occurred_at_raw,
    ))
  ) {
    redirectPrivateClinicScoped(formData, "error", fallbackError, "client-dates");
  }

  const submittedDuration = parsePositiveInt((formData.get("duration_minutes") as string | null) ?? null);
  const duration_minutes =
    submittedDuration ??
    (await resolveAppointmentDurationMinutes({
      householdId,
      clientId: null,
      jobId: row.job_id,
      programId: row.program_id,
      appointmentDurationMinutes: null,
    }));
  if (!duration_minutes) redirectPrivateClinicScoped(formData, "error", fallbackError, "missing");

  await prisma.therapy_consultations.updateMany({
    where: { id, household_id: householdId, status: "scheduled" },
    data: { occurred_at, duration_minutes },
  });
  await syncConsultationCalendarById(householdId, id);
  await logClinicUsage("consultations", "reschedule", {
    resourceType: "consultation",
    resourceId: id,
  });
  revalidateConsultationSurfaces();
  redirectPrivateClinicScoped(formData, "success", fallbackSuccess);
}

export async function cancelTherapyConsultation(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const userFm = await getCurrentUserFamilyMemberId(householdId);
  const fallbackSuccess = `${BASE}/consultations?updated=1`;
  const fallbackError = `${BASE}/consultations`;
  const id = (formData.get("id") as string)?.trim() || "";
  const row = await prisma.therapy_consultations.findFirst({
    where: { id, household_id: householdId, status: "scheduled" },
    select: { id: true, job_id: true },
  });
  if (!row) redirectPrivateClinicScoped(formData, "error", fallbackError, "notfound");
  if (!(await assertJobForCurrentUserScope(householdId, userFm, row.job_id))) {
    redirectPrivateClinicScoped(formData, "error", fallbackError, "notfound");
  }

  await prisma.therapy_consultations.updateMany({
    where: { id, household_id: householdId, status: "scheduled" },
    data: { status: "cancelled" },
  });
  await syncConsultationCalendarById(householdId, id);
  await logClinicUsage("consultations", "cancel", {
    resourceType: "consultation",
    resourceId: id,
  });
  revalidateConsultationSurfaces();
  redirectPrivateClinicScoped(formData, "success", fallbackSuccess);
}

export async function updateTherapyConsultation(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const userFm = await getCurrentUserFamilyMemberId(householdId);
  const fallbackSuccess = `${BASE}/consultations?updated=1`;
  const fallbackError = `${BASE}/consultations`;
  const id = (formData.get("id") as string)?.trim() || "";
  const row = await prisma.therapy_consultations.findFirst({
    where: { id, household_id: householdId },
  });
  if (!row) redirectPrivateClinicScoped(formData, "error", fallbackError, "notfound");
  if (!(await assertJobForCurrentUserScope(householdId, userFm, row.job_id))) {
    redirectPrivateClinicScoped(formData, "error", fallbackError, "notfound");
  }

  const job_id = (formData.get("job_id") as string)?.trim() || "";
  const program_id_raw = (formData.get("program_id") as string)?.trim() || "";
  const consultation_type_id = (formData.get("consultation_type_id") as string)?.trim() || "";
  const occurred_at_raw = (formData.get("occurred_at") as string)?.trim() || "";
  if (!job_id || !consultation_type_id || !occurred_at_raw) {
    redirectPrivateClinicScoped(formData, "error", fallbackError, "missing");
  }
  if (!(await assertJobForCurrentUserScope(householdId, userFm, job_id))) {
    redirectPrivateClinicScoped(formData, "error", fallbackError, "job");
  }
  if (!(await assertConsultationType(householdId, consultation_type_id, row.consultation_type_id))) {
    redirectPrivateClinicScoped(formData, "error", fallbackError, "type");
  }
  const program_id: string | null = program_id_raw || null;
  if (program_id) {
    const prog = await assertProgram(householdId, program_id);
    if (!prog || prog.job_id !== job_id) redirectPrivateClinicScoped(formData, "error", fallbackError, "program");
  }

  const occurred_at = parseTherapyOccurredAtDatetimeLocal(occurred_at_raw);
  if (!occurred_at) redirectPrivateClinicScoped(formData, "error", fallbackError, "date");

  const amountStr = parseMoney((formData.get("amount") as string) || null);
  const linked_transaction_id = await resolveTransactionLink(
    householdId,
    formData.get("linked_transaction_id") as string,
  );
  const additionalParticipantIds = parseUniqueIds(formData.getAll("additional_participant_ids"));
  for (const participantId of additionalParticipantIds) {
    if (!(await assertClientForCurrentUserScope(householdId, userFm, participantId))) {
      redirectPrivateClinicScoped(formData, "error", fallbackError, "client");
    }
  }
  if (!(await assertClientsCoverConsultationDate(householdId, additionalParticipantIds, occurred_at_raw))) {
    redirectPrivateClinicScoped(formData, "error", fallbackError, "client-dates");
  }

  const reporting = (formData.get("report") as string | null) === "1";
  const nextStatus: TherapyConsultationStatus = reporting ? "completed" : row.status;

  await prisma.$transaction(async (tx) => {
    await tx.therapy_consultations.update({
      where: { id },
      data: {
        job_id,
        program_id,
        consultation_type_id,
        occurred_at,
        amount: amountStr ?? null,
        currency: (formData.get("currency") as string)?.trim() || "ILS",
        income_amount: amountStr ?? null,
        income_currency: (formData.get("currency") as string)?.trim() || "ILS",
        cost_amount: null,
        cost_currency: (formData.get("currency") as string)?.trim() || "ILS",
        notes: (formData.get("notes") as string)?.trim() || null,
        linked_transaction_id,
        linked_income_transaction_id: linked_transaction_id,
        linked_cost_transaction_id: null,
        status: nextStatus,
      },
    });
    await tx.therapy_consultation_participants.deleteMany({
      where: { household_id: householdId, consultation_id: id },
    });
    for (const clientId of additionalParticipantIds) {
      await tx.therapy_consultation_participants.create({
        data: {
          id: crypto.randomUUID(),
          household_id: householdId,
          consultation_id: id,
          client_id: clientId,
        },
      });
    }
  });

  if (reporting) {
    await logClinicUsage("consultations", "report", {
      resourceType: "consultation",
      resourceId: id,
    });
  }
  await syncConsultationCalendarById(householdId, id);
  revalidateConsultationSurfaces();
  redirectPrivateClinicScoped(formData, "success", fallbackSuccess);
}

export async function deleteTherapyConsultation(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const userFm = await getCurrentUserFamilyMemberId(householdId);
  const fallbackSuccess = `${BASE}/consultations?deleted=1`;
  const id = (formData.get("id") as string)?.trim() || "";
  if (!id) return;
  const row = await prisma.therapy_consultations.findFirst({
    where: { id, household_id: householdId },
    select: { job_id: true, google_calendar_event_id: true, status: true },
  });
  if (!row) return;
  if (!(await assertJobForCurrentUserScope(householdId, userFm, row.job_id))) return;
  await deleteConsultationGoogleEvent(householdId, row.google_calendar_event_id);
  await prisma.therapy_consultations.deleteMany({
    where: { id, household_id: householdId },
  });
  revalidateConsultationSurfaces();
  redirectPrivateClinicScoped(formData, "success", fallbackSuccess);
}

// --- Travel ---

export async function createTherapyTravelEntry(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const userFm = await getCurrentUserFamilyMemberId(householdId);
  const fallbackSuccess = `${BASE}/travel?created=1`;
  const fallbackError = `${BASE}/travel`;
  const job_id = (formData.get("job_id") as string)?.trim() || "";
  const treatment_id = (formData.get("treatment_id") as string)?.trim() || "";
  const consultation_id = (formData.get("consultation_id") as string)?.trim() || "";
  const notes = (formData.get("notes") as string)?.trim() || null;
  const amountStr = parseMoney((formData.get("amount") as string) || null);
  const kmStr = parseOptionalKm((formData.get("km") as string) || null);
  const occurredRaw = (formData.get("occurred_at") as string)?.trim() || "";

  if (!job_id) redirectPrivateClinicScoped(formData, "error", fallbackError, "missing");
  if (amountStr == null) redirectPrivateClinicScoped(formData, "error", fallbackError, "amount");
  if (treatment_id && consultation_id) redirectPrivateClinicScoped(formData, "error", fallbackError, "link");
  if (!(await assertJobForCurrentUserScope(householdId, userFm, job_id))) {
    redirectPrivateClinicScoped(formData, "error", fallbackError, "job");
  }

  let treatmentId: string | null = null;
  let consultationIdOut: string | null = null;

  if (treatment_id) {
    const t = await assertTreatmentForHousehold(householdId, treatment_id);
    if (!t) redirectPrivateClinicScoped(formData, "error", fallbackError, "treatment");
    if (t.job_id !== job_id) redirectPrivateClinicScoped(formData, "error", fallbackError, "job");
    treatmentId = t.id;
  }

  if (consultation_id) {
    const c = await assertConsultationForHousehold(householdId, consultation_id);
    if (!c) redirectPrivateClinicScoped(formData, "error", fallbackError, "consultation");
    if (c.job_id !== job_id) redirectPrivateClinicScoped(formData, "error", fallbackError, "job");
    consultationIdOut = c.id;
  }

  const occurred_at = occurredRaw ? parseTherapyOccurredAtDatetimeLocal(occurredRaw) : null;
  if (occurredRaw && !occurred_at) {
    redirectPrivateClinicScoped(formData, "error", fallbackError, "date");
  }

  const linked_transaction_id = await resolveTransactionLink(
    householdId,
    formData.get("linked_transaction_id") as string,
  );

  await prisma.therapy_travel_entries.create({
    data: {
      id: crypto.randomUUID(),
      household_id: householdId,
      job_id: job_id,
      treatment_id: treatmentId,
      consultation_id: consultationIdOut,
      occurred_at,
      notes,
      amount: amountStr,
      km: kmStr,
      currency: (formData.get("currency") as string)?.trim() || "ILS",
      linked_transaction_id,
    },
  });

  revalidatePath(`${BASE}/travel`);
  redirectPrivateClinicScoped(formData, "success", fallbackSuccess);
}

export async function updateTherapyTravelEntry(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const userFm = await getCurrentUserFamilyMemberId(householdId);
  const id = (formData.get("id") as string)?.trim() || "";
  const row = await prisma.therapy_travel_entries.findFirst({
    where: { id, household_id: householdId },
    include: { treatment: { select: { job_id: true } }, consultation: { select: { job_id: true } } },
  });
  if (!row) redirect(`${BASE}/travel?error=notfound`);
  const priorJobId = row.job_id ?? row.treatment?.job_id ?? row.consultation?.job_id ?? null;
  if (priorJobId && !(await assertJobForCurrentUserScope(householdId, userFm, priorJobId))) {
    redirect(`${BASE}/travel?error=notfound`);
  }

  const job_id = (formData.get("job_id") as string)?.trim() || "";
  const treatment_id = (formData.get("treatment_id") as string)?.trim() || "";
  const consultation_id = (formData.get("consultation_id") as string)?.trim() || "";

  if (!job_id) redirect(`${BASE}/travel?error=missing`);
  const amountStr = parseMoney((formData.get("amount") as string) || null);
  if (amountStr == null) redirect(`${BASE}/travel?error=amount`);
  if (treatment_id && consultation_id) redirect(`${BASE}/travel?error=link`);
  if (!(await assertJobForCurrentUserScope(householdId, userFm, job_id))) redirect(`${BASE}/travel?error=job`);

  let treatmentId: string | null = null;
  let consultationIdOut: string | null = null;

  if (treatment_id) {
    const t = await assertTreatmentForHousehold(householdId, treatment_id);
    if (!t) redirect(`${BASE}/travel?error=treatment`);
    if (t.job_id !== job_id) redirect(`${BASE}/travel?error=job`);
    treatmentId = t.id;
  }

  if (consultation_id) {
    const c = await assertConsultationForHousehold(householdId, consultation_id);
    if (!c) redirect(`${BASE}/travel?error=consultation`);
    if (c.job_id !== job_id) redirect(`${BASE}/travel?error=job`);
    consultationIdOut = c.id;
  }

  const occurredRaw = (formData.get("occurred_at") as string)?.trim() || "";
  const occurred_at = occurredRaw ? parseTherapyOccurredAtDatetimeLocal(occurredRaw) : null;
  if (occurredRaw && !occurred_at) {
    redirect(`${BASE}/travel?error=date`);
  }

  const kmStr = parseOptionalKm((formData.get("km") as string) || null);
  const linked_transaction_id = await resolveTransactionLink(
    householdId,
    formData.get("linked_transaction_id") as string,
  );

  await prisma.therapy_travel_entries.update({
    where: { id },
    data: {
      job_id: job_id,
      treatment_id: treatmentId,
      consultation_id: consultationIdOut,
      occurred_at,
      notes: (formData.get("notes") as string)?.trim() || null,
      amount: amountStr,
      km: kmStr,
      currency: (formData.get("currency") as string)?.trim() || "ILS",
      linked_transaction_id,
    },
  });

  revalidatePath(`${BASE}/travel`);
  redirect(`${BASE}/travel?updated=1`);
}

export async function deleteTherapyTravelEntry(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const userFm = await getCurrentUserFamilyMemberId(householdId);
  const id = (formData.get("id") as string)?.trim() || "";
  if (!id) return;
  const row = await prisma.therapy_travel_entries.findFirst({
    where: { id, household_id: householdId },
    include: { treatment: { select: { job_id: true } }, consultation: { select: { job_id: true } } },
  });
  if (!row) return;
  const priorJobId = row.job_id ?? row.treatment?.job_id ?? row.consultation?.job_id ?? null;
  if (priorJobId && !(await assertJobForCurrentUserScope(householdId, userFm, priorJobId))) return;
  await prisma.therapy_travel_entries.deleteMany({
    where: { id, household_id: householdId },
  });
  revalidatePath(`${BASE}/travel`);
  redirect(`${BASE}/travel?updated=1`);
}

// --- Petrol: minimal vehicle CRUD (no full Cars module) ---

export async function createPrivateClinicPetrolVehicle(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const redirectOnError =
    (formData.get("redirect_on_error") as string)?.trim() || `${BASE}/petrol`;
  const maker = (formData.get("maker") as string)?.trim();
  const model = (formData.get("model") as string)?.trim();
  const custom_name = (formData.get("custom_name") as string)?.trim() || null;
  const plate_number = (formData.get("plate_number") as string)?.trim() || null;
  if (!maker || !model) {
    const sep = redirectOnError.includes("?") ? "&" : "?";
    redirect(
      `${redirectOnError}${sep}error=${encodeURIComponent("Maker and model are required.")}`,
    );
  }

  const car = await prisma.cars.create({
    data: {
      id: crypto.randomUUID(),
      household_id: householdId,
      maker,
      model,
      custom_name,
      plate_number,
    },
  });

  revalidatePath(`${BASE}/petrol`);
  revalidatePath("/dashboard/cars");
  revalidatePath("/");
  redirect(`${BASE}/petrol?carId=${encodeURIComponent(car.id)}&vehicleSaved=1`);
}

export async function updatePrivateClinicPetrolVehicle(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const car_id = (formData.get("car_id") as string)?.trim() || "";
  if (!car_id || !(await validateCarInHousehold(householdId, car_id))) {
    redirect(`${BASE}/petrol?error=${encodeURIComponent("Invalid vehicle.")}`);
  }

  const maker = (formData.get("maker") as string)?.trim();
  const model = (formData.get("model") as string)?.trim();
  const custom_name = (formData.get("custom_name") as string)?.trim() || null;
  const plate_number = (formData.get("plate_number") as string)?.trim() || null;
  if (!maker || !model) {
    redirect(
      `${BASE}/petrol?carId=${encodeURIComponent(car_id)}&error=${encodeURIComponent("Maker and model are required.")}`,
    );
  }

  await prisma.cars.update({
    where: { id: car_id, household_id: householdId },
    data: { maker, model, custom_name, plate_number },
  });

  revalidatePath(`${BASE}/petrol`);
  revalidatePath("/dashboard/cars");
  revalidatePath("/");
  redirect(`${BASE}/petrol?carId=${encodeURIComponent(car_id)}&vehicleUpdated=1`);
}

export async function deletePrivateClinicPetrolVehicle(formData: FormData) {
  const householdId = await householdIdOrRedirect();
  const car_id = (formData.get("car_id") as string)?.trim() || "";
  if (!car_id || !(await validateCarInHousehold(householdId, car_id))) {
    redirect(`${BASE}/petrol?error=${encodeURIComponent("Invalid vehicle.")}`);
  }

  await prisma.cars.update({
    where: { id: car_id, household_id: householdId },
    data: { is_active: false },
  });

  revalidatePath(`${BASE}/petrol`);
  revalidatePath("/dashboard/cars");
  revalidatePath("/");
  redirect(`${BASE}/petrol?vehicleDeleted=1`);
}
