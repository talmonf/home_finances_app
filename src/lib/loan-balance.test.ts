import assert from "node:assert/strict";
import test from "node:test";
import { loanListBalance, type LoanBalanceInput } from "@/lib/loan-balance";

function noon(year: number, month: number, day: number) {
  return new Date(year, month - 1, day, 12, 0, 0, 0);
}

function loan(overrides: Partial<LoanBalanceInput> = {}): LoanBalanceInput {
  return {
    loanAmount: 60_000,
    loanDate: noon(2026, 1, 10),
    monthlyRepayment: 2_000,
    repaymentDay: 10,
    termMonths: 30,
    maturityDate: null,
    interestRatePercent: null,
    linkedIndex: null,
    repaymentType: "regular",
    recorded: null,
    ...overrides,
  };
}

test("a recorded balance is shown with its own date", () => {
  const result = loanListBalance(
    loan({
      recorded: { amount: 80_716, asOf: noon(2026, 12, 3) },
    }),
    noon(2026, 12, 4),
  );
  assert.equal(result?.amount, 80716);
  assert.equal(result?.calculated, false);
  assert.equal(result?.asOf.getDate(), 3);
});

test("an interest-free loan declines by each monthly repayment already due", () => {
  const result = loanListBalance(loan(), noon(2026, 12, 4));
  assert.deepEqual(
    { amount: result?.amount, calculated: result?.calculated },
    { amount: 40_000, calculated: true },
  );
});

test("a fixed-rate regular loan is not estimated", () => {
  assert.equal(loanListBalance(loan({ interestRatePercent: 4.7 }), noon(2026, 12, 4)), null);
});

test("a balloon loan keeps the original principal until maturity", () => {
  const open = loanListBalance(
    loan({
      loanAmount: 110_000,
      monthlyRepayment: 0,
      repaymentType: "balloon",
      interestRatePercent: 4.75,
      maturityDate: noon(2029, 6, 10),
    }),
    noon(2026, 12, 4),
  );
  assert.equal(open?.amount, 110_000);
  assert.equal(open?.calculated, true);

  const closed = loanListBalance(
    loan({
      repaymentType: "balloon",
      maturityDate: noon(2026, 6, 10),
    }),
    noon(2026, 12, 4),
  );
  assert.equal(closed?.amount, 0);
});
