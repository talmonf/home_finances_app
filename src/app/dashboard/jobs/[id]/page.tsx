import {
  prisma,
  requireHouseholdMember,
  getCurrentHouseholdId,
  getCurrentHouseholdDateDisplayFormat,
  getCurrentUiLanguage,
  getCurrentObfuscateSensitive,
} from "@/lib/auth";
import { HouseholdDateField } from "@/components/household-date-field";
import { formatHouseholdDate, formatHouseholdDateUtcWithTime, utcDateToHtmlDateInputValue } from "@/lib/household-date-format";
import { formatJobDisplayLabel } from "@/lib/job-label";
import { formatCreditCardOptionLabel } from "@/lib/credit-card-label";
import { maskSensitiveAmount, maskSensitiveText } from "@/lib/privacy-display";
import { SensitiveTextInput, SensitiveTextarea } from "@/components/sensitive-fields";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import {
  createJobBenefit,
  createJobPayrollEntry,
  deleteJobBenefit,
  deleteJobDocument,
  deleteJobPayrollEntry,
  updateJob,
} from "../actions";
import { ConfirmDeleteForm } from "@/components/confirm-delete";
import { DashboardAddButton } from "@/components/dashboard-add-button";
import { DashboardModal } from "@/components/dashboard-modal";
import { EntityEventsSection } from "@/components/entity-events-panel";
import { ProxiedFileOpenDownloadLinks } from "@/components/file-open-download-links";
import JobDocumentUpload from "./JobDocumentUpload";

export const dynamic = "force-dynamic";

type PageProps = {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ error?: string; modal?: string }>;
};

export default async function JobDetailsPage({ params, searchParams }: PageProps) {
  await requireHouseholdMember();
  const householdId = await getCurrentHouseholdId();
  if (!householdId) redirect("/");
  const dateDisplayFormat = await getCurrentHouseholdDateDisplayFormat();
  const uiLanguage = await getCurrentUiLanguage();
  const obfuscate = await getCurrentObfuscateSensitive();
  const isHebrew = uiLanguage === "he";
  const { id } = await params;
  const resolved = searchParams ? await searchParams : undefined;
  const childModal =
    resolved?.modal === "benefit-new" || resolved?.modal === "payroll-new" ? resolved.modal : null;
  const errorMessage = resolved?.error
    ? decodeURIComponent(resolved.error.replace(/\+/g, " "))
    : null;

  const [job, familyMembers, benefits, payrollEntries, documents, bankAccounts, creditCards] = await Promise.all([
    prisma.jobs.findFirst({
      where: { id, household_id: householdId },
      include: {
        family_member: true,
        linked_bank_account: true,
        linked_credit_card: { include: { family_member: { select: { full_name: true } } } },
      },
    }),
    prisma.family_members.findMany({
      where: { household_id: householdId, is_active: true },
      orderBy: { full_name: "asc" },
    }),
    prisma.job_benefits.findMany({
      where: { household_id: householdId, job_id: id },
      orderBy: { created_at: "desc" },
    }),
    prisma.job_payroll_entries.findMany({
      where: { household_id: householdId, job_id: id },
      orderBy: [{ effective_date: "desc" }, { created_at: "desc" }],
    }),
    prisma.job_documents.findMany({
      where: { household_id: householdId, job_id: id },
      orderBy: { uploaded_at: "desc" },
    }),
    prisma.bank_accounts.findMany({
      where: { household_id: householdId, is_active: true },
      orderBy: [{ bank_name: "asc" }, { account_name: "asc" }],
    }),
    prisma.credit_cards.findMany({
      where: { household_id: householdId, is_active: true },
      include: { family_member: { select: { full_name: true } } },
      orderBy: [{ issuer_name: "asc" }, { card_name: "asc" }],
    }),
  ]);

  if (!job) notFound();

  return (
    <div className="flex min-h-screen justify-center bg-slate-950 px-4 py-10">
      <div className="w-full max-w-screen-2xl space-y-6 rounded-2xl bg-slate-900 p-8 shadow-xl shadow-slate-950/60 ring-1 ring-slate-700">
        <header className="space-y-2">
          <Link href="/dashboard/jobs" className="inline-block text-sm text-slate-400 hover:text-slate-200">
            {isHebrew ? "חזרה למשרות →" : "← Back to jobs"}
          </Link>
          <h1 className="text-2xl font-semibold text-slate-50">
            {maskSensitiveText(obfuscate, formatJobDisplayLabel(job))}
          </h1>
          {errorMessage && !childModal && (
            <div className="rounded-lg border border-rose-600 bg-rose-950/60 px-3 py-2 text-xs text-rose-100">
              {errorMessage}
            </div>
          )}
        </header>

        <section className="space-y-3">
          <h2 className="text-lg font-medium text-slate-200">{isHebrew ? "פרטי משרה" : "Job details"}</h2>
          <form action={updateJob} className="grid gap-3 rounded-xl border border-slate-700 bg-slate-900/60 p-4 md:grid-cols-3">
            <input type="hidden" name="id" value={job.id} />
            <div className="space-y-1">
              <label className="block text-xs text-slate-400">{isHebrew ? "בן משפחה" : "Family member"}</label>
              <select name="family_member_id" defaultValue={job.family_member_id} required className="w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100">
                {familyMembers.map((m) => (
                  <option key={m.id} value={m.id}>
                    {maskSensitiveText(obfuscate, m.full_name)}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <div className="flex items-center gap-1">
                <label className="block text-xs text-slate-300">{isHebrew ? "סוג העסקה" : "Employment type"}</label>
                <span
                  className="inline-flex h-4 w-4 items-center justify-center rounded-full border border-slate-500 text-[10px] text-slate-300"
                  title={
                    isHebrew
                      ? "פרילנסר: התקשרות ישירה מול אדם פרטי. קבלן דרך חברה: ההתקשרות והתשלום דרך חברה רשומה."
                      : "Freelancer: direct contract as an individual. Contractor via company: contract/payment through a registered company."
                  }
                  aria-label={isHebrew ? "עזרה לסוג העסקה" : "Employment type help"}
                >
                  ?
                </span>
              </div>
              <select name="employment_type" defaultValue={job.employment_type} required className="w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100">
                <option value="employee">{isHebrew ? "שכיר" : "Regular employee"}</option>
                <option value="freelancer">{isHebrew ? "פרילנסר" : "Freelancer"}</option>
                <option value="self_employed">{isHebrew ? "עצמאי" : "Self-employed"}</option>
                <option value="contractor_via_company">{isHebrew ? "קבלן דרך חברה" : "Contractor via company"}</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="block text-xs text-slate-400">{isHebrew ? "תפקיד" : "Job title"}</label>
              <SensitiveTextInput
                obfuscate={obfuscate}
                name="job_title"
                value={job.job_title}
                required
                className="w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-xs text-slate-400">{isHebrew ? "תאריך התחלה" : "Start date"}</label>
              <HouseholdDateField name="start_date" required defaultIsoYmd={utcDateToHtmlDateInputValue(job.start_date)} className="w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100" />
            </div>
            <div className="space-y-1">
              <label className="block text-xs text-slate-400">{isHebrew ? "תאריך סיום" : "End date"}</label>
              <HouseholdDateField name="end_date" defaultIsoYmd={utcDateToHtmlDateInputValue(job.end_date)} className="w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100" />
            </div>
            <label className="flex items-center gap-2 text-sm text-slate-300">
              <input type="checkbox" name="is_active" defaultChecked={job.is_active} />
              {isHebrew ? "פעיל" : "Active"}
            </label>
            <label className="flex flex-col gap-1 text-sm text-slate-300 md:col-span-2">
              <span className="flex items-center gap-2">
                <input type="checkbox" name="is_private_clinic" defaultChecked={job.is_private_clinic} />
                {isHebrew ? "כלול במודול הקליניקה" : "Include in Clinic module"}
              </span>
              <span className="text-xs font-normal text-slate-500">
                {isHebrew
                  ? "משפיע על הופעה ברשימות ובטפסים של הקליניקה, ועל התנהגות ייבוא קבלות (לקוח מול ארגון)."
                  : "Controls visibility in Clinic lists/forms and receipt-import behavior (client vs organization)."}
              </span>
            </label>
            <div className="space-y-1">
              <label className="block text-xs text-slate-400">{isHebrew ? "מעסיק (אופציונלי)" : "Employer (optional)"}</label>
              <SensitiveTextInput
                obfuscate={obfuscate}
                name="employer_name"
                value={job.employer_name ?? ""}
                className="w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-xs text-slate-400">{isHebrew ? "מספר מס מעסיק (אופציונלי)" : "Employer tax number (optional)"}</label>
              <SensitiveTextInput
                obfuscate={obfuscate}
                name="employer_tax_number"
                value={job.employer_tax_number ?? ""}
                className="w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-xs text-slate-400">{isHebrew ? "כתובת מעסיק (אופציונלי)" : "Employer address (optional)"}</label>
              <SensitiveTextInput
                obfuscate={obfuscate}
                name="employer_address"
                value={job.employer_address ?? ""}
                className="w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100"
              />
            </div>
            <div className="space-y-1 md:col-span-3">
              <label className="block text-xs text-slate-400">{isHebrew ? "הערות" : "Notes"}</label>
              <SensitiveTextarea
                obfuscate={obfuscate}
                name="notes"
                value={job.notes ?? ""}
                className="w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100"
              />
            </div>
            <div className="space-y-1 md:col-span-3">
              <label className="block text-xs text-slate-400">
                {isHebrew ? "חשבון בנק מקושר (אופציונלי)" : "Linked bank account (optional)"}
              </label>
              <select
                name="bank_account_id"
                defaultValue={job.bank_account_id ?? ""}
                className="w-full max-w-xl rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100"
              >
                <option value="">{isHebrew ? "ללא" : "None"}</option>
                {bankAccounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {maskSensitiveText(
                      obfuscate,
                      `${a.bank_name} — ${a.account_name}${a.account_number ? ` (${a.account_number})` : ""}`,
                    )}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1 md:col-span-3">
              <label className="block text-xs text-slate-400">
                {isHebrew ? "כרטיס אשראי מקושר (אופציונלי)" : "Linked credit card (optional)"}
              </label>
              <select
                name="credit_card_id"
                defaultValue={job.credit_card_id ?? ""}
                className="w-full max-w-xl rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100"
              >
                <option value="">{isHebrew ? "ללא" : "None"}</option>
                {creditCards.map((card) => (
                  <option key={card.id} value={card.id}>
                    {maskSensitiveText(
                      obfuscate,
                      formatCreditCardOptionLabel(card),
                    )}
                  </option>
                ))}
              </select>
            </div>
            <button type="submit" className="w-fit rounded-lg bg-sky-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-sky-400">
              {isHebrew ? "שמירת משרה" : "Save job"}
            </button>
          </form>
        </section>

        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-medium text-slate-200">{isHebrew ? "הטבות" : "Benefits"}</h2>
            <DashboardAddButton
              href={`/dashboard/jobs/${job.id}?modal=benefit-new`}
              label={isHebrew ? "הוספת הטבה" : "Add benefit"}
            />
          </div>
          {benefits.length === 0 ? (
            <p className="text-sm text-slate-400">{isHebrew ? "אין הטבות עדיין." : "No benefits yet."}</p>
          ) : null}
          {childModal === "benefit-new" ? (
            <DashboardModal
              title={isHebrew ? "הוספת הטבה" : "Add benefit"}
              closeHref={`/dashboard/jobs/${job.id}`}
              closeLabel={isHebrew ? "ביטול" : "Cancel"}
            >
              {errorMessage ? (
                <div className="mb-4 rounded-lg border border-rose-600 bg-rose-950/60 px-3 py-2 text-xs text-rose-100">
                  {errorMessage}
                </div>
              ) : null}
          <form action={createJobBenefit} className="grid gap-3 rounded-xl border border-slate-700 bg-slate-900/60 p-4 md:grid-cols-3">
            <input type="hidden" name="job_id" value={job.id} />
            <input name="benefit_type" required placeholder="Benefit type (e.g. pension)" className="rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100" />
            <input name="transfer_destination" placeholder="Transferred to (destination)" className="rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100" />
            <input name="provider_name" placeholder="Provider / insurance company" className="rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100" />
            <input name="policy_number" placeholder="Policy number" className="rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100" />
            <input name="terms" placeholder="Terms (optional)" className="rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100" />
            <input name="notes" placeholder="Notes (optional)" className="rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100" />
            <button type="submit" className="w-fit rounded-lg bg-sky-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-sky-400">
              {isHebrew ? "הוספת הטבה" : "Add benefit"}
            </button>
          </form>
            </DashboardModal>
          ) : null}
          {benefits.length > 0 && (
            <div className="overflow-x-auto rounded-xl border border-slate-700">
              <table className="w-full text-left text-sm">
                <thead><tr className="border-b border-slate-700 bg-slate-800/80"><th className="px-3 py-2 text-slate-300">Type</th><th className="px-3 py-2 text-slate-300">Destination</th><th className="px-3 py-2 text-slate-300">Provider</th><th className="px-3 py-2 text-slate-300">Policy</th><th className="px-3 py-2 text-slate-300">Terms</th><th className="px-3 py-2 text-slate-300">Notes</th><th className="px-3 py-2 text-slate-300">Action</th></tr></thead>
                <tbody>
                  {benefits.map((b) => (
                    <tr key={b.id} className="border-b border-slate-700/80">
                      <td className="px-3 py-2 text-slate-100">
                        {maskSensitiveText(obfuscate, b.benefit_type)}
                      </td>
                      <td className="px-3 py-2 text-slate-300">
                        {maskSensitiveText(obfuscate, b.transfer_destination) || "—"}
                      </td>
                      <td className="px-3 py-2 text-slate-300">
                        {maskSensitiveText(obfuscate, b.provider_name) || "—"}
                      </td>
                      <td className="px-3 py-2 text-slate-300">
                        {maskSensitiveText(obfuscate, b.policy_number) || "—"}
                      </td>
                      <td className="px-3 py-2 text-slate-300">
                        {maskSensitiveText(obfuscate, b.terms) || "—"}
                      </td>
                      <td className="px-3 py-2 text-slate-300">
                        {maskSensitiveText(obfuscate, b.notes) || "—"}
                      </td>
                      <td className="px-3 py-2"><ConfirmDeleteForm action={deleteJobBenefit.bind(null, b.id, job.id)}><button type="submit" className="text-xs text-rose-400 hover:text-rose-300">{isHebrew ? "מחיקה" : "Delete"}</button></ConfirmDeleteForm></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-medium text-slate-200">{isHebrew ? "רשומות שכר" : "Payroll entries"}</h2>
            <DashboardAddButton
              href={`/dashboard/jobs/${job.id}?modal=payroll-new`}
              label={isHebrew ? "הוספת רשומת שכר" : "Add payroll entry"}
            />
          </div>
          {payrollEntries.length === 0 ? (
            <p className="text-sm text-slate-400">{isHebrew ? "אין רשומות שכר עדיין." : "No payroll entries yet."}</p>
          ) : null}
          {childModal === "payroll-new" ? (
            <DashboardModal
              title={isHebrew ? "הוספת רשומת שכר" : "Add payroll entry"}
              closeHref={`/dashboard/jobs/${job.id}`}
              closeLabel={isHebrew ? "ביטול" : "Cancel"}
            >
              {errorMessage ? (
                <div className="mb-4 rounded-lg border border-rose-600 bg-rose-950/60 px-3 py-2 text-xs text-rose-100">
                  {errorMessage}
                </div>
              ) : null}
          <form action={createJobPayrollEntry} className="grid gap-3 rounded-xl border border-slate-700 bg-slate-900/60 p-4 md:grid-cols-3">
            <input type="hidden" name="job_id" value={job.id} />
            <HouseholdDateField name="effective_date" required className="rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100" />
            <HouseholdDateField name="pay_period_start" className="rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100" />
            <HouseholdDateField name="pay_period_end" className="rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100" />
            <select name="period_type" defaultValue="monthly" className="rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100">
              <option value="monthly">Monthly</option>
              <option value="biweekly">Biweekly</option>
              <option value="weekly">Weekly</option>
              <option value="annual">Annual</option>
              <option value="other">Other</option>
            </select>
            <input name="currency" defaultValue="ILS" className="rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100" />
            <input name="gross_amount" type="number" step="0.01" placeholder="Gross amount" className="rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100" />
            <input name="net_amount" type="number" step="0.01" placeholder="Net amount" className="rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100" />
            <input name="employee_deductions" type="number" step="0.01" placeholder="Employee deductions" className="rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100" />
            <input name="employer_contributions" type="number" step="0.01" placeholder="Employer contributions" className="rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100" />
            <input name="bonus_amount" type="number" step="0.01" placeholder="Bonus amount" className="rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100" />
            <input name="equity_amount" type="number" step="0.01" placeholder="Equity amount" className="rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100" />
            <input name="notes" placeholder="Notes" className="md:col-span-2 rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100" />
            <button type="submit" className="w-fit rounded-lg bg-sky-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-sky-400">
              {isHebrew ? "הוספת רשומת שכר" : "Add payroll entry"}
            </button>
          </form>
            </DashboardModal>
          ) : null}
          {payrollEntries.length > 0 && (
            <div className="overflow-x-auto rounded-xl border border-slate-700">
              <table className="w-full text-left text-sm">
                <thead><tr className="border-b border-slate-700 bg-slate-800/80"><th className="px-3 py-2 text-slate-300">Effective</th><th className="px-3 py-2 text-slate-300">Period</th><th className="px-3 py-2 text-slate-300">Gross</th><th className="px-3 py-2 text-slate-300">Net</th><th className="px-3 py-2 text-slate-300">Currency</th><th className="px-3 py-2 text-slate-300">Notes</th><th className="px-3 py-2 text-slate-300">Action</th></tr></thead>
                <tbody>
                  {payrollEntries.map((p) => (
                    <tr key={p.id} className="border-b border-slate-700/80">
                      <td className="px-3 py-2 text-slate-100">
                        {formatHouseholdDate(p.effective_date, dateDisplayFormat)}
                      </td>
                      <td className="px-3 py-2 text-slate-300">
                        {p.period_type}
                        {p.pay_period_start
                          ? ` (${formatHouseholdDate(p.pay_period_start, dateDisplayFormat)} - ${p.pay_period_end ? formatHouseholdDate(p.pay_period_end, dateDisplayFormat) : "?"})`
                          : ""}
                      </td>
                      <td className="px-3 py-2 text-slate-300">
                        {maskSensitiveAmount(obfuscate, p.gross_amount?.toString() ?? "—")}
                      </td>
                      <td className="px-3 py-2 text-slate-300">
                        {maskSensitiveAmount(obfuscate, p.net_amount?.toString() ?? "—")}
                      </td>
                      <td className="px-3 py-2 text-slate-300">{p.currency}</td>
                      <td className="px-3 py-2 text-slate-300">
                        {maskSensitiveText(obfuscate, p.notes) || "—"}
                      </td>
                      <td className="px-3 py-2"><ConfirmDeleteForm action={deleteJobPayrollEntry.bind(null, p.id, job.id)}><button type="submit" className="text-xs text-rose-400 hover:text-rose-300">{isHebrew ? "מחיקה" : "Delete"}</button></ConfirmDeleteForm></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-medium text-slate-200">{isHebrew ? "מסמכים" : "Documents"}</h2>
          <div className="rounded-xl border border-slate-700 bg-slate-900/60 p-4">
            <JobDocumentUpload jobId={job.id} />
          </div>
          {documents.length > 0 && (
            <div className="overflow-x-auto rounded-xl border border-slate-700">
              <table className="w-full text-left text-sm">
                <thead><tr className="border-b border-slate-700 bg-slate-800/80"><th className="px-3 py-2 text-slate-300">File</th><th className="px-3 py-2 text-slate-300">Uploaded</th><th className="px-3 py-2 text-slate-300">Access</th><th className="px-3 py-2 text-slate-300">Action</th></tr></thead>
                <tbody>
                  {documents.map((d) => (
                    <tr key={d.id} className="border-b border-slate-700/80">
                      <td className="px-3 py-2 text-slate-100">
                        {maskSensitiveText(obfuscate, d.file_name)}
                      </td>
                      <td className="px-3 py-2 text-slate-300">
                        {formatHouseholdDateUtcWithTime(d.uploaded_at, dateDisplayFormat)}
                      </td>
                      <td className="px-3 py-2 text-slate-300">
                        <ProxiedFileOpenDownloadLinks
                          downloadApiPath={`/api/jobs/documents/${d.id}/download`}
                          downloadFileName={d.file_name}
                        />
                      </td>
                      <td className="px-3 py-2">
                        <ConfirmDeleteForm action={deleteJobDocument.bind(null, d.id, job.id)}>
                          <button type="submit" className="text-xs text-rose-400 hover:text-rose-300">{isHebrew ? "מחיקה" : "Delete"}</button>
                        </ConfirmDeleteForm>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
        <EntityEventsSection entityKind="job" entityId={job.id} />
      </div>
    </div>
  );
}
