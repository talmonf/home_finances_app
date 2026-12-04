import Link from "next/link";
import { HouseholdDateField } from "@/components/household-date-field";
import { ConfirmDeleteForm } from "@/components/confirm-delete";
import { SensitiveTextInput } from "@/components/sensitive-fields";
import { maskSensitiveAmount, maskSensitiveText } from "@/lib/privacy-display";
import { formatHouseholdDate, type HouseholdDateDisplayFormat } from "@/lib/household-date-format";
import { isLoanRepaymentEventKind } from "@/lib/loan-repayment-events";
import { ActivityEntryForm } from "./ActivityEntryForm";
import {
  addLoanBalanceUpdate,
  addLoanRepayment,
  deleteLoanBalanceUpdate,
  deleteLoanRepayment,
  updateLoanBalanceUpdate,
  updateLoanRepayment,
} from "./actions";

const fieldClass = "w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100";

type BalanceRow = {
  id: string;
  as_of_date: Date;
  balance_amount: { toFixed(digits: number): string };
  note: string | null;
};

type RepaymentRow = {
  id: string;
  paid_on: Date;
  amount: { toFixed(digits: number): string };
  note: string | null;
  financial_event: { event_kind: string } | null;
};

function money(value: { toFixed(digits: number): string }, currency: string) {
  return `${Number(value.toFixed(2)).toLocaleString("en-IL", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} ${currency}`;
}

function dateToIsoYmd(value: Date) {
  const year = value.getUTCFullYear();
  const month = String(value.getUTCMonth() + 1).padStart(2, "0");
  const day = String(value.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function RepaymentKindField({
  id,
  defaultKind,
  isHebrew,
}: {
  id: string;
  defaultKind: string;
  isHebrew: boolean;
}) {
  return (
    <select id={id} name="event_kind" defaultValue={isLoanRepaymentEventKind(defaultKind) ? defaultKind : "loan_repaid_partial"} className={fieldClass}>
      <option value="loan_repaid_partial">{isHebrew ? "החזר חלקי" : "Partial repayment"}</option>
      <option value="loan_repaid_full">{isHebrew ? "החזר מלא" : "Paid in full"}</option>
    </select>
  );
}

export function LoanActivitySections({
  loanId,
  currency,
  balanceUpdates,
  repayments,
  dateDisplayFormat,
  obfuscate,
  isHebrew,
  editingBalanceId,
  editingRepaymentId,
}: {
  loanId: string;
  currency: string;
  balanceUpdates: BalanceRow[];
  repayments: RepaymentRow[];
  dateDisplayFormat: HouseholdDateDisplayFormat;
  obfuscate: boolean;
  isHebrew: boolean;
  editingBalanceId?: string | null;
  editingRepaymentId?: string | null;
}) {
  const loanHref = `/dashboard/loans/${loanId}`;

  return (
    <div className="space-y-8">
      <section className="space-y-3">
        <div>
          <h2 className="text-lg font-medium text-slate-200">
            {isHebrew ? "יתרה לפי תאריך" : "Balance updates"}
          </h2>
          <p className="text-xs text-slate-500">
            {isHebrew
              ? "רישום יתרת ההלוואה בתאריך מסוים, למשל אחרי עדכון מהגוף המלווה."
              : "Record the loan balance on a given date, for example after a statement from the lender."}
          </p>
        </div>
        <ActivityEntryForm
          action={addLoanBalanceUpdate}
          amountName="balance_amount"
          amountLabel={isHebrew ? "יתרה" : "Balance"}
          className="grid gap-3 rounded-xl border border-slate-700 bg-slate-900/60 p-4 md:grid-cols-4"
        >
          <input type="hidden" name="loan_id" value={loanId} />
          <div>
            <label htmlFor="as_of_date" className="mb-1 block text-xs font-medium text-slate-400">
              {isHebrew ? "תאריך" : "Date"}
            </label>
            <HouseholdDateField id="as_of_date" name="as_of_date" required className={fieldClass} />
          </div>
          <div>
            <label htmlFor="balance_amount" className="mb-1 block text-xs font-medium text-slate-400">
              {isHebrew ? "יתרה" : "Balance"}
            </label>
            <input id="balance_amount" name="balance_amount" type="text" inputMode="decimal" required className={fieldClass} placeholder="0.00" />
          </div>
          <div>
            <label htmlFor="balance_note" className="mb-1 block text-xs font-medium text-slate-400">
              {isHebrew ? "הערה" : "Note"}
            </label>
            <input id="balance_note" name="note" type="text" className={fieldClass} />
          </div>
          <div className="flex items-end">
            <button type="submit" className="rounded-lg bg-slate-700 px-3 py-2 text-sm text-slate-100 hover:bg-slate-600">
              {isHebrew ? "הוספת יתרה" : "Add balance"}
            </button>
          </div>
        </ActivityEntryForm>
        {balanceUpdates.length === 0 ? (
          <p className="text-sm text-slate-500">{isHebrew ? "אין עדכוני יתרה." : "No balance updates yet."}</p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-slate-700">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-700 bg-slate-800/80">
                  <th className="px-3 py-2 text-slate-300">{isHebrew ? "תאריך" : "Date"}</th>
                  <th className="px-3 py-2 text-slate-300">{isHebrew ? "יתרה" : "Balance"}</th>
                  <th className="px-3 py-2 text-slate-300">{isHebrew ? "הערה" : "Note"}</th>
                  <th className="px-3 py-2 text-slate-300">{isHebrew ? "פעולה" : "Action"}</th>
                </tr>
              </thead>
              <tbody>
                {balanceUpdates.map((row) =>
                  editingBalanceId === row.id ? (
                    <tr key={row.id} className="border-b border-slate-700/80">
                      <td colSpan={4} className="px-3 py-3">
                        <ActivityEntryForm
                          action={updateLoanBalanceUpdate}
                          amountName="balance_amount"
                          amountLabel={isHebrew ? "יתרה" : "Balance"}
                          className="grid gap-3 md:grid-cols-4"
                        >
                          <input type="hidden" name="loan_id" value={loanId} />
                          <input type="hidden" name="id" value={row.id} />
                          <HouseholdDateField
                            id={`edit-balance-date-${row.id}`}
                            name="as_of_date"
                            required
                            defaultIsoYmd={dateToIsoYmd(row.as_of_date)}
                            className={fieldClass}
                          />
                          <SensitiveTextInput
                            obfuscate={obfuscate}
                            id={`edit-balance-amount-${row.id}`}
                            name="balance_amount"
                            type="text"
                            inputMode="decimal"
                            required
                            value={row.balance_amount.toFixed(2)}
                            className={fieldClass}
                          />
                          <SensitiveTextInput
                            obfuscate={obfuscate}
                            id={`edit-balance-note-${row.id}`}
                            name="note"
                            type="text"
                            value={row.note ?? ""}
                            className={fieldClass}
                          />
                          <div className="flex items-center gap-3">
                            <button type="submit" className="rounded-lg bg-slate-700 px-3 py-2 text-sm text-slate-100 hover:bg-slate-600">
                              {isHebrew ? "שמירה" : "Save"}
                            </button>
                            <Link href={loanHref} className="text-xs text-slate-400 hover:text-slate-200">
                              {isHebrew ? "ביטול" : "Cancel"}
                            </Link>
                          </div>
                        </ActivityEntryForm>
                      </td>
                    </tr>
                  ) : (
                    <tr key={row.id} className="border-b border-slate-700/80">
                      <td className="px-3 py-2 text-slate-200">{formatHouseholdDate(row.as_of_date, dateDisplayFormat)}</td>
                      <td className="px-3 py-2 text-slate-300">{maskSensitiveAmount(obfuscate, money(row.balance_amount, currency))}</td>
                      <td className="px-3 py-2 text-slate-400">{maskSensitiveText(obfuscate, row.note) || "—"}</td>
                      <td className="px-3 py-2">
                        <div className="flex items-center gap-2 whitespace-nowrap">
                          <Link
                            href={`${loanHref}?editBalance=${row.id}`}
                            className="rounded-md border border-sky-500/60 px-2 py-1 text-xs font-medium text-sky-300 hover:bg-sky-500/10"
                          >
                            {isHebrew ? "עריכה" : "Edit"}
                          </Link>
                          <ConfirmDeleteForm
                            action={deleteLoanBalanceUpdate.bind(null, row.id, loanId)}
                            message={isHebrew ? "למחוק את עדכון היתרה? לא ניתן לבטל." : "Delete this balance update? This cannot be undone."}
                          >
                            <button type="submit" className="text-xs text-rose-400 hover:text-rose-300">
                              {isHebrew ? "מחיקה" : "Delete"}
                            </button>
                          </ConfirmDeleteForm>
                        </div>
                      </td>
                    </tr>
                  ),
                )}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="space-y-3">
        <div>
          <h2 className="text-lg font-medium text-slate-200">{isHebrew ? "החזרים" : "Repayments"}</h2>
          <p className="text-xs text-slate-500">
            {isHebrew
              ? "רישום תשלום נשמר גם כאירוע על ההלוואה: החזר חלקי או החזר מלא."
              : "A repayment is also saved as an event on this loan: a partial repayment or paid in full."}
          </p>
        </div>
        <ActivityEntryForm
          action={addLoanRepayment}
          amountName="amount"
          amountLabel={isHebrew ? "סכום" : "Amount"}
          className="grid gap-3 rounded-xl border border-slate-700 bg-slate-900/60 p-4 md:grid-cols-2 xl:grid-cols-5"
        >
          <input type="hidden" name="loan_id" value={loanId} />
          <div>
            <label htmlFor="paid_on" className="mb-1 block text-xs font-medium text-slate-400">
              {isHebrew ? "תאריך" : "Date"}
            </label>
            <HouseholdDateField id="paid_on" name="paid_on" required className={fieldClass} />
          </div>
          <div>
            <label htmlFor="repayment_amount" className="mb-1 block text-xs font-medium text-slate-400">
              {isHebrew ? "סכום" : "Amount"}
            </label>
            <input id="repayment_amount" name="amount" type="text" inputMode="decimal" required className={fieldClass} placeholder="0.00" />
          </div>
          <div>
            <label htmlFor="repayment_kind" className="mb-1 block text-xs font-medium text-slate-400">
              {isHebrew ? "סוג" : "Kind"}
            </label>
            <RepaymentKindField id="repayment_kind" defaultKind="loan_repaid_partial" isHebrew={isHebrew} />
          </div>
          <div>
            <label htmlFor="repayment_note" className="mb-1 block text-xs font-medium text-slate-400">
              {isHebrew ? "הערה" : "Note"}
            </label>
            <input id="repayment_note" name="note" type="text" className={fieldClass} />
          </div>
          <div className="flex items-end">
            <button type="submit" className="rounded-lg bg-slate-700 px-3 py-2 text-sm text-slate-100 hover:bg-slate-600">
              {isHebrew ? "הוספת החזר" : "Add repayment"}
            </button>
          </div>
        </ActivityEntryForm>
        {repayments.length === 0 ? (
          <p className="text-sm text-slate-500">{isHebrew ? "אין החזרים." : "No repayments yet."}</p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-slate-700">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-700 bg-slate-800/80">
                  <th className="px-3 py-2 text-slate-300">{isHebrew ? "תאריך" : "Date"}</th>
                  <th className="px-3 py-2 text-slate-300">{isHebrew ? "סכום" : "Amount"}</th>
                  <th className="px-3 py-2 text-slate-300">{isHebrew ? "סוג" : "Kind"}</th>
                  <th className="px-3 py-2 text-slate-300">{isHebrew ? "הערה" : "Note"}</th>
                  <th className="px-3 py-2 text-slate-300">{isHebrew ? "פעולה" : "Action"}</th>
                </tr>
              </thead>
              <tbody>
                {repayments.map((row) => {
                  const kind = row.financial_event?.event_kind ?? "loan_repaid_partial";
                  const kindLabel =
                    kind === "loan_repaid_full"
                      ? isHebrew
                        ? "החזר מלא"
                        : "Paid in full"
                      : isHebrew
                        ? "החזר חלקי"
                        : "Partial repayment";
                  return editingRepaymentId === row.id ? (
                    <tr key={row.id} className="border-b border-slate-700/80">
                      <td colSpan={5} className="px-3 py-3">
                        <ActivityEntryForm
                          action={updateLoanRepayment}
                          amountName="amount"
                          amountLabel={isHebrew ? "סכום" : "Amount"}
                          className="grid gap-3 md:grid-cols-2 xl:grid-cols-5"
                        >
                          <input type="hidden" name="loan_id" value={loanId} />
                          <input type="hidden" name="id" value={row.id} />
                          <HouseholdDateField
                            id={`edit-repayment-date-${row.id}`}
                            name="paid_on"
                            required
                            defaultIsoYmd={dateToIsoYmd(row.paid_on)}
                            className={fieldClass}
                          />
                          <SensitiveTextInput
                            obfuscate={obfuscate}
                            id={`edit-repayment-amount-${row.id}`}
                            name="amount"
                            type="text"
                            inputMode="decimal"
                            required
                            value={row.amount.toFixed(2)}
                            className={fieldClass}
                          />
                          <RepaymentKindField id={`edit-repayment-kind-${row.id}`} defaultKind={kind} isHebrew={isHebrew} />
                          <SensitiveTextInput
                            obfuscate={obfuscate}
                            id={`edit-repayment-note-${row.id}`}
                            name="note"
                            type="text"
                            value={row.note ?? ""}
                            className={fieldClass}
                          />
                          <div className="flex items-center gap-3">
                            <button type="submit" className="rounded-lg bg-slate-700 px-3 py-2 text-sm text-slate-100 hover:bg-slate-600">
                              {isHebrew ? "שמירה" : "Save"}
                            </button>
                            <Link href={loanHref} className="text-xs text-slate-400 hover:text-slate-200">
                              {isHebrew ? "ביטול" : "Cancel"}
                            </Link>
                          </div>
                        </ActivityEntryForm>
                      </td>
                    </tr>
                  ) : (
                    <tr key={row.id} className="border-b border-slate-700/80">
                      <td className="px-3 py-2 text-slate-200">{formatHouseholdDate(row.paid_on, dateDisplayFormat)}</td>
                      <td className="px-3 py-2 text-slate-300">{maskSensitiveAmount(obfuscate, money(row.amount, currency))}</td>
                      <td className="px-3 py-2 text-slate-400">{kindLabel}</td>
                      <td className="px-3 py-2 text-slate-400">{maskSensitiveText(obfuscate, row.note) || "—"}</td>
                      <td className="px-3 py-2">
                        <div className="flex items-center gap-2 whitespace-nowrap">
                          <Link
                            href={`${loanHref}?editRepayment=${row.id}`}
                            className="rounded-md border border-sky-500/60 px-2 py-1 text-xs font-medium text-sky-300 hover:bg-sky-500/10"
                          >
                            {isHebrew ? "עריכה" : "Edit"}
                          </Link>
                          <ConfirmDeleteForm
                            action={deleteLoanRepayment.bind(null, row.id, loanId)}
                            message={isHebrew ? "למחוק את ההחזר ואת האירוע שלו? לא ניתן לבטל." : "Delete this repayment and its event? This cannot be undone."}
                          >
                            <button type="submit" className="text-xs text-rose-400 hover:text-rose-300">
                              {isHebrew ? "מחיקה" : "Delete"}
                            </button>
                          </ConfirmDeleteForm>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
