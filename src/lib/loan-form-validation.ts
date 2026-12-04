import { parseDecimalInput, parseMoneyInput } from "@/lib/amount-input";

export type LoanFieldErrors = Record<string, string>;

const REPAYMENT_TYPES = new Set(["regular", "interest_only", "balloon"]);
const CURRENCIES = new Set(["ILS", "USD", "EUR"]);

function text(formData: FormData, name: string): string {
  return String(formData.get(name) ?? "").trim();
}

function isIsoDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

function moneyError(value: string, label: string, required: boolean): string | null {
  if (!value) return required ? `${label} is required` : null;
  if (parseMoneyInput(value) == null) return `${label} must be a number, such as 148,115.18`;
  return null;
}

/** Field messages for the loan form. An empty result means the form can be submitted. */
export function validateLoanForm(formData: FormData): LoanFieldErrors {
  const errors: LoanFieldErrors = {};
  const set = (name: string, message: string | null) => {
    if (message) errors[name] = message;
  };

  const loanDate = text(formData, "loan_date");
  if (!loanDate) set("loan_date", "Loan date is required");
  else if (!isIsoDate(loanDate)) set("loan_date", "Enter a valid loan date");

  const institution = text(formData, "institution_name");
  if (!institution) set("institution_name", "Loan institution is required");
  else if (institution.length > 200) set("institution_name", "Loan institution is too long");

  const loanNumber = text(formData, "loan_number");
  if (loanNumber.length > 80) set("loan_number", "Loan # is too long");

  const page = text(formData, "loan_page_url");
  if (page) {
    try {
      const withScheme = /^https?:\/\//i.test(page) ? page : `https://${page}`;
      const parsed = new URL(withScheme);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        set("loan_page_url", "Loan page must be an http or https link");
      }
    } catch {
      set("loan_page_url", "Loan page must be a valid link");
    }
  }

  const repaymentType = text(formData, "repayment_type");
  if (repaymentType && !REPAYMENT_TYPES.has(repaymentType)) {
    set("repayment_type", "Choose a repayment type");
  }

  const term = text(formData, "term_months");
  if (term) {
    const months = Number(term);
    if (!/^\d+$/.test(term) || !Number.isInteger(months) || months < 1 || months > 600) {
      set("term_months", "Term must be a whole number from 1 to 600");
    }
  }

  if (text(formData, "linked_product_name").length > 200) {
    set("linked_product_name", "Linked product is too long");
  }
  if (text(formData, "linked_product_number").length > 80) {
    set("linked_product_number", "Fund / policy number is too long");
  }

  const interestMode = text(formData, "interest_rate_mode") || "none";
  if (!["none", "fixed", "indexed"].includes(interestMode)) {
    set("interest_rate_mode", "Choose an interest type");
  } else if (interestMode === "fixed") {
    const rateText = text(formData, "interest_rate_percent");
    const rate = parseDecimalInput(rateText);
    if (!rateText) set("interest_rate_percent", "Interest rate is required");
    else if (rate == null || rate < 0 || rate > 100) set("interest_rate_percent", "Interest rate must be from 0 to 100");
  } else if (interestMode === "indexed") {
    const indexName = text(formData, "interest_rate_linked_index");
    if (!indexName) set("interest_rate_linked_index", "Linked index is required");
    else if (indexName.length > 80) set("interest_rate_linked_index", "Linked index is too long");
    const deltaText = text(formData, "interest_rate_index_delta_percent");
    const delta = parseDecimalInput(deltaText, { allowNegative: true });
    if (!deltaText) set("interest_rate_index_delta_percent", "Delta is required");
    else if (delta == null || delta < -100 || delta > 100) {
      set("interest_rate_index_delta_percent", "Delta must be from -100 to 100");
    }
  }

  const currency = text(formData, "currency") || "ILS";
  if (!CURRENCIES.has(currency)) set("currency", "Choose ILS, USD, or EUR");

  set("loan_amount", moneyError(text(formData, "loan_amount"), "Loan amount", true));
  set("monthly_repayment_amount", moneyError(text(formData, "monthly_repayment_amount"), "Monthly repayment amount", false));

  const day = text(formData, "repayment_day_of_month");
  if (day) {
    const parsed = Number(day);
    if (!/^\d+$/.test(day) || !Number.isInteger(parsed) || parsed < 1 || parsed > 31) {
      set("repayment_day_of_month", "Repayment day must be a whole number from 1 to 31");
    }
  }

  const maturity = text(formData, "maturity_date");
  if (maturity && !isIsoDate(maturity)) set("maturity_date", "Enter a valid final payoff date");

  set("total_repayment_amount", moneyError(text(formData, "total_repayment_amount"), "Total repayment amount", false));

  if (text(formData, "purpose").length > 4000) set("purpose", "Loan purpose is too long");
  if (text(formData, "notes").length > 16000) set("notes", "Notes are too long");

  const status = text(formData, "status") || "active";
  if (status !== "active" && status !== "historic") set("status", "Choose a status");

  return errors;
}
