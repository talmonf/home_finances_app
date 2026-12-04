"use client";

import { FormEvent, useState } from "react";
import { HouseholdDateField } from "@/components/household-date-field";
import { useObfuscateSensitive } from "@/components/household-preferences-context";
import { SensitiveTextarea, SensitiveTextInput } from "@/components/sensitive-fields";
import { validateLoanForm, type LoanFieldErrors } from "@/lib/loan-form-validation";

type LoanFormInitialValues = {
  loan_date?: string | null;
  loan_amount?: string | null;
  currency?: string | null;
  institution_name?: string | null;
  loan_number?: string | null;
  loan_page_url?: string | null;
  repayment_type?: string | null;
  term_months?: number | null;
  linked_product_name?: string | null;
  linked_product_number?: string | null;
  interest_rate_mode?: "none" | "fixed" | "indexed";
  interest_rate_percent?: string | null;
  interest_rate_linked_index?: string | null;
  interest_rate_index_delta_percent?: string | null;
  monthly_repayment_amount?: string | null;
  repayment_day_of_month?: number | null;
  maturity_date?: string | null;
  total_repayment_amount?: string | null;
  purpose?: string | null;
  notes?: string | null;
  is_active?: boolean;
};

export function LoanForm({
  action,
  loanId,
  initial,
  uiLanguage = "en",
}: {
  action: (formData: FormData) => void | Promise<void>;
  loanId?: string;
  initial?: LoanFormInitialValues;
  uiLanguage?: "en" | "he";
}) {
  const isHebrew = uiLanguage === "he";
  const obfuscate = useObfuscateSensitive();
  const fieldClass = "w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100";
  const initialStatus = initial?.is_active === false ? "historic" : "active";
  const [status, setStatus] = useState<"active" | "historic">(initialStatus);
  const [interestRateMode, setInterestRateMode] = useState<"none" | "fixed" | "indexed">(
    initial?.interest_rate_mode ?? "none",
  );
  const [errors, setErrors] = useState<LoanFieldErrors>({});
  const [saving, setSaving] = useState(false);
  const errorNames = Object.keys(errors);

  function fieldMessage(name: string) {
    const message = errors[name];
    if (!message) return null;
    return (
      <p id={`${name}-error`} className="mt-1 text-xs text-rose-300" role="alert">
        {message}
      </p>
    );
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    const found = validateLoanForm(new FormData(event.currentTarget));
    if (event.defaultPrevented || Object.keys(found).length > 0) {
      event.preventDefault();
      setErrors(found);
      setSaving(false);
      const first = Object.keys(found)[0];
      if (first) document.getElementById(first)?.focus();
      return;
    }
    setErrors({});
    setSaving(true);
  }

  function onChange(event: FormEvent<HTMLFormElement>) {
    const name = (event.target as HTMLInputElement).name;
    if (!name || !errors[name]) return;
    setErrors((current) => {
      if (!current[name]) return current;
      const next = { ...current };
      delete next[name];
      return next;
    });
  }

  return (
    <form
      action={action}
      data-skip-global-submit-feedback=""
      onSubmit={onSubmit}
      onChange={onChange}
      className="grid gap-4 rounded-xl border border-slate-700 bg-slate-900/60 p-4 lg:grid-cols-2"
    >
      {loanId ? <input type="hidden" name="id" value={loanId} /> : null}

      <div>
        <label htmlFor="loan_date" className="mb-1 block text-xs font-medium text-slate-400">
          Loan date
        </label>
        <HouseholdDateField
          id="loan_date"
          name="loan_date"
          required
          defaultIsoYmd={initial?.loan_date ?? ""}
          className="w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100"
        />
        {fieldMessage("loan_date")}
      </div>

      <div>
        <label htmlFor="institution_name" className="mb-1 block text-xs font-medium text-slate-400">
          Loan institution
        </label>
        <SensitiveTextInput
          obfuscate={obfuscate}
          id="institution_name"
          name="institution_name"
          type="text"
          required
          value={initial?.institution_name ?? ""}
          className={fieldClass}
          aria-invalid={Boolean(errors.institution_name)}
          aria-describedby={errors.institution_name ? "institution_name-error" : undefined}
        />
        {fieldMessage("institution_name")}
      </div>

      <div>
        <label htmlFor="loan_number" className="mb-1 block text-xs font-medium text-slate-400">
          Loan #
        </label>
        <SensitiveTextInput
          obfuscate={obfuscate}
          id="loan_number"
          name="loan_number"
          type="text"
          value={initial?.loan_number ?? ""}
          className={fieldClass}
          aria-invalid={Boolean(errors.loan_number)}
          aria-describedby={errors.loan_number ? "loan_number-error" : undefined}
        />
        {fieldMessage("loan_number")}
      </div>

      <div className="lg:col-span-2">
        <label htmlFor="loan_page_url" className="mb-1 block text-xs font-medium text-slate-400">
          {isHebrew ? "עמוד ההלוואה" : "Loan page"}
        </label>
        <SensitiveTextInput
          obfuscate={obfuscate}
          id="loan_page_url"
          name="loan_page_url"
          type="text"
          inputMode="url"
          value={initial?.loan_page_url ?? ""}
          className={fieldClass}
          placeholder="https://"
          aria-invalid={Boolean(errors.loan_page_url)}
          aria-describedby={errors.loan_page_url ? "loan_page_url-error" : undefined}
        />
        {fieldMessage("loan_page_url")}
        {initial?.loan_page_url && !obfuscate ? (
          <a
            href={initial.loan_page_url}
            target="_blank"
            rel="noreferrer"
            className="mt-1 inline-block text-xs text-sky-400 hover:text-sky-300"
          >
            {isHebrew ? "פתיחת עמוד ההלוואה" : "Open loan page"}
          </a>
        ) : (
          <p className="mt-1 text-xs text-slate-500">
            {isHebrew ? "קישור לעמוד ההלוואה אצל הגוף המלווה." : "Link to this loan on the lender's site."}
          </p>
        )}
      </div>

      <div>
        <label htmlFor="repayment_type" className="mb-1 block text-xs font-medium text-slate-400">
          {isHebrew ? "סוג גבייה" : "Repayment type"}
        </label>
        <select
          id="repayment_type"
          name="repayment_type"
          defaultValue={initial?.repayment_type || ""}
          className="w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100"
          aria-invalid={Boolean(errors.repayment_type)}
          aria-describedby={errors.repayment_type ? "repayment_type-error" : undefined}
        >
          <option value="">{isHebrew ? "לא צוין" : "Not specified"}</option>
          <option value="regular">{isHebrew ? "החזר חודשי רגיל" : "Regular monthly"}</option>
          <option value="interest_only">{isHebrew ? "ריבית בלבד" : "Interest only"}</option>
          <option value="balloon">{isHebrew ? "גישור (בלון)" : "Balloon"}</option>
        </select>
        {fieldMessage("repayment_type")}
        <p className="mt-1 text-xs text-slate-500">
          {isHebrew
            ? "ריבית בלבד: קרן בסוף התקופה. גישור: ללא תשלום עד הפירעון הסופי."
            : "Interest only pays the principal at the end. Balloon pays nothing until the final date."}
        </p>
      </div>

      <div>
        <label htmlFor="term_months" className="mb-1 block text-xs font-medium text-slate-400">
          {isHebrew ? "תקופה (חודשים)" : "Term (months)"}
        </label>
        <input
          id="term_months"
          name="term_months"
          type="number"
          min={1}
          max={600}
          defaultValue={initial?.term_months ?? ""}
          className="w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100"
          aria-invalid={Boolean(errors.term_months)}
          aria-describedby={errors.term_months ? "term_months-error" : undefined}
        />
        {fieldMessage("term_months")}
      </div>

      <div>
        <label htmlFor="linked_product_name" className="mb-1 block text-xs font-medium text-slate-400">
          {isHebrew ? "מוצר מקושר" : "Linked product"}
        </label>
        <SensitiveTextInput
          obfuscate={obfuscate}
          id="linked_product_name"
          name="linked_product_name"
          type="text"
          value={initial?.linked_product_name ?? ""}
          className={fieldClass}
          placeholder={isHebrew ? "למשל קרן השתלמות" : "For example, a savings fund"}
          aria-invalid={Boolean(errors.linked_product_name)}
          aria-describedby={errors.linked_product_name ? "linked_product_name-error" : undefined}
        />
        {fieldMessage("linked_product_name")}
      </div>

      <div>
        <label htmlFor="linked_product_number" className="mb-1 block text-xs font-medium text-slate-400">
          {isHebrew ? "מס' קופה / פוליסה" : "Fund / policy number"}
        </label>
        <SensitiveTextInput
          obfuscate={obfuscate}
          id="linked_product_number"
          name="linked_product_number"
          type="text"
          value={initial?.linked_product_number ?? ""}
          className={fieldClass}
          aria-invalid={Boolean(errors.linked_product_number)}
          aria-describedby={errors.linked_product_number ? "linked_product_number-error" : undefined}
        />
        {fieldMessage("linked_product_number")}
      </div>

      <div>
        <label htmlFor="interest_rate_mode" className="mb-1 block text-xs font-medium text-slate-400">
          Interest type
        </label>
        <select
          id="interest_rate_mode"
          name="interest_rate_mode"
          value={interestRateMode}
          onChange={(e) => {
            setInterestRateMode(e.target.value as "none" | "fixed" | "indexed");
            setErrors((current) => {
              const next = { ...current };
              delete next.interest_rate_mode;
              delete next.interest_rate_percent;
              delete next.interest_rate_linked_index;
              delete next.interest_rate_index_delta_percent;
              return next;
            });
          }}
          className="w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100"
          aria-invalid={Boolean(errors.interest_rate_mode)}
          aria-describedby={errors.interest_rate_mode ? "interest_rate_mode-error" : undefined}
        >
          <option value="none">Not specified</option>
          <option value="fixed">Fixed %</option>
          <option value="indexed">Linked to index + delta</option>
        </select>
        {fieldMessage("interest_rate_mode")}
      </div>

      {interestRateMode === "fixed" && (
        <div>
          <label htmlFor="interest_rate_percent" className="mb-1 block text-xs font-medium text-slate-400">
            Interest rate (%)
          </label>
          <SensitiveTextInput
            obfuscate={obfuscate}
            id="interest_rate_percent"
            name="interest_rate_percent"
            type="text"
            inputMode="decimal"
            required
            value={initial?.interest_rate_percent ?? ""}
            className={fieldClass}
            placeholder="4.50"
            aria-invalid={Boolean(errors.interest_rate_percent)}
            aria-describedby={errors.interest_rate_percent ? "interest_rate_percent-error" : undefined}
          />
          {fieldMessage("interest_rate_percent")}
        </div>
      )}

      {interestRateMode === "indexed" && (
        <>
          <div>
            <label htmlFor="interest_rate_linked_index" className="mb-1 block text-xs font-medium text-slate-400">
              Linked index
            </label>
            <SensitiveTextInput
              obfuscate={obfuscate}
              id="interest_rate_linked_index"
              name="interest_rate_linked_index"
              type="text"
              required
              value={initial?.interest_rate_linked_index ?? ""}
              className={fieldClass}
              placeholder="Prime"
              aria-invalid={Boolean(errors.interest_rate_linked_index)}
              aria-describedby={errors.interest_rate_linked_index ? "interest_rate_linked_index-error" : undefined}
            />
            {fieldMessage("interest_rate_linked_index")}
          </div>
          <div>
            <label
              htmlFor="interest_rate_index_delta_percent"
              className="mb-1 block text-xs font-medium text-slate-400"
            >
              Delta (%)
            </label>
            <SensitiveTextInput
              obfuscate={obfuscate}
              id="interest_rate_index_delta_percent"
              name="interest_rate_index_delta_percent"
              type="text"
              inputMode="decimal"
              required
              value={initial?.interest_rate_index_delta_percent ?? ""}
              className={fieldClass}
              placeholder="-1.00"
              aria-invalid={Boolean(errors.interest_rate_index_delta_percent)}
              aria-describedby={
                errors.interest_rate_index_delta_percent ? "interest_rate_index_delta_percent-error" : undefined
              }
            />
            {fieldMessage("interest_rate_index_delta_percent")}
          </div>
        </>
      )}

      <div>
        <label htmlFor="currency" className="mb-1 block text-xs font-medium text-slate-400">
          Currency
        </label>
        <select
          id="currency"
          name="currency"
          defaultValue={initial?.currency ?? "ILS"}
          className="w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100"
        >
          <option value="ILS">ILS</option>
          <option value="USD">USD</option>
          <option value="EUR">EUR</option>
        </select>
        {fieldMessage("currency")}
      </div>

      <div>
        <label htmlFor="loan_amount" className="mb-1 block text-xs font-medium text-slate-400">
          Loan amount
        </label>
        <SensitiveTextInput
          obfuscate={obfuscate}
          id="loan_amount"
          name="loan_amount"
          type="text"
          inputMode="decimal"
          required
          value={initial?.loan_amount ?? ""}
          className={fieldClass}
          placeholder="0.00"
          aria-invalid={Boolean(errors.loan_amount)}
          aria-describedby={errors.loan_amount ? "loan_amount-error" : undefined}
        />
        {fieldMessage("loan_amount")}
      </div>

      <div>
        <label htmlFor="monthly_repayment_amount" className="mb-1 block text-xs font-medium text-slate-400">
          Monthly repayment amount
        </label>
        <SensitiveTextInput
          obfuscate={obfuscate}
          id="monthly_repayment_amount"
          name="monthly_repayment_amount"
          type="text"
          inputMode="decimal"
          value={initial?.monthly_repayment_amount ?? ""}
          className={fieldClass}
          placeholder="0.00"
          aria-invalid={Boolean(errors.monthly_repayment_amount)}
          aria-describedby={errors.monthly_repayment_amount ? "monthly_repayment_amount-error" : undefined}
        />
        {fieldMessage("monthly_repayment_amount")}
      </div>

      <div>
        <label htmlFor="repayment_day_of_month" className="mb-1 block text-xs font-medium text-slate-400">
          Repayment day of month (1–31)
        </label>
        <input
          id="repayment_day_of_month"
          name="repayment_day_of_month"
          type="number"
          min={1}
          max={31}
          defaultValue={initial?.repayment_day_of_month ?? ""}
          className="w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100"
          aria-invalid={Boolean(errors.repayment_day_of_month)}
          aria-describedby={errors.repayment_day_of_month ? "repayment_day_of_month-error" : undefined}
        />
        {fieldMessage("repayment_day_of_month")}
      </div>

      <div>
        <label htmlFor="maturity_date" className="mb-1 block text-xs font-medium text-slate-400">
          Final payoff date (maturity)
        </label>
        <HouseholdDateField
          id="maturity_date"
          name="maturity_date"
          defaultIsoYmd={initial?.maturity_date ?? ""}
          className="w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100"
        />
        {fieldMessage("maturity_date")}
      </div>

      <div>
        <label htmlFor="total_repayment_amount" className="mb-1 block text-xs font-medium text-slate-400">
          Total repayment amount
        </label>
        <SensitiveTextInput
          obfuscate={obfuscate}
          id="total_repayment_amount"
          name="total_repayment_amount"
          type="text"
          inputMode="decimal"
          value={initial?.total_repayment_amount ?? ""}
          className={fieldClass}
          placeholder="148,115.18"
          aria-invalid={Boolean(errors.total_repayment_amount)}
          aria-describedby={errors.total_repayment_amount ? "total_repayment_amount-error" : undefined}
        />
        {fieldMessage("total_repayment_amount")}
      </div>

      <div className="lg:col-span-2">
        <label htmlFor="purpose" className="mb-1 block text-xs font-medium text-slate-400">
          Loan purpose
        </label>
        <SensitiveTextarea
          obfuscate={obfuscate}
          id="purpose"
          name="purpose"
          rows={2}
          value={initial?.purpose ?? ""}
          className={fieldClass}
          aria-invalid={Boolean(errors.purpose)}
          aria-describedby={errors.purpose ? "purpose-error" : undefined}
        />
        {fieldMessage("purpose")}
      </div>

      <div className="lg:col-span-2">
        <label htmlFor="notes" className="mb-1 block text-xs font-medium text-slate-400">
          Notes
        </label>
        <SensitiveTextarea
          obfuscate={obfuscate}
          id="notes"
          name="notes"
          rows={3}
          value={initial?.notes ?? ""}
          className={fieldClass}
          aria-invalid={Boolean(errors.notes)}
          aria-describedby={errors.notes ? "notes-error" : undefined}
        />
        {fieldMessage("notes")}
      </div>

      <div>
        <label htmlFor="status" className="mb-1 block text-xs font-medium text-slate-400">
          {isHebrew ? "סטטוס" : "Status"}
        </label>
        <select
          id="status"
          name="status"
          value={status}
          onChange={(e) => setStatus(e.target.value as "active" | "historic")}
          className="w-full max-w-md rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100"
        >
          <option value="active">{isHebrew ? "פעיל" : "Active"}</option>
          <option value="historic">{isHebrew ? "היסטורי / סולק" : "Paid off / historic"}</option>
        </select>
        {fieldMessage("status")}
      </div>

      {errorNames.length > 0 ? (
        <div className="rounded-lg border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-sm text-rose-200 lg:col-span-2" role="alert">
          {isHebrew ? "יש לתקן את השדות המסומנים לפני השמירה." : "Fix the highlighted fields before saving. The form stays filled."}
        </div>
      ) : null}

      <div className="flex items-end lg:col-span-2">
        <button
          type="submit"
          disabled={saving}
          className="rounded-lg bg-sky-500 px-4 py-2 text-sm font-semibold text-slate-950 shadow-sm transition hover:bg-sky-400 disabled:opacity-60"
        >
          {saving
            ? isHebrew
              ? "שומר..."
              : "Saving..."
            : loanId
              ? isHebrew
                ? "שמירת שינויים"
                : "Save changes"
              : isHebrew
                ? "הוספת הלוואה"
                : "Add loan"}
        </button>
      </div>
    </form>
  );
}
