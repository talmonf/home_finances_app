"use client";

import { useState } from "react";
import { HouseholdDateField } from "@/components/household-date-field";
import { useObfuscateSensitive } from "@/components/household-preferences-context";
import { SensitiveTextarea, SensitiveTextInput } from "@/components/sensitive-fields";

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

  return (
    <form
      action={action}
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
        />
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
        />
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
        />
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
        >
          <option value="">{isHebrew ? "לא צוין" : "Not specified"}</option>
          <option value="regular">{isHebrew ? "החזר חודשי רגיל" : "Regular monthly"}</option>
          <option value="interest_only">{isHebrew ? "ריבית בלבד" : "Interest only"}</option>
          <option value="balloon">{isHebrew ? "גישור (בלון)" : "Balloon"}</option>
        </select>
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
        />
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
        />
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
        />
      </div>

      <div>
        <label htmlFor="interest_rate_mode" className="mb-1 block text-xs font-medium text-slate-400">
          Interest type
        </label>
        <select
          id="interest_rate_mode"
          name="interest_rate_mode"
          value={interestRateMode}
          onChange={(e) => setInterestRateMode(e.target.value as "none" | "fixed" | "indexed")}
          className="w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100"
        >
          <option value="none">Not specified</option>
          <option value="fixed">Fixed %</option>
          <option value="indexed">Linked to index + delta</option>
        </select>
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
          />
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
            />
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
            />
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
        />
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
        />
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
        />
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
          placeholder="0.00"
        />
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
        />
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
        />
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
      </div>

      <div className="flex items-end lg:col-span-2">
        <button
          type="submit"
          className="rounded-lg bg-sky-500 px-4 py-2 text-sm font-semibold text-slate-950 shadow-sm transition hover:bg-sky-400"
        >
          {loanId ? (isHebrew ? "שמירת שינויים" : "Save changes") : isHebrew ? "הוספת הלוואה" : "Add loan"}
        </button>
      </div>
    </form>
  );
}
