import assert from "node:assert/strict";
import test from "node:test";
import { parseDecimalInput, parseMoneyInput } from "@/lib/amount-input";
import { validateLoanForm } from "@/lib/loan-form-validation";

test("grouped amounts keep the thousands separator", () => {
  assert.equal(parseMoneyInput("148,115.18"), 148115.18);
  assert.equal(parseMoneyInput("129,525.40"), 129525.4);
  assert.equal(parseMoneyInput("148.115,18"), 148115.18);
  assert.equal(parseMoneyInput("148 115.18"), 148115.18);
  assert.equal(parseMoneyInput("148,115"), 148115);
  assert.equal(parseDecimalInput("4,75"), 4.75);
  assert.equal(parseDecimalInput("-1,5", { allowNegative: true }), -1.5);
  assert.equal(parseMoneyInput("abc"), null);
  assert.equal(parseMoneyInput("-5"), null);
});

test("loan form accepts a grouped total repayment and rejects a bad one", () => {
  const valid = new FormData();
  valid.set("loan_date", "2026-02-10");
  valid.set("institution_name", "Clal");
  valid.set("currency", "ILS");
  valid.set("loan_amount", "129,525.40");
  valid.set("monthly_repayment_amount", "507.31");
  valid.set("repayment_day_of_month", "10");
  valid.set("term_months", "36");
  valid.set("total_repayment_amount", "148,115.18");
  valid.set("interest_rate_mode", "fixed");
  valid.set("interest_rate_percent", "4,70");
  valid.set("status", "active");
  assert.deepEqual(validateLoanForm(valid), {});

  const invalid = new FormData();
  invalid.set("loan_date", "2026-02-10");
  invalid.set("institution_name", "Clal");
  invalid.set("currency", "ILS");
  invalid.set("loan_amount", "129,525.40");
  invalid.set("total_repayment_amount", "148,115.18 ILS");
  invalid.set("status", "active");
  assert.equal(
    validateLoanForm(invalid).total_repayment_amount,
    "Total repayment amount must be a number, such as 148,115.18",
  );
});
