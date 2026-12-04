import { prisma, requireHouseholdMember, getCurrentHouseholdId, getCurrentHouseholdDateDisplayFormat, getCurrentObfuscateSensitive, getCurrentUiLanguage } from "@/lib/auth";
import { maskSensitiveText } from "@/lib/privacy-display";
import { utcDateToHtmlDateInputValue } from "@/lib/household-date-format";
import { LoanDocumentPanel } from "@/components/loan-document-panel";
import { EntityEventsSection } from "@/components/entity-events-panel";
import Link from "next/link";
import { redirect } from "next/navigation";
import { LoanForm } from "../LoanForm";
import { LoanActivitySections } from "../LoanActivity";
import { updateLoan } from "../actions";

export const dynamic = "force-dynamic";

type PageProps = {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{
    error?: string;
    updated?: string;
    activity?: string;
    editBalance?: string;
    editRepayment?: string;
  }>;
};

function formatDateInput(d: Date | null) {
  if (!d) return "";
  return d.toISOString().slice(0, 10);
}

export default async function EditLoanPage({ params, searchParams }: PageProps) {
  await requireHouseholdMember();
  const householdId = await getCurrentHouseholdId();
  if (!householdId) redirect("/");
  const uiLanguage = await getCurrentUiLanguage();
  const dateDisplayFormat = await getCurrentHouseholdDateDisplayFormat();
  const obfuscate = await getCurrentObfuscateSensitive();
  const isHebrew = uiLanguage === "he";

  const { id } = await params;
  const resolvedSearchParams = searchParams ? await searchParams : undefined;

  const loan = await prisma.loans.findFirst({
    where: { id, household_id: householdId },
    include: {
      balance_updates: { orderBy: { as_of_date: "desc" } },
      repayments: {
        orderBy: { paid_on: "desc" },
        include: { financial_event: { select: { event_kind: true } } },
      },
    },
  });

  if (!loan) {
    redirect("/dashboard/loans?error=Not+found");
  }

  const initial = {
    loan_date: formatDateInput(loan.loan_date),
    loan_amount: loan.loan_amount.toFixed(2),
    currency: loan.currency,
    institution_name: loan.institution_name,
    loan_number: loan.loan_number,
    loan_page_url: loan.loan_page_url,
    repayment_type: loan.repayment_type ?? "",
    term_months: loan.term_months,
    linked_product_name: loan.linked_product_name,
    linked_product_number: loan.linked_product_number,
    interest_rate_mode: loan.interest_rate_linked_index
      ? ("indexed" as const)
      : loan.interest_rate_percent != null
        ? ("fixed" as const)
        : ("none" as const),
    interest_rate_percent: loan.interest_rate_percent ? loan.interest_rate_percent.toFixed(4) : "",
    interest_rate_linked_index: loan.interest_rate_linked_index,
    interest_rate_index_delta_percent: loan.interest_rate_index_delta_percent
      ? loan.interest_rate_index_delta_percent.toFixed(4)
      : "",
    monthly_repayment_amount: loan.monthly_repayment_amount
      ? loan.monthly_repayment_amount.toFixed(2)
      : "",
    repayment_day_of_month: loan.repayment_day_of_month ?? null,
    maturity_date: loan.maturity_date ? formatDateInput(loan.maturity_date) : "",
    total_repayment_amount: loan.total_repayment_amount ? loan.total_repayment_amount.toFixed(2) : "",
    purpose: loan.purpose,
    notes: loan.notes,
    is_active: loan.is_active,
  };

  return (
    <div className="flex min-h-screen justify-center bg-slate-950 px-4 py-10">
      <div className="w-full max-w-screen-2xl space-y-8 rounded-2xl bg-slate-900 p-8 shadow-xl shadow-slate-950/60 ring-1 ring-slate-700">
        <header className="space-y-3">
          <div>
            <Link href="/dashboard/loans" className="mb-2 inline-block text-sm text-slate-400 hover:text-slate-200">
              {isHebrew ? "חזרה להלוואות →" : "← Back to loans"}
            </Link>
            <h1 className="text-2xl font-semibold text-slate-50">{isHebrew ? "עריכת הלוואה" : "Edit loan"}</h1>
            <p className="text-sm text-slate-400">
              {isHebrew
                ? "עדכון פרטי ההלוואה, יתרות, החזרים ומסמך."
                : "Update the loan, record balances and repayments, and attach the document."}
            </p>
          </div>

          {resolvedSearchParams?.error && (
            <div className="rounded-lg border border-rose-600 bg-rose-950/60 px-3 py-2 text-xs text-rose-100">
              {decodeURIComponent(resolvedSearchParams.error.replace(/\+/g, " "))}
            </div>
          )}
          {(resolvedSearchParams?.updated || resolvedSearchParams?.activity) && !resolvedSearchParams?.error && (
            <div className="rounded-lg border border-emerald-600 bg-emerald-950/40 px-3 py-2 text-xs text-emerald-100">
              {resolvedSearchParams.activity === "balance"
                ? isHebrew
                  ? "היתרה נשמרה."
                  : "Balance saved."
                : resolvedSearchParams.activity === "repayment"
                  ? isHebrew
                    ? "ההחזר נשמר."
                    : "Repayment saved."
                  : isHebrew
                    ? "עודכן."
                    : "Updated."}
            </div>
          )}
        </header>

        <LoanForm action={updateLoan} loanId={loan.id} initial={initial} uiLanguage={uiLanguage} />

        <LoanActivitySections
          loanId={loan.id}
          currency={loan.currency}
          balanceUpdates={loan.balance_updates}
          repayments={loan.repayments}
          dateDisplayFormat={dateDisplayFormat}
          obfuscate={obfuscate}
          isHebrew={isHebrew}
          editingBalanceId={resolvedSearchParams?.editBalance}
          editingRepaymentId={resolvedSearchParams?.editRepayment}
        />

        <LoanDocumentPanel
          loanId={loan.id}
          hasFile={Boolean(loan.document_storage_key)}
          displayFileName={maskSensitiveText(obfuscate, loan.document_file_name)}
          downloadFileName={loan.document_file_name ?? undefined}
          documentDateIso={utcDateToHtmlDateInputValue(loan.document_date)}
          isHebrew={isHebrew}
        />

        <EntityEventsSection entityKind="loan" entityId={loan.id} />
      </div>
    </div>
  );
}
