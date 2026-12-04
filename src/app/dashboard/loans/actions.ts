"use server";

import { prisma, requireHouseholdMember, getCurrentHouseholdId } from "@/lib/auth";
import { parseDecimalInput, parseMoneyInput } from "@/lib/amount-input";
import { isLoanRepaymentEventKind, type LoanRepaymentEventKind } from "@/lib/loan-repayment-events";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

function parseDateOnlyLocalNoon(raw: string): Date | null {
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const monthIndex = Number(match[2]) - 1;
  const day = Number(match[3]);
  const d = new Date(year, monthIndex, day, 12, 0, 0, 0);
  return Number.isNaN(d.getTime()) ? null : d;
}

function parseRequiredDecimal(raw: string | null): { ok: true; value: string } | { ok: false; error: string } {
  const t = raw?.trim() ?? "";
  if (!t) return { ok: false, error: "Loan amount is required" };
  const n = parseMoneyInput(t);
  if (n == null) return { ok: false, error: "Loan amount must be a number, such as 148,115.18" };
  return { ok: true, value: n.toFixed(2) };
}

function parseNullableDecimal(
  raw: string | null,
  label: string,
): { ok: true; value: string | null } | { ok: false; error: string } {
  const t = raw?.trim() ?? "";
  if (!t) return { ok: true, value: null };
  const n = parseMoneyInput(t);
  if (n == null) return { ok: false, error: `${label} must be a number, such as 148,115.18` };
  return { ok: true, value: n.toFixed(2) };
}

function parseNullablePercent(raw: string | null): { ok: true; value: string | null } | { ok: false; error: string } {
  const t = raw?.trim() ?? "";
  if (!t) return { ok: true, value: null };
  const n = parseDecimalInput(t);
  if (n == null || n < 0 || n > 100) {
    return { ok: false, error: "Interest rate must be between 0 and 100" };
  }
  return { ok: true, value: n.toFixed(4) };
}

function parseNullableSignedPercent(raw: string | null): { ok: true; value: string | null } | { ok: false; error: string } {
  const t = raw?.trim() ?? "";
  if (!t) return { ok: true, value: null };
  const n = parseDecimalInput(t, { allowNegative: true });
  if (n == null || n < -100 || n > 100) {
    return { ok: false, error: "Interest delta must be between -100 and 100" };
  }
  return { ok: true, value: n.toFixed(4) };
}

const REPAYMENT_TYPES = ["regular", "interest_only", "balloon"] as const;
type LoanRepaymentTypeValue = (typeof REPAYMENT_TYPES)[number];

function parseLoanPageUrl(raw: string | null): { ok: true; value: string | null } | { ok: false; error: string } {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) return { ok: true, value: null };
  try {
    const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const parsed = new URL(withScheme);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return { ok: false, error: "Loan page link must be an http or https URL" };
    }
    return { ok: true, value: parsed.toString() };
  } catch {
    return { ok: false, error: "Invalid loan page link" };
  }
}

function parseRepaymentType(
  raw: string | null,
): { ok: true; value: LoanRepaymentTypeValue | null } | { ok: false; error: string } {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) return { ok: true, value: null };
  if (REPAYMENT_TYPES.includes(trimmed as LoanRepaymentTypeValue)) {
    return { ok: true, value: trimmed as LoanRepaymentTypeValue };
  }
  return { ok: false, error: "Invalid repayment type" };
}

function parseTermMonths(raw: string | null): { ok: true; value: number | null } | { ok: false; error: string } {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) return { ok: true, value: null };
  if (!/^\d+$/.test(trimmed)) {
    return { ok: false, error: "Term must be a whole number from 1 to 600" };
  }
  const n = Number(trimmed);
  if (!Number.isInteger(n) || n < 1 || n > 600) {
    return { ok: false, error: "Term must be a whole number from 1 to 600" };
  }
  return { ok: true, value: n };
}

function parseOptionalLabel(raw: string | null, maxLength: number, error: string): { ok: true; value: string | null } | { ok: false; error: string } {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) return { ok: true, value: null };
  if (trimmed.length > maxLength) return { ok: false, error };
  return { ok: true, value: trimmed };
}

function parseLoanProfileFields(formData: FormData):
  | {
      ok: true;
      loan_page_url: string | null;
      repayment_type: LoanRepaymentTypeValue | null;
      term_months: number | null;
      linked_product_name: string | null;
      linked_product_number: string | null;
    }
  | { ok: false; error: string } {
  const loanPage = parseLoanPageUrl(formData.get("loan_page_url") as string | null);
  if (!loanPage.ok) return loanPage;
  const repaymentType = parseRepaymentType(formData.get("repayment_type") as string | null);
  if (!repaymentType.ok) return repaymentType;
  const termMonths = parseTermMonths(formData.get("term_months") as string | null);
  if (!termMonths.ok) return termMonths;
  const productName = parseOptionalLabel(
    formData.get("linked_product_name") as string | null,
    200,
    "Linked product name is too long",
  );
  if (!productName.ok) return productName;
  const productNumber = parseOptionalLabel(
    formData.get("linked_product_number") as string | null,
    80,
    "Fund / policy number is too long",
  );
  if (!productNumber.ok) return productNumber;
  return {
    ok: true,
    loan_page_url: loanPage.value,
    repayment_type: repaymentType.value,
    term_months: termMonths.value,
    linked_product_name: productName.value,
    linked_product_number: productNumber.value,
  };
}

function parseRepaymentDay(raw: string | null): { ok: true; value: number | null } | { ok: false; error: string } {
  const t = raw?.trim() ?? "";
  if (!t) return { ok: true, value: null };
  if (!/^\d+$/.test(t)) {
    return { ok: false, error: "Repayment day must be a whole number from 1 to 31" };
  }
  const n = Number(t);
  if (!Number.isInteger(n) || n < 1 || n > 31) {
    return { ok: false, error: "Repayment day must be a whole number from 1 to 31" };
  }
  return { ok: true, value: n };
}

export async function createLoan(formData: FormData) {
  await requireHouseholdMember();
  const householdId = await getCurrentHouseholdId();
  if (!householdId) {
    redirect("/dashboard/loans?error=No+household");
  }

  const loan_date_raw = (formData.get("loan_date") as string | null)?.trim();
  const institution_name = (formData.get("institution_name") as string | null)?.trim();
  const loan_number = (formData.get("loan_number") as string | null)?.trim() || null;
  const currency = (formData.get("currency") as string | null)?.trim() || "ILS";
  const purpose = (formData.get("purpose") as string | null)?.trim() || null;
  const notes = (formData.get("notes") as string | null)?.trim() || null;
  const statusRaw = (formData.get("status") as string | null)?.trim() || "active";
  const maturity_date_raw = (formData.get("maturity_date") as string | null)?.trim();
  const interestRateMode = (formData.get("interest_rate_mode") as string | null)?.trim() || "none";

  if (!loan_date_raw) {
    redirect("/dashboard/loans?error=Loan+date+required");
  }
  if (!institution_name) {
    redirect("/dashboard/loans?error=Institution+name+required");
  }
  if (statusRaw !== "active" && statusRaw !== "historic") {
    redirect("/dashboard/loans?error=Invalid+status");
  }
  if (interestRateMode !== "none" && interestRateMode !== "fixed" && interestRateMode !== "indexed") {
    redirect("/dashboard/loans?error=Invalid+interest+type");
  }
  const is_active = statusRaw === "active";

  const loan_date = parseDateOnlyLocalNoon(loan_date_raw);
  if (!loan_date) {
    redirect("/dashboard/loans?error=Invalid+loan+date");
  }

  const loanAmountParsed = parseRequiredDecimal(formData.get("loan_amount") as string | null);
  if (!loanAmountParsed.ok) {
    redirect(`/dashboard/loans?error=${encodeURIComponent(loanAmountParsed.error)}`);
  }

  const monthlyParsed = parseNullableDecimal(
    formData.get("monthly_repayment_amount") as string | null,
    "Monthly repayment amount",
  );
  if (!monthlyParsed.ok) {
    redirect(`/dashboard/loans?error=${encodeURIComponent(monthlyParsed.error)}`);
  }

  const totalParsed = parseNullableDecimal(
    formData.get("total_repayment_amount") as string | null,
    "Total repayment amount",
  );
  if (!totalParsed.ok) {
    redirect(`/dashboard/loans?error=${encodeURIComponent(totalParsed.error)}`);
  }

  const dayParsed = parseRepaymentDay(formData.get("repayment_day_of_month") as string | null);
  if (!dayParsed.ok) {
    redirect(`/dashboard/loans?error=${encodeURIComponent(dayParsed.error)}`);
  }
  const interestRateParsed = parseNullablePercent(formData.get("interest_rate_percent") as string | null);
  if (!interestRateParsed.ok) {
    redirect(`/dashboard/loans?error=${encodeURIComponent(interestRateParsed.error)}`);
  }
  const interestDeltaParsed = parseNullableSignedPercent(
    formData.get("interest_rate_index_delta_percent") as string | null,
  );
  if (!interestDeltaParsed.ok) {
    redirect(`/dashboard/loans?error=${encodeURIComponent(interestDeltaParsed.error)}`);
  }
  const interestLinkedIndex = (formData.get("interest_rate_linked_index") as string | null)?.trim() || null;

  let interest_rate_percent: string | null = null;
  let interest_rate_linked_index: string | null = null;
  let interest_rate_index_delta_percent: string | null = null;
  if (interestRateMode === "fixed") {
    if (!interestRateParsed.value) {
      redirect("/dashboard/loans?error=Interest+rate+required+for+fixed+interest");
    }
    interest_rate_percent = interestRateParsed.value;
  } else if (interestRateMode === "indexed") {
    if (!interestLinkedIndex) {
      redirect("/dashboard/loans?error=Linked+index+required+for+indexed+interest");
    }
    if (!interestDeltaParsed.value) {
      redirect("/dashboard/loans?error=Interest+delta+required+for+indexed+interest");
    }
    interest_rate_linked_index = interestLinkedIndex;
    interest_rate_index_delta_percent = interestDeltaParsed.value;
  }

  let maturity_date: Date | null = null;
  if (maturity_date_raw) {
    const parsed = parseDateOnlyLocalNoon(maturity_date_raw);
    if (!parsed) {
      redirect("/dashboard/loans?error=Invalid+maturity+date");
    }
    maturity_date = parsed;
  }

  const extras = parseLoanProfileFields(formData);
  if (!extras.ok) {
    redirect(`/dashboard/loans?error=${encodeURIComponent(extras.error)}`);
  }

  await prisma.loans.create({
    data: {
      id: crypto.randomUUID(),
      household_id: householdId,
      loan_date,
      loan_amount: loanAmountParsed.value,
      currency: currency || "ILS",
      institution_name,
      loan_number,
      loan_page_url: extras.loan_page_url,
      repayment_type: extras.repayment_type,
      term_months: extras.term_months,
      linked_product_name: extras.linked_product_name,
      linked_product_number: extras.linked_product_number,
      interest_rate_percent,
      interest_rate_linked_index,
      interest_rate_index_delta_percent,
      monthly_repayment_amount: monthlyParsed.value,
      repayment_day_of_month: dayParsed.value,
      maturity_date,
      total_repayment_amount: totalParsed.value,
      purpose,
      notes,
      is_active,
    },
  });

  revalidatePath("/dashboard/loans");
  revalidatePath("/dashboard/upcoming-renewals");
  redirect("/dashboard/loans?created=1");
}

export async function updateLoan(formData: FormData) {
  await requireHouseholdMember();
  const householdId = await getCurrentHouseholdId();
  if (!householdId) {
    redirect("/dashboard/loans?error=No+household");
  }

  const id = (formData.get("id") as string | null)?.trim();
  if (!id) {
    redirect("/dashboard/loans?error=Missing+loan+id");
  }

  const loan_date_raw = (formData.get("loan_date") as string | null)?.trim();
  const institution_name = (formData.get("institution_name") as string | null)?.trim();
  const loan_number = (formData.get("loan_number") as string | null)?.trim() || null;
  const currency = (formData.get("currency") as string | null)?.trim() || "ILS";
  const purpose = (formData.get("purpose") as string | null)?.trim() || null;
  const notes = (formData.get("notes") as string | null)?.trim() || null;
  const statusRaw = (formData.get("status") as string | null)?.trim() || "active";
  const maturity_date_raw = (formData.get("maturity_date") as string | null)?.trim();
  const interestRateMode = (formData.get("interest_rate_mode") as string | null)?.trim() || "none";

  if (!loan_date_raw) {
    redirect(`/dashboard/loans/${id}?error=Loan+date+required`);
  }
  if (!institution_name) {
    redirect(`/dashboard/loans/${id}?error=Institution+name+required`);
  }
  if (statusRaw !== "active" && statusRaw !== "historic") {
    redirect(`/dashboard/loans/${id}?error=Invalid+status`);
  }
  if (interestRateMode !== "none" && interestRateMode !== "fixed" && interestRateMode !== "indexed") {
    redirect(`/dashboard/loans/${id}?error=Invalid+interest+type`);
  }
  const is_active = statusRaw === "active";

  const existing = await prisma.loans.findFirst({
    where: { id, household_id: householdId },
    select: { id: true },
  });
  if (!existing) {
    redirect(`/dashboard/loans/${id}?error=Not+found`);
  }

  const loan_date = parseDateOnlyLocalNoon(loan_date_raw);
  if (!loan_date) {
    redirect(`/dashboard/loans/${id}?error=Invalid+loan+date`);
  }

  const loanAmountParsed = parseRequiredDecimal(formData.get("loan_amount") as string | null);
  if (!loanAmountParsed.ok) {
    redirect(`/dashboard/loans/${id}?error=${encodeURIComponent(loanAmountParsed.error)}`);
  }

  const monthlyParsed = parseNullableDecimal(
    formData.get("monthly_repayment_amount") as string | null,
    "Monthly repayment amount",
  );
  if (!monthlyParsed.ok) {
    redirect(`/dashboard/loans/${id}?error=${encodeURIComponent(monthlyParsed.error)}`);
  }

  const totalParsed = parseNullableDecimal(
    formData.get("total_repayment_amount") as string | null,
    "Total repayment amount",
  );
  if (!totalParsed.ok) {
    redirect(`/dashboard/loans/${id}?error=${encodeURIComponent(totalParsed.error)}`);
  }

  const dayParsed = parseRepaymentDay(formData.get("repayment_day_of_month") as string | null);
  if (!dayParsed.ok) {
    redirect(`/dashboard/loans/${id}?error=${encodeURIComponent(dayParsed.error)}`);
  }
  const interestRateParsed = parseNullablePercent(formData.get("interest_rate_percent") as string | null);
  if (!interestRateParsed.ok) {
    redirect(`/dashboard/loans/${id}?error=${encodeURIComponent(interestRateParsed.error)}`);
  }
  const interestDeltaParsed = parseNullableSignedPercent(
    formData.get("interest_rate_index_delta_percent") as string | null,
  );
  if (!interestDeltaParsed.ok) {
    redirect(`/dashboard/loans/${id}?error=${encodeURIComponent(interestDeltaParsed.error)}`);
  }
  const interestLinkedIndex = (formData.get("interest_rate_linked_index") as string | null)?.trim() || null;

  let interest_rate_percent: string | null = null;
  let interest_rate_linked_index: string | null = null;
  let interest_rate_index_delta_percent: string | null = null;
  if (interestRateMode === "fixed") {
    if (!interestRateParsed.value) {
      redirect(`/dashboard/loans/${id}?error=Interest+rate+required+for+fixed+interest`);
    }
    interest_rate_percent = interestRateParsed.value;
  } else if (interestRateMode === "indexed") {
    if (!interestLinkedIndex) {
      redirect(`/dashboard/loans/${id}?error=Linked+index+required+for+indexed+interest`);
    }
    if (!interestDeltaParsed.value) {
      redirect(`/dashboard/loans/${id}?error=Interest+delta+required+for+indexed+interest`);
    }
    interest_rate_linked_index = interestLinkedIndex;
    interest_rate_index_delta_percent = interestDeltaParsed.value;
  }

  let maturity_date: Date | null = null;
  if (maturity_date_raw) {
    const parsed = parseDateOnlyLocalNoon(maturity_date_raw);
    if (!parsed) {
      redirect(`/dashboard/loans/${id}?error=Invalid+maturity+date`);
    }
    maturity_date = parsed;
  }

  const extras = parseLoanProfileFields(formData);
  if (!extras.ok) {
    redirect(`/dashboard/loans/${id}?error=${encodeURIComponent(extras.error)}`);
  }

  await prisma.loans.updateMany({
    where: { id, household_id: householdId },
    data: {
      loan_date,
      loan_amount: loanAmountParsed.value,
      currency: currency || "ILS",
      institution_name,
      loan_number,
      loan_page_url: extras.loan_page_url,
      repayment_type: extras.repayment_type,
      term_months: extras.term_months,
      linked_product_name: extras.linked_product_name,
      linked_product_number: extras.linked_product_number,
      interest_rate_percent,
      interest_rate_linked_index,
      interest_rate_index_delta_percent,
      monthly_repayment_amount: monthlyParsed.value,
      repayment_day_of_month: dayParsed.value,
      maturity_date,
      total_repayment_amount: totalParsed.value,
      purpose,
      notes,
      is_active,
    },
  });

  revalidatePath("/dashboard/loans");
  revalidatePath(`/dashboard/loans/${id}`);
  revalidatePath("/dashboard/upcoming-renewals");
  redirect(`/dashboard/loans/${id}?updated=1`);
}

function parseActivityNote(raw: string | null): { ok: true; value: string | null } | { ok: false; error: string } {
  return parseOptionalLabel(raw, 2000, "Note is too long");
}

function parseActivityAmount(raw: string | null, label: string): { ok: true; value: string } | { ok: false; error: string } {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) return { ok: false, error: `${label} is required` };
  const n = parseMoneyInput(trimmed);
  if (n == null) return { ok: false, error: `${label} must be a number, such as 80,716.00` };
  return { ok: true, value: n.toFixed(2) };
}

async function loanInHousehold(householdId: string, loanId: string) {
  return prisma.loans.findFirst({
    where: { id: loanId, household_id: householdId },
    select: { id: true, currency: true },
  });
}

function revalidateLoanActivity(loanId: string) {
  revalidatePath("/dashboard/loans");
  revalidatePath(`/dashboard/loans/${loanId}`);
  revalidatePath("/dashboard/events");
}

function parseRepaymentEventKind(raw: string | null): LoanRepaymentEventKind {
  const value = raw?.trim() ?? "";
  return isLoanRepaymentEventKind(value) ? value : "loan_repaid_partial";
}

export async function addLoanBalanceUpdate(formData: FormData) {
  await requireHouseholdMember();
  const householdId = await getCurrentHouseholdId();
  const loanId = (formData.get("loan_id") as string | null)?.trim() || "";
  if (!householdId || !loanId) redirect("/dashboard/loans?error=No+household");

  const dateRaw = (formData.get("as_of_date") as string | null)?.trim() || "";
  if (!dateRaw) redirect(`/dashboard/loans/${loanId}?error=Balance+date+required`);
  const asOfDate = parseDateOnlyLocalNoon(dateRaw);
  if (!asOfDate) redirect(`/dashboard/loans/${loanId}?error=Invalid+balance+date`);

  const amount = parseActivityAmount(formData.get("balance_amount") as string | null, "Balance");
  if (!amount.ok) redirect(`/dashboard/loans/${loanId}?error=${encodeURIComponent(amount.error)}`);
  const note = parseActivityNote(formData.get("note") as string | null);
  if (!note.ok) redirect(`/dashboard/loans/${loanId}?error=${encodeURIComponent(note.error)}`);

  const loan = await loanInHousehold(householdId, loanId);
  if (!loan) redirect(`/dashboard/loans/${loanId}?error=Not+found`);

  await prisma.loan_balance_updates.create({
    data: {
      id: crypto.randomUUID(),
      household_id: householdId,
      loan_id: loanId,
      as_of_date: asOfDate,
      balance_amount: amount.value,
      note: note.value,
    },
  });

  revalidateLoanActivity(loanId);
  redirect(`/dashboard/loans/${loanId}?activity=balance`);
}

export async function updateLoanBalanceUpdate(formData: FormData) {
  await requireHouseholdMember();
  const householdId = await getCurrentHouseholdId();
  const loanId = (formData.get("loan_id") as string | null)?.trim() || "";
  const id = (formData.get("id") as string | null)?.trim() || "";
  if (!householdId || !loanId || !id) redirect("/dashboard/loans?error=No+household");

  const dateRaw = (formData.get("as_of_date") as string | null)?.trim() || "";
  if (!dateRaw) redirect(`/dashboard/loans/${loanId}?editBalance=${id}&error=Balance+date+required`);
  const asOfDate = parseDateOnlyLocalNoon(dateRaw);
  if (!asOfDate) redirect(`/dashboard/loans/${loanId}?editBalance=${id}&error=Invalid+balance+date`);

  const amount = parseActivityAmount(formData.get("balance_amount") as string | null, "Balance");
  if (!amount.ok) redirect(`/dashboard/loans/${loanId}?editBalance=${id}&error=${encodeURIComponent(amount.error)}`);
  const note = parseActivityNote(formData.get("note") as string | null);
  if (!note.ok) redirect(`/dashboard/loans/${loanId}?editBalance=${id}&error=${encodeURIComponent(note.error)}`);

  const updated = await prisma.loan_balance_updates.updateMany({
    where: { id, loan_id: loanId, household_id: householdId },
    data: { as_of_date: asOfDate, balance_amount: amount.value, note: note.value },
  });
  if (updated.count === 0) redirect(`/dashboard/loans/${loanId}?error=Not+found`);

  revalidateLoanActivity(loanId);
  redirect(`/dashboard/loans/${loanId}?activity=balance`);
}

export async function deleteLoanBalanceUpdate(id: string, loanId: string) {
  await requireHouseholdMember();
  const householdId = await getCurrentHouseholdId();
  if (!householdId) return;
  await prisma.loan_balance_updates.deleteMany({
    where: { id, loan_id: loanId, household_id: householdId },
  });
  revalidatePath("/dashboard/loans");
  revalidatePath(`/dashboard/loans/${loanId}`);
}

export async function addLoanRepayment(formData: FormData) {
  await requireHouseholdMember();
  const householdId = await getCurrentHouseholdId();
  const loanId = (formData.get("loan_id") as string | null)?.trim() || "";
  if (!householdId || !loanId) redirect("/dashboard/loans?error=No+household");

  const dateRaw = (formData.get("paid_on") as string | null)?.trim() || "";
  if (!dateRaw) redirect(`/dashboard/loans/${loanId}?error=Repayment+date+required`);
  const paidOn = parseDateOnlyLocalNoon(dateRaw);
  if (!paidOn) redirect(`/dashboard/loans/${loanId}?error=Invalid+repayment+date`);

  const amount = parseActivityAmount(formData.get("amount") as string | null, "Amount");
  if (!amount.ok) redirect(`/dashboard/loans/${loanId}?error=${encodeURIComponent(amount.error)}`);
  if (Number(amount.value) <= 0) {
    redirect(`/dashboard/loans/${loanId}?error=Repayment+amount+must+be+greater+than+zero`);
  }
  const note = parseActivityNote(formData.get("note") as string | null);
  if (!note.ok) redirect(`/dashboard/loans/${loanId}?error=${encodeURIComponent(note.error)}`);

  const loan = await loanInHousehold(householdId, loanId);
  if (!loan) redirect(`/dashboard/loans/${loanId}?error=Not+found`);
  const eventKind = parseRepaymentEventKind(formData.get("event_kind") as string | null);

  await prisma.$transaction(async (tx) => {
    const event = await tx.financial_events.create({
      data: {
        household_id: householdId,
        event_date: paidOn,
        event_kind: eventKind,
        entity_kind: "loan",
        entity_id: loanId,
        amount: amount.value,
        currency: loan.currency,
        notes: note.value,
      },
      select: { id: true },
    });
    await tx.loan_repayments.create({
      data: {
        id: crypto.randomUUID(),
        household_id: householdId,
        loan_id: loanId,
        paid_on: paidOn,
        amount: amount.value,
        note: note.value,
        financial_event_id: event.id,
      },
    });
  });

  revalidateLoanActivity(loanId);
  redirect(`/dashboard/loans/${loanId}?activity=repayment`);
}

export async function updateLoanRepayment(formData: FormData) {
  await requireHouseholdMember();
  const householdId = await getCurrentHouseholdId();
  const loanId = (formData.get("loan_id") as string | null)?.trim() || "";
  const id = (formData.get("id") as string | null)?.trim() || "";
  if (!householdId || !loanId || !id) redirect("/dashboard/loans?error=No+household");

  const dateRaw = (formData.get("paid_on") as string | null)?.trim() || "";
  if (!dateRaw) redirect(`/dashboard/loans/${loanId}?editRepayment=${id}&error=Repayment+date+required`);
  const paidOn = parseDateOnlyLocalNoon(dateRaw);
  if (!paidOn) redirect(`/dashboard/loans/${loanId}?editRepayment=${id}&error=Invalid+repayment+date`);

  const amount = parseActivityAmount(formData.get("amount") as string | null, "Amount");
  if (!amount.ok) redirect(`/dashboard/loans/${loanId}?editRepayment=${id}&error=${encodeURIComponent(amount.error)}`);
  if (Number(amount.value) <= 0) {
    redirect(`/dashboard/loans/${loanId}?editRepayment=${id}&error=Repayment+amount+must+be+greater+than+zero`);
  }
  const note = parseActivityNote(formData.get("note") as string | null);
  if (!note.ok) redirect(`/dashboard/loans/${loanId}?editRepayment=${id}&error=${encodeURIComponent(note.error)}`);

  const loan = await loanInHousehold(householdId, loanId);
  if (!loan) redirect(`/dashboard/loans/${loanId}?error=Not+found`);
  const eventKind = parseRepaymentEventKind(formData.get("event_kind") as string | null);

  const existing = await prisma.loan_repayments.findFirst({
    where: { id, loan_id: loanId, household_id: householdId },
    select: { id: true, financial_event_id: true },
  });
  if (!existing) redirect(`/dashboard/loans/${loanId}?error=Not+found`);

  await prisma.$transaction(async (tx) => {
    let eventId = existing.financial_event_id;
    if (eventId) {
      await tx.financial_events.update({
        where: { id: eventId },
        data: {
          event_date: paidOn,
          event_kind: eventKind,
          entity_kind: "loan",
          entity_id: loanId,
          amount: amount.value,
          currency: loan.currency,
          notes: note.value,
        },
      });
    } else {
      const event = await tx.financial_events.create({
        data: {
          household_id: householdId,
          event_date: paidOn,
          event_kind: eventKind,
          entity_kind: "loan",
          entity_id: loanId,
          amount: amount.value,
          currency: loan.currency,
          notes: note.value,
        },
        select: { id: true },
      });
      eventId = event.id;
    }
    await tx.loan_repayments.update({
      where: { id: existing.id },
      data: {
        paid_on: paidOn,
        amount: amount.value,
        note: note.value,
        financial_event_id: eventId,
      },
    });
  });

  revalidateLoanActivity(loanId);
  redirect(`/dashboard/loans/${loanId}?activity=repayment`);
}

export async function deleteLoanRepayment(id: string, loanId: string) {
  await requireHouseholdMember();
  const householdId = await getCurrentHouseholdId();
  if (!householdId) return;
  const existing = await prisma.loan_repayments.findFirst({
    where: { id, loan_id: loanId, household_id: householdId },
    select: { id: true, financial_event_id: true },
  });
  if (!existing) return;
  if (existing.financial_event_id) {
    await prisma.financial_events.delete({ where: { id: existing.financial_event_id } });
  } else {
    await prisma.loan_repayments.delete({ where: { id: existing.id } });
  }
  revalidateLoanActivity(loanId);
}
