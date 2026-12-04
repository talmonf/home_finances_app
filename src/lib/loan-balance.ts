export type LoanRepaymentType = "regular" | "interest_only" | "balloon" | null;

export type LoanBalanceInput = {
  loanAmount: number;
  loanDate: Date;
  monthlyRepayment: number | null;
  repaymentDay: number | null;
  termMonths: number | null;
  maturityDate: Date | null;
  interestRatePercent: number | null;
  linkedIndex: string | null;
  repaymentType: LoanRepaymentType;
  recorded: { amount: number; asOf: Date } | null;
};

export type LoanBalanceResult = {
  amount: number;
  asOf: Date;
  calculated: boolean;
};

function parts(value: Date) {
  return { year: value.getFullYear(), month: value.getMonth(), day: value.getDate() };
}

function atNoon(year: number, month: number, day: number) {
  return new Date(year, month, day, 12, 0, 0, 0);
}

function daysInMonth(year: number, month: number) {
  return new Date(year, month + 1, 0).getDate();
}

function dueOn(year: number, month: number, day: number) {
  return atNoon(year, month, Math.min(day, daysInMonth(year, month)));
}

function compareDates(left: Date, right: Date) {
  const a = parts(left);
  const b = parts(right);
  if (a.year !== b.year) return a.year - b.year;
  if (a.month !== b.month) return a.month - b.month;
  return a.day - b.day;
}

function shiftMonth(year: number, month: number, by: number) {
  const shifted = new Date(year, month + by, 1);
  return { year: shifted.getFullYear(), month: shifted.getMonth() };
}

function roundMoney(value: number) {
  return Math.round(value * 100) / 100;
}

function isInterestFree(loan: LoanBalanceInput) {
  if (loan.linkedIndex?.trim()) return false;
  if (loan.interestRatePercent == null) return true;
  return loan.interestRatePercent === 0;
}

function principalUntilMaturity(loan: LoanBalanceInput, today: Date): LoanBalanceResult {
  if (loan.maturityDate && compareDates(today, loan.maturityDate) >= 0) {
    return { amount: 0, asOf: loan.maturityDate, calculated: true };
  }
  return { amount: roundMoney(loan.loanAmount), asOf: today, calculated: true };
}

function decliningBalance(loan: LoanBalanceInput, today: Date): LoanBalanceResult | null {
  if (!isInterestFree(loan)) return null;
  if (loan.monthlyRepayment == null || loan.monthlyRepayment <= 0) return null;
  if (loan.maturityDate && compareDates(today, loan.maturityDate) >= 0) {
    return { amount: 0, asOf: loan.maturityDate, calculated: true };
  }

  const start = parts(loan.loanDate);
  const repaymentDay = loan.repaymentDay ?? start.day;
  let cursor = shiftMonth(start.year, start.month, 0);
  let due = dueOn(cursor.year, cursor.month, repaymentDay);
  if (compareDates(due, loan.loanDate) <= 0) {
    cursor = shiftMonth(cursor.year, cursor.month, 1);
    due = dueOn(cursor.year, cursor.month, repaymentDay);
  }

  const payoffCount = Math.ceil(loan.loanAmount / loan.monthlyRepayment);
  const maxPayments =
    loan.termMonths != null && loan.termMonths > 0
      ? Math.min(loan.termMonths, 600, payoffCount)
      : Math.min(600, payoffCount);

  let count = 0;
  while (count < maxPayments && compareDates(due, today) <= 0) {
    if (loan.maturityDate && compareDates(due, loan.maturityDate) > 0) break;
    count += 1;
    cursor = shiftMonth(cursor.year, cursor.month, 1);
    due = dueOn(cursor.year, cursor.month, repaymentDay);
  }

  const paid = Math.min(loan.loanAmount, count * loan.monthlyRepayment);
  return {
    amount: roundMoney(Math.max(0, loan.loanAmount - paid)),
    asOf: today,
    calculated: true,
  };
}

/** Latest recorded balance, or a balance that follows from the loan terms. */
export function loanListBalance(loan: LoanBalanceInput, today: Date): LoanBalanceResult | null {
  if (loan.recorded) {
    return { amount: roundMoney(loan.recorded.amount), asOf: loan.recorded.asOf, calculated: false };
  }
  if (!(loan.loanAmount > 0)) return null;
  if (loan.repaymentType === "interest_only" || loan.repaymentType === "balloon") {
    return principalUntilMaturity(loan, today);
  }
  return decliningBalance(loan, today);
}
