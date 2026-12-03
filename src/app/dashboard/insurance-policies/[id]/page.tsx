import {
  prisma,
  requireHouseholdMember,
  getCurrentHouseholdId,
  getCurrentHouseholdDateDisplayFormat,
  getCurrentObfuscateSensitive,
  getCurrentUiLanguage,
  getHouseholdShowEntityUrlPanels,
} from "@/lib/auth";
import { SensitiveTextInput, SensitiveTextarea } from "@/components/sensitive-fields";
import { maskSensitiveText } from "@/lib/privacy-display";
import { EntityUrlsPanel } from "@/components/entity-urls-panel";
import { EntityEventsSection } from "@/components/entity-events-panel";
import { HouseholdDateField } from "@/components/household-date-field";
import { formatHouseholdDate, utcDateToHtmlDateInputValue } from "@/lib/household-date-format";
import {
  getInsurancePolicyTypeLabel,
  INSURANCE_POLICY_TYPE_VALUES,
} from "@/lib/insurance-policy-type-labels";
import {
  CLINIC_INSURANCE_POLICY_TYPES,
  isClinicInsurancePolicyType,
} from "@/lib/private-clinic/constants";
import Link from "next/link";
import { redirect } from "next/navigation";
import { InsurancePolicyFileDeleteButton } from "@/components/insurance-policy-file-delete";
import { InsurancePolicyFileUpload } from "@/components/insurance-policy-file-upload";
import { ProxiedFileOpenDownloadLinks } from "@/components/file-open-download-links";
import {
  toggleInsurancePolicyActive,
  updateInsurancePolicy,
} from "../actions";
import { UtilityPaymentFields } from "@/app/dashboard/properties/utility-payment-fields";
import { includeById, insurancePaymentMethodValue } from "@/lib/insurance-policy-payment";

export const dynamic = "force-dynamic";

type PageProps = {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{
    updated?: string;
    error?: string;
    urls?: string;
  }>;
};

export default async function EditInsurancePolicyPage({ params, searchParams }: PageProps) {
  await requireHouseholdMember();
  const householdId = await getCurrentHouseholdId();
  if (!householdId) redirect("/");

  const dateDisplayFormat = await getCurrentHouseholdDateDisplayFormat();
  const uiLanguage = await getCurrentUiLanguage();
  const obfuscate = await getCurrentObfuscateSensitive();
  const showEntityUrlPanels = await getHouseholdShowEntityUrlPanels();
  const isHebrew = uiLanguage === "he";
  const lang: "en" | "he" = isHebrew ? "he" : "en";
  const resolvedSearchParams = searchParams ? await searchParams : undefined;

  const { id } = await params;

  const bankAccountSelect = {
    id: true,
    account_name: true,
    bank_name: true,
    account_number: true,
  } as const;
  const creditCardSelect = {
    id: true,
    card_name: true,
    card_last_four: true,
    family_member: { select: { full_name: true } },
  } as const;

  const [policy, cars, familyMembers, bankAccounts, creditCards] = await Promise.all([
    prisma.insurance_policies.findFirst({
      where: { id, household_id: householdId },
      include: {
        car: true,
        family_member: true,
        bank_account: { select: bankAccountSelect },
        credit_card: { select: creditCardSelect },
      },
    }),
    prisma.cars.findMany({
      where: { household_id: householdId, is_active: true },
      orderBy: [{ maker: "asc" }, { model: "asc" }],
    }),
    prisma.family_members.findMany({
      where: { household_id: householdId, is_active: true },
      orderBy: { full_name: "asc" },
    }),
    prisma.bank_accounts.findMany({
      where: { household_id: householdId, is_active: true },
      orderBy: [{ bank_name: "asc" }, { account_name: "asc" }],
      select: bankAccountSelect,
    }),
    prisma.credit_cards.findMany({
      where: { household_id: householdId, is_active: true },
      orderBy: { card_name: "asc" },
      select: creditCardSelect,
    }),
  ]);

  if (!policy) {
    redirect("/dashboard/insurance-policies?error=Policy+not+found");
  }

  const bankAccountsForForm = includeById(bankAccounts, policy.bank_account);
  const creditCardsForForm = includeById(creditCards, policy.credit_card);

  const insuranceEntityUrls =
    !showEntityUrlPanels
      ? []
      : await prisma.entity_urls.findMany({
          where: {
            household_id: householdId,
            entity_kind: "insurance_policy",
            entity_id: id,
          },
          orderBy: [{ sort_order: "asc" }, { created_at: "asc" }],
        });

  const detailPath = `/dashboard/insurance-policies/${id}`;
  const isClinicPolicy = isClinicInsurancePolicyType(policy.policy_type);
  const listBackHref = isClinicPolicy
    ? "/dashboard/private-clinic/clinic-insurance"
    : "/dashboard/insurance-policies";
  const formContext = isClinicPolicy ? "clinic" : "main";
  const policyTypeOptions = isClinicPolicy ? CLINIC_INSURANCE_POLICY_TYPES : INSURANCE_POLICY_TYPE_VALUES;

  return (
    <div className="flex min-h-screen justify-center bg-slate-950 px-4 py-10">
      <div className="w-full max-w-screen-2xl space-y-8 rounded-2xl bg-slate-900 p-8 shadow-xl shadow-slate-950/60 ring-1 ring-slate-700">
        <header className="space-y-3">
          <div>
            <Link
              href={listBackHref}
              className="mb-2 inline-block text-sm text-slate-400 hover:text-slate-200"
            >
              {isClinicPolicy
                ? isHebrew
                  ? "חזרה לביטוח קליניקה →"
                  : "← Back to clinic insurance"
                : isHebrew
                  ? "חזרה לפוליסות ביטוח →"
                  : "← Back to insurance policies"}
            </Link>
            <h1 className="text-2xl font-semibold text-slate-50">
              {isHebrew ? "עריכת פוליסת ביטוח" : "Edit insurance policy"}
            </h1>
            <p className="text-sm text-slate-400">
              {maskSensitiveText(obfuscate, policy.provider_name)} — {maskSensitiveText(obfuscate, policy.policy_name)}
            </p>
            <p className="text-xs text-slate-500">
              {isHebrew ? "תפוגה" : "Expires"}:{" "}
              <span className="text-slate-400">
                {formatHouseholdDate(policy.expiration_date, dateDisplayFormat)}
              </span>
            </p>
          </div>

          {(resolvedSearchParams?.updated ||
            resolvedSearchParams?.error ||
            resolvedSearchParams?.urls === "1") && (
            <div
              className={`flex items-center justify-between rounded-lg border px-3 py-2 text-xs ${
                resolvedSearchParams?.error
                  ? "border-rose-600 bg-rose-950/60 text-rose-100"
                  : "border-emerald-600 bg-emerald-950/40 text-emerald-100"
              }`}
            >
              <span>
                {resolvedSearchParams?.error
                  ? decodeURIComponent(resolvedSearchParams.error.replace(/\+/g, " "))
                  : resolvedSearchParams?.urls === "1"
                    ? isHebrew
                      ? "קישורים עודכנו."
                      : "Links updated."
                    : isHebrew
                      ? "עודכן."
                      : "Updated."}
              </span>
            </div>
          )}
        </header>

        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-medium text-slate-200">{isHebrew ? "פרטים" : "Details"}</h2>
            <form action={toggleInsurancePolicyActive} className="inline">
              <input type="hidden" name="policy_id" value={policy.id} />
              <input type="hidden" name="next_active" value={policy.is_active ? "0" : "1"} />
              <input type="hidden" name="insurance_form_context" value={formContext} />
              <input type="hidden" name="post_save_redirect" value={detailPath} />
              <button type="submit" className="text-sm font-medium text-sky-400 hover:text-sky-300">
                {policy.is_active
                  ? isHebrew
                    ? "השבתת פוליסה"
                    : "Deactivate policy"
                  : isHebrew
                    ? "הפעלת פוליסה"
                    : "Activate policy"}
              </button>
            </form>
          </div>

          <form
            action={updateInsurancePolicy}
            className="grid gap-3 rounded-lg border border-slate-700/80 bg-slate-950/50 p-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
          >
            <input type="hidden" name="insurance_form_context" value={formContext} />
            <input type="hidden" name="policy_id" value={policy.id} />
            <input type="hidden" name="post_save_redirect" value={detailPath} />
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-400">
                {isHebrew ? "סוג ביטוח" : "Policy type"} <span className="text-rose-400">*</span>
              </label>
              <select
                name="policy_type"
                required
                defaultValue={policy.policy_type}
                className="w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100"
              >
                {policyTypeOptions.map((t) => (
                  <option key={t} value={t}>
                    {getInsurancePolicyTypeLabel(t, lang)}
                  </option>
                ))}
              </select>
            </div>
            {isClinicPolicy ? null : (
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-400">
                  {isHebrew ? "רכב (ביטוח רכב בלבד)" : "Car (car only)"}
                </label>
                <select
                  name="car_id"
                  className="w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100"
                  disabled={cars.length === 0}
                  defaultValue={policy.car_id ?? ""}
                >
                  <option value="">{isHebrew ? "ללא" : "None"}</option>
                  {cars.map((car) => (
                    <option key={car.id} value={car.id}>
                      {maskSensitiveText(
                        obfuscate,
                        `${car.maker} ${car.model}${car.plate_number ? ` (${car.plate_number})` : ""}`,
                      )}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-400">
                {isHebrew ? "בן משפחה (אופציונלי)" : "Policy holder (optional)"}
              </label>
              <select
                name="family_member_id"
                defaultValue={policy.family_member_id ?? ""}
                className="w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100"
              >
                <option value="">{isHebrew ? "לא הוגדר" : "Not set"}</option>
                {familyMembers.map((m) => (
                  <option key={m.id} value={m.id}>
                    {maskSensitiveText(obfuscate, m.full_name)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-400">
                {isHebrew ? "סוכן ביטוח" : "Insurance agent"} <span className="text-rose-400">*</span>
              </label>
              <SensitiveTextInput
                obfuscate={obfuscate}
                name="provider_name"
                required
                value={policy.provider_name}
                className="w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-400">
                {isHebrew ? "חברת ביטוח" : "Insurance company"}
              </label>
              <SensitiveTextInput
                obfuscate={obfuscate}
                name="insurance_company"
                maxLength={200}
                value={policy.insurance_company ?? ""}
                className="w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-400">
                {isHebrew ? "שם הפוליסה" : "Policy name"} <span className="text-rose-400">*</span>
              </label>
              <SensitiveTextInput
                obfuscate={obfuscate}
                name="policy_name"
                required
                value={policy.policy_name}
                className="w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-400">
                {isHebrew ? "מספר פוליסה" : "Policy number"}
              </label>
              <SensitiveTextInput
                obfuscate={obfuscate}
                name="policy_number"
                value={policy.policy_number ?? ""}
                className="w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-400">
                {isHebrew ? "טלפון" : "Contact phone"}
              </label>
              <SensitiveTextInput
                obfuscate={obfuscate}
                name="contact_phone"
                type="tel"
                value={policy.contact_phone ?? ""}
                className="w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-400">
                {isHebrew ? "אימייל" : "Contact email"}
              </label>
              <SensitiveTextInput
                obfuscate={obfuscate}
                name="contact_email"
                type="email"
                value={policy.contact_email ?? ""}
                className="w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-slate-400">
                {isHebrew ? "אתר" : "Website"}
              </label>
              <SensitiveTextInput
                obfuscate={obfuscate}
                name="website_url"
                type="url"
                value={policy.website_url ?? ""}
                className="w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100"
              />
            </div>
            <div className="sm:col-span-2 lg:col-span-4">
              <label className="mb-1 block text-xs font-medium text-slate-400">
                {isHebrew ? "הערות" : "Notes"}
              </label>
              <SensitiveTextarea
                obfuscate={obfuscate}
                name="notes"
                rows={4}
                maxLength={16000}
                value={policy.notes ?? ""}
                className="w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-400">
                {isHebrew ? "תאריך התחלה" : "Policy start"} <span className="text-rose-400">*</span>
              </label>
              <HouseholdDateField
                name="policy_start_date"
                required
                defaultIsoYmd={utcDateToHtmlDateInputValue(policy.policy_start_date)}
                className="w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-400">
                {isHebrew ? "תאריך חידוש" : "Renewal / expiration"} <span className="text-rose-400">*</span>
              </label>
              <HouseholdDateField
                name="expiration_date"
                required
                defaultIsoYmd={utcDateToHtmlDateInputValue(policy.expiration_date)}
                className="w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-400">
                {isHebrew ? "פרמיה" : "Premium"} <span className="text-rose-400">*</span>
              </label>
              <SensitiveTextInput
                obfuscate={obfuscate}
                name="premium_paid"
                type="number"
                step="0.01"
                min="0"
                required
                value={policy.premium_paid.toString()}
                className="w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-400">
                {isHebrew ? "מטבע" : "Currency"} <span className="text-rose-400">*</span>
              </label>
              <select
                name="premium_currency"
                required
                defaultValue={policy.premium_currency}
                className="w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100"
              >
                <option value="ILS">ILS</option>
                <option value="USD">USD</option>
                <option value="EUR">EUR</option>
                <option value="GBP">GBP</option>
              </select>
            </div>
            <UtilityPaymentFields
              isHebrew={isHebrew}
              className="grid gap-4 sm:col-span-2 lg:col-span-3 xl:col-span-4 sm:grid-cols-2 lg:grid-cols-4"
              bankMethodLabel={isHebrew ? "העברה בנקאית" : "Bank transfer"}
              creditCardMethodLabel={isHebrew ? "כרטיס אשראי" : "Credit card"}
              defaultPaymentMethod={insurancePaymentMethodValue(policy)}
              defaultBankAccountId={policy.bank_account_id ?? ""}
              defaultCreditCardId={policy.credit_card_id ?? ""}
              defaultPaymentDate={utcDateToHtmlDateInputValue(policy.payment_date)}
              defaultPaymentCount={policy.payment_count?.toString() ?? ""}
              showPaymentDate
              showPaymentCount
              bankAccounts={bankAccountsForForm.map((account) => ({
                ...account,
                account_name: maskSensitiveText(obfuscate, account.account_name),
                bank_name: maskSensitiveText(obfuscate, account.bank_name),
              }))}
              creditCards={creditCardsForForm}
            />
            <div className="flex items-end sm:col-span-2 lg:col-span-3 xl:col-span-1">
              <button
                type="submit"
                className="rounded-lg bg-sky-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-sky-400"
              >
                {isHebrew ? "שמירה" : "Save changes"}
              </button>
            </div>
          </form>
          {isClinicPolicy ? null : (
            <p className="text-xs text-slate-500">
              {isHebrew
                ? "לביטוח רכב יש לבחור סוג «רכב» ורכב. לשאר הסוגים השאירו את שדה הרכב ריק."
                : 'For car insurance, choose type "Car" and select a vehicle. For other types, leave Car as "None".'}
            </p>
          )}
        </section>

        <section className="space-y-3 rounded-lg border border-slate-700/80 bg-slate-950/40 p-4">
          <h2 className="text-lg font-medium text-slate-200">
            {isHebrew ? "קובץ פוליסה" : "Policy document"}
          </h2>
          <p className="text-xs text-slate-500">
            {isHebrew
              ? "העלאת PDF או תמונה (עד 15MB). העלאה חדשה מחליפה את הקודם."
              : "Upload a PDF or image (max 15 MB). Uploading replaces any existing file."}
          </p>
          {policy.policy_storage_key ? (
            <div className="space-y-2">
              <p className="text-sm text-slate-300">
                {policy.policy_file_name ?? (isHebrew ? "קובץ מצורף" : "Attached file")}
              </p>
              <ProxiedFileOpenDownloadLinks
                downloadApiPath={`/api/insurance-policies/${id}/download`}
                downloadFileName={policy.policy_file_name ?? undefined}
              />
              <div className="flex flex-wrap items-start gap-4 pt-1">
                <InsurancePolicyFileUpload
                  policyId={id}
                  hasFile
                  labels={
                    isHebrew
                      ? {
                          upload: "העלאה",
                          uploading: "מעלה…",
                          replace: "החלפה באחסון",
                          chooseFile: "בחרו קובץ תחילה.",
                          error: "ההעלאה נכשלה",
                          done: "ההעלאה הושלמה.",
                        }
                      : {
                          upload: "Upload",
                          uploading: "Uploading…",
                          replace: "Upload and replace",
                          chooseFile: "Choose a file first.",
                          error: "Upload failed",
                          done: "Upload complete.",
                        }
                  }
                />
                <InsurancePolicyFileDeleteButton
                  policyId={id}
                  labels={
                    isHebrew
                      ? {
                          confirm: "להסיר את הקובץ מהאפליקציה ולמחוק מהאחסון? לא ניתן לבטל.",
                          busy: "מסיר…",
                          remove: "מחיקת קובץ",
                          error: "המחיקה נכשלה",
                        }
                      : {
                          confirm:
                            "Remove this file from the app and delete it from storage? This cannot be undone.",
                          busy: "Removing…",
                          remove: "Delete file",
                          error: "Remove failed",
                        }
                  }
                />
              </div>
            </div>
          ) : (
            <InsurancePolicyFileUpload
              policyId={id}
              labels={
                isHebrew
                  ? {
                      upload: "העלאה",
                      uploading: "מעלה…",
                      replace: "החלפה",
                      chooseFile: "בחרו קובץ תחילה.",
                      error: "ההעלאה נכשלה",
                      done: "ההעלאה הושלמה.",
                    }
                  : {
                      upload: "Upload",
                      uploading: "Uploading…",
                      replace: "Replace",
                      chooseFile: "Choose a file first.",
                      error: "Upload failed",
                      done: "Upload complete.",
                    }
              }
            />
          )}
        </section>

        {showEntityUrlPanels ? (
          <section>
            <EntityUrlsPanel
              entityKind="insurance_policy"
              entityId={id}
              redirectTo={detailPath}
              urls={insuranceEntityUrls}
              isHebrew={isHebrew}
              addLinkHref={`${detailPath}/links/new`}
            />
          </section>
        ) : null}
        <EntityEventsSection entityKind="insurance_policy" entityId={id} />
      </div>
    </div>
  );
}
