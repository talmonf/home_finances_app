import {
  prisma,
  requireHouseholdMember,
  getCurrentHouseholdId,
  getCurrentHouseholdDateDisplayFormat,
  getCurrentObfuscateSensitive,
  getCurrentUiLanguage,
} from "@/lib/auth";
import { formatHouseholdDate } from "@/lib/household-date-format";
import { loanListBalance, type LoanBalanceResult, type LoanRepaymentType } from "@/lib/loan-balance";
import { maskSensitiveAmount, maskSensitiveText } from "@/lib/privacy-display";
import Link from "next/link";
import { redirect } from "next/navigation";
import { DashboardAddButton } from "@/components/dashboard-add-button";
import { DashboardModal } from "@/components/dashboard-modal";
import { ProxiedFileOpenDownloadLinks } from "@/components/file-open-download-links";
import { createLoan } from "./actions";
import { LoanForm } from "./LoanForm";

export const dynamic = "force-dynamic";

type PageProps = {
  searchParams?: Promise<{
    created?: string;
    error?: string;
    modal?: string;
  }>;
};

function decimalToNumber(value: unknown): number | null {
  if (value == null) return null;
  const n =
    typeof value === "object" && value !== null && "toNumber" in value
      ? (value as { toNumber(): number }).toNumber()
      : Number(value);
  return Number.isFinite(n) ? n : null;
}

function formatMoney(value: unknown) {
  const n = decimalToNumber(value);
  return n == null ? "—" : n.toLocaleString("en-IL", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function formatPercent(value: unknown, digits = 2) {
  if (value == null) return null;
  const n =
    typeof value === "object" &&
    value !== null &&
    "toNumber" in value
      ? (value as { toNumber(): number }).toNumber()
      : Number(value);
  if (Number.isNaN(n)) return null;
  return `${n.toLocaleString("en-IL", { minimumFractionDigits: digits, maximumFractionDigits: digits })}%`;
}

function repaymentTypeLabel(
  value: "regular" | "interest_only" | "balloon" | null,
  isHebrew: boolean,
) {
  if (value === "regular") return isHebrew ? "החזר חודשי רגיל" : "Regular monthly";
  if (value === "interest_only") return isHebrew ? "ריבית בלבד" : "Interest only";
  if (value === "balloon") return isHebrew ? "גישור (בלון)" : "Balloon";
  return null;
}

function formatLoanInterestRate(loan: {
  interest_rate_percent: unknown;
  interest_rate_linked_index: string | null;
  interest_rate_index_delta_percent: unknown;
}) {
  if (loan.interest_rate_linked_index && loan.interest_rate_index_delta_percent != null) {
    const deltaNumber =
      typeof loan.interest_rate_index_delta_percent === "object" &&
      loan.interest_rate_index_delta_percent !== null &&
      "toNumber" in loan.interest_rate_index_delta_percent
        ? (loan.interest_rate_index_delta_percent as { toNumber(): number }).toNumber()
        : Number(loan.interest_rate_index_delta_percent);
    const deltaAbs = Math.abs(deltaNumber);
    const deltaSign = deltaNumber < 0 ? "-" : "+";
    return `${loan.interest_rate_linked_index} ${deltaSign} ${deltaAbs.toLocaleString("en-IL", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}%`;
  }
  return formatPercent(loan.interest_rate_percent) ?? "—";
}

function balanceForLoan(
  loan: {
    loan_amount: unknown;
    loan_date: Date;
    monthly_repayment_amount: unknown;
    repayment_day_of_month: number | null;
    term_months: number | null;
    maturity_date: Date | null;
    interest_rate_percent: unknown;
    interest_rate_linked_index: string | null;
    repayment_type: string | null;
    balance_updates: { balance_amount: unknown; as_of_date: Date }[];
  },
  today: Date,
): LoanBalanceResult | null {
  const recorded = loan.balance_updates[0];
  return loanListBalance(
    {
      loanAmount: decimalToNumber(loan.loan_amount) ?? 0,
      loanDate: loan.loan_date,
      monthlyRepayment: decimalToNumber(loan.monthly_repayment_amount),
      repaymentDay: loan.repayment_day_of_month,
      termMonths: loan.term_months,
      maturityDate: loan.maturity_date,
      interestRatePercent: decimalToNumber(loan.interest_rate_percent),
      linkedIndex: loan.interest_rate_linked_index,
      repaymentType: (loan.repayment_type ?? null) as LoanRepaymentType,
      recorded: recorded
        ? {
            amount: decimalToNumber(recorded.balance_amount) ?? 0,
            asOf: recorded.as_of_date,
          }
        : null,
    },
    today,
  );
}

export default async function LoansPage({ searchParams }: PageProps) {
  await requireHouseholdMember();
  const householdId = await getCurrentHouseholdId();
  if (!householdId) redirect("/");

  const dateDisplayFormat = await getCurrentHouseholdDateDisplayFormat();
  const uiLanguage = await getCurrentUiLanguage();
  const obfuscate = await getCurrentObfuscateSensitive();
  const isHebrew = uiLanguage === "he";
  const resolvedSearchParams = searchParams ? await searchParams : undefined;
  const modalMode = resolvedSearchParams?.modal === "new" ? "new" : null;

  const rows = await prisma.loans.findMany({
    where: { household_id: householdId },
    orderBy: [{ created_at: "desc" }],
    include: {
      balance_updates: { orderBy: { as_of_date: "desc" }, take: 1 },
    },
  });
  const today = new Date();
  const loanRows = rows.map((loan) => ({ loan, balance: balanceForLoan(loan, today) }));
  const balanceTotals = new Map<string, number>();
  let loansWithoutBalance = 0;
  for (const { loan, balance } of loanRows) {
    if (!balance) {
      loansWithoutBalance += 1;
      continue;
    }
    const currency = loan.currency || "ILS";
    balanceTotals.set(currency, (balanceTotals.get(currency) ?? 0) + balance.amount);
  }
  const balanceTotalEntries = [...balanceTotals.entries()];

  return (
    <div className="flex min-h-screen justify-center bg-slate-950 px-4 py-10">
      <div className="w-full max-w-screen-2xl space-y-8 rounded-2xl bg-slate-900 p-8 shadow-xl shadow-slate-950/60 ring-1 ring-slate-700">
        <header className="space-y-3">
          <div>
            <Link href="/" className="mb-2 inline-block text-sm text-slate-400 hover:text-slate-200">
              {isHebrew ? "חזרה ללוח הבקרה →" : "← Back to dashboard"}
            </Link>
            <h1 className="text-2xl font-semibold text-slate-50">Loans</h1>
            <p className="text-sm text-slate-400">
              Track loan principal, lender, repayment type, and the savings product the loan is against. Open a
              loan to add its page link, balances, repayments, and document. Active loans with a repayment day or
              maturity appear on Upcoming renewals.
            </p>
          </div>

          {(resolvedSearchParams?.created || resolvedSearchParams?.error) && (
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
                  : "Loan saved."}
              </span>
            </div>
          )}
        </header>

        {balanceTotalEntries.length > 0 ? (
          <div className="space-y-2">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {balanceTotalEntries.map(([currency, amount]) => (
                <div key={currency} className="rounded-xl border border-slate-700 bg-slate-900/60 p-4">
                  <div className="text-xs text-slate-400">
                    {balanceTotalEntries.length > 1
                      ? isHebrew
                        ? `סה״כ יתרה ב-${currency}`
                        : `Total balance in ${currency}`
                      : isHebrew
                        ? "סה״כ יתרה"
                        : "Total balance"}
                  </div>
                  <div className="mt-1 text-lg font-semibold text-slate-100 tabular-nums">
                    {maskSensitiveAmount(obfuscate, `${formatMoney(amount)} ${currency}`)}
                  </div>
                </div>
              ))}
            </div>
            {loansWithoutBalance > 0 ? (
              <p className="text-xs text-slate-500">
                {isHebrew
                  ? loansWithoutBalance === 1
                    ? "הלוואה אחת בלי יתרה"
                    : `${loansWithoutBalance} הלוואות בלי יתרה`
                  : loansWithoutBalance === 1
                    ? "1 loan has no balance to add"
                    : `${loansWithoutBalance} loans have no balance to add`}
              </p>
            ) : null}
          </div>
        ) : null}

        <section className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-lg font-medium text-slate-200">{isHebrew ? "ההלוואות שלך" : "Your loans"}</h2>
            <DashboardAddButton
              basePath="/dashboard/loans"
              label={isHebrew ? "הוספת הלוואה" : "Add loan"}
            />
          </div>
          {rows.length === 0 ? (
            <p className="rounded-xl border border-slate-700 bg-slate-900/60 p-6 text-center text-sm text-slate-400">
              {isHebrew ? "אין הלוואות עדיין. ניתן להוסיף למעלה." : "No loans yet. Add one above."}
            </p>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-slate-700">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-700 bg-slate-800/80">
                    <th className="px-4 py-3 font-medium text-slate-300">Institution</th>
                    <th className="px-4 py-3 font-medium text-slate-300">Loan #</th>
                    <th className="px-4 py-3 font-medium text-slate-300">Loan date</th>
                    <th className="px-4 py-3 font-medium text-slate-300">{isHebrew ? "סכום" : "Amount"}</th>
                    <th className="px-4 py-3 font-medium text-slate-300">{isHebrew ? "יתרה" : "Balance"}</th>
                    <th className="px-4 py-3 font-medium text-slate-300">Interest</th>
                    <th className="px-4 py-3 font-medium text-slate-300">Monthly</th>
                    <th className="px-4 py-3 font-medium text-slate-300">
                      {isHebrew ? "יום בחודש" : "Day of month"}
                    </th>
                    <th className="px-4 py-3 font-medium text-slate-300">
                      {isHebrew ? "תאריך פירעון" : "Maturity date"}
                    </th>
                    <th className="px-4 py-3 font-medium text-slate-300">Total repay</th>
                    <th className="px-4 py-3 font-medium text-slate-300">Purpose</th>
                    <th className="px-4 py-3 font-medium text-slate-300">{isHebrew ? "סטטוס" : "Status"}</th>
                    <th className="px-4 py-3 font-medium text-slate-300">{isHebrew ? "מסמך" : "Document"}</th>
                    <th className="px-4 py-3 font-medium text-slate-300">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {loanRows.map(({ loan, balance }) => (
                    <tr key={loan.id} className="border-b border-slate-700/80 hover:bg-slate-800/40">
                      <td className="px-4 py-3 text-slate-100">
                        <div>{maskSensitiveText(obfuscate, loan.institution_name)}</div>
                        {loan.linked_product_name ? (
                          <div className="text-xs text-slate-500">
                            {maskSensitiveText(obfuscate, loan.linked_product_name)}
                            {loan.linked_product_number
                              ? ` · ${maskSensitiveText(obfuscate, loan.linked_product_number)}`
                              : ""}
                          </div>
                        ) : null}
                        {loan.loan_page_url ? (
                          obfuscate ? (
                            <div className="text-xs text-slate-500">{maskSensitiveText(obfuscate, loan.loan_page_url)}</div>
                          ) : (
                            <a
                              href={loan.loan_page_url}
                              target="_blank"
                              rel="noreferrer"
                              className="text-xs text-sky-400 hover:text-sky-300"
                            >
                              {isHebrew ? "עמוד ההלוואה" : "Loan page"}
                            </a>
                          )
                        ) : null}
                      </td>
                      <td className="px-4 py-3 text-slate-400">
                        {maskSensitiveText(obfuscate, loan.loan_number) || "—"}
                      </td>
                      <td className="px-4 py-3 text-slate-400">
                        {formatHouseholdDate(loan.loan_date, dateDisplayFormat)}
                      </td>
                      <td className="px-4 py-3 text-slate-400">
                        {maskSensitiveAmount(
                          obfuscate,
                          `${formatMoney(loan.loan_amount)} ${loan.currency}`,
                        )}
                      </td>
                      <td className="px-4 py-3 text-slate-400">
                        {balance ? (
                          <div>
                            <div>
                              {maskSensitiveAmount(
                                obfuscate,
                                `${formatMoney(balance.amount)} ${loan.currency}`,
                              )}
                            </div>
                            <div className="text-xs text-slate-500">
                              {formatHouseholdDate(balance.asOf, dateDisplayFormat)}
                              {balance.calculated ? (isHebrew ? " · מחושב" : " · Calculated") : ""}
                            </div>
                          </div>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="px-4 py-3 text-slate-400">
                        {maskSensitiveAmount(obfuscate, formatLoanInterestRate(loan))}
                      </td>
                      <td className="px-4 py-3 text-slate-400">
                        {maskSensitiveAmount(
                          obfuscate,
                          `${formatMoney(loan.monthly_repayment_amount)} ${loan.currency}`,
                        )}
                        {repaymentTypeLabel(loan.repayment_type, isHebrew) ? (
                          <div className="text-xs text-slate-500">
                            {repaymentTypeLabel(loan.repayment_type, isHebrew)}
                            {loan.term_months != null
                              ? isHebrew
                                ? ` · ${loan.term_months} חודשים`
                                : ` · ${loan.term_months} months`
                              : ""}
                          </div>
                        ) : loan.term_months != null ? (
                          <div className="text-xs text-slate-500">
                            {isHebrew ? `${loan.term_months} חודשים` : `${loan.term_months} months`}
                          </div>
                        ) : null}
                      </td>
                      <td className="px-4 py-3 text-slate-400">
                        {loan.repayment_day_of_month != null ? loan.repayment_day_of_month : "—"}
                      </td>
                      <td className="px-4 py-3 text-slate-400">
                        {loan.maturity_date ? formatHouseholdDate(loan.maturity_date, dateDisplayFormat) : "—"}
                      </td>
                      <td className="px-4 py-3 text-slate-400">
                        {maskSensitiveAmount(
                          obfuscate,
                          `${formatMoney(loan.total_repayment_amount)} ${loan.currency}`,
                        )}
                      </td>
                      <td className="max-w-[10rem] truncate px-4 py-3 text-slate-500" title={obfuscate ? undefined : loan.purpose ?? undefined}>
                        {maskSensitiveText(obfuscate, loan.purpose) || "—"}
                      </td>
                      <td className="px-4 py-3">
                        <span className={loan.is_active ? "text-emerald-400" : "text-slate-500"}>
                          {loan.is_active ? "Active" : "Historic"}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-slate-400">
                        {loan.document_storage_key ? (
                          <div className="space-y-1">
                            <div>
                              {loan.document_date
                                ? formatHouseholdDate(loan.document_date, dateDisplayFormat)
                                : isHebrew
                                  ? "ללא תאריך"
                                  : "No date"}
                            </div>
                            <div className="max-w-[12rem] truncate text-xs text-slate-500">
                              {maskSensitiveText(obfuscate, loan.document_file_name) || "—"}
                            </div>
                            <ProxiedFileOpenDownloadLinks
                              downloadApiPath={`/api/loans/${loan.id}/download`}
                              downloadFileName={loan.document_file_name ?? undefined}
                            />
                          </div>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <Link
                          href={`/dashboard/loans/${loan.id}`}
                          className="text-xs font-medium text-sky-400 hover:text-sky-300"
                        >
                          {isHebrew ? "עריכה" : "Edit"}
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
        {modalMode === "new" ? (
          <DashboardModal
            title={isHebrew ? "הוספת הלוואה" : "Add loan"}
            closeHref="/dashboard/loans"
            closeLabel={isHebrew ? "סגירה" : "Close"}
          >
            <LoanForm action={createLoan} uiLanguage={uiLanguage} />
          </DashboardModal>
        ) : null}
      </div>
    </div>
  );
}
