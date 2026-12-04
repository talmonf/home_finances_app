import { prisma } from "@/lib/auth";

export type LoanRepaymentEventKind = "loan_repaid_partial" | "loan_repaid_full";

export function isLoanRepaymentEventKind(kind: string): kind is LoanRepaymentEventKind {
  return kind === "loan_repaid_partial" || kind === "loan_repaid_full";
}

type EventAmount = { toString(): string } | string | null;

function amountString(amount: EventAmount): string | null {
  if (amount == null) return null;
  const value = Number(amount.toString().replace(",", "."));
  if (!Number.isFinite(value) || value <= 0) return null;
  return value.toFixed(2);
}

/** Keep the loan repayment row aligned with a journal event. */
export async function syncLoanRepaymentFromEvent(event: {
  id: string;
  household_id: string;
  event_date: Date;
  event_kind: string;
  entity_kind: string;
  entity_id: string;
  amount: EventAmount;
  notes: string | null;
}) {
  const existing = await prisma.loan_repayments.findFirst({
    where: { financial_event_id: event.id },
    select: { id: true },
  });
  const amount = amountString(event.amount);
  const isRepayment =
    isLoanRepaymentEventKind(event.event_kind) && event.entity_kind === "loan" && amount != null;

  if (!isRepayment) {
    if (existing) await prisma.loan_repayments.delete({ where: { id: existing.id } });
    return;
  }

  const loan = await prisma.loans.findFirst({
    where: { id: event.entity_id, household_id: event.household_id },
    select: { id: true },
  });
  if (!loan) {
    if (existing) await prisma.loan_repayments.delete({ where: { id: existing.id } });
    return;
  }

  if (existing) {
    await prisma.loan_repayments.update({
      where: { id: existing.id },
      data: {
        loan_id: loan.id,
        paid_on: event.event_date,
        amount,
        note: event.notes,
      },
    });
    return;
  }

  await prisma.loan_repayments.create({
    data: {
      id: crypto.randomUUID(),
      household_id: event.household_id,
      loan_id: loan.id,
      paid_on: event.event_date,
      amount,
      note: event.notes,
      financial_event_id: event.id,
    },
  });
}
