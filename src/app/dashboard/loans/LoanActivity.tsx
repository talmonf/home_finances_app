import { HouseholdDateField } from "@/components/household-date-field";
import { ConfirmDeleteForm } from "@/components/confirm-delete";
import { maskSensitiveAmount, maskSensitiveText } from "@/lib/privacy-display";
import { formatHouseholdDate, type HouseholdDateDisplayFormat } from "@/lib/household-date-format";
import { addLoanBalanceUpdate, addLoanRepayment, deleteLoanBalanceUpdate, deleteLoanRepayment } from "./actions";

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
};

function money(value: { toFixed(digits: number): string }, currency: string) {
  return `${Number(value.toFixed(2)).toLocaleString("en-IL", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} ${currency}`;
}

export function LoanActivitySections({
  loanId,
  currency,
  balanceUpdates,
  repayments,
  dateDisplayFormat,
  obfuscate,
  isHebrew,
}: {
  loanId: string;
  currency: string;
  balanceUpdates: BalanceRow[];
  repayments: RepaymentRow[];
  dateDisplayFormat: HouseholdDateDisplayFormat;
  obfuscate: boolean;
  isHebrew: boolean;
}) {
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
        <form action={addLoanBalanceUpdate} className="grid gap-3 rounded-xl border border-slate-700 bg-slate-900/60 p-4 md:grid-cols-4">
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
        </form>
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
                {balanceUpdates.map((row) => (
                  <tr key={row.id} className="border-b border-slate-700/80">
                    <td className="px-3 py-2 text-slate-200">{formatHouseholdDate(row.as_of_date, dateDisplayFormat)}</td>
                    <td className="px-3 py-2 text-slate-300">{maskSensitiveAmount(obfuscate, money(row.balance_amount, currency))}</td>
                    <td className="px-3 py-2 text-slate-400">{maskSensitiveText(obfuscate, row.note) || "—"}</td>
                    <td className="px-3 py-2">
                      <ConfirmDeleteForm
                        action={deleteLoanBalanceUpdate.bind(null, row.id, loanId)}
                        message={isHebrew ? "למחוק את עדכון היתרה? לא ניתן לבטל." : "Delete this balance update? This cannot be undone."}
                      >
                        <button type="submit" className="text-xs text-rose-400 hover:text-rose-300">
                          {isHebrew ? "מחיקה" : "Delete"}
                        </button>
                      </ConfirmDeleteForm>
                    </td>
                  </tr>
                ))}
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
              ? "רישום תשלום בפועל: תאריך, סכום והערה. למשל ריבית חודשית או פירעון קרן."
              : "Record a payment you made: date, amount, and a note, such as monthly interest or a principal repayment."}
          </p>
        </div>
        <form action={addLoanRepayment} className="grid gap-3 rounded-xl border border-slate-700 bg-slate-900/60 p-4 md:grid-cols-4">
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
        </form>
        {repayments.length === 0 ? (
          <p className="text-sm text-slate-500">{isHebrew ? "אין החזרים." : "No repayments yet."}</p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-slate-700">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-700 bg-slate-800/80">
                  <th className="px-3 py-2 text-slate-300">{isHebrew ? "תאריך" : "Date"}</th>
                  <th className="px-3 py-2 text-slate-300">{isHebrew ? "סכום" : "Amount"}</th>
                  <th className="px-3 py-2 text-slate-300">{isHebrew ? "הערה" : "Note"}</th>
                  <th className="px-3 py-2 text-slate-300">{isHebrew ? "פעולה" : "Action"}</th>
                </tr>
              </thead>
              <tbody>
                {repayments.map((row) => (
                  <tr key={row.id} className="border-b border-slate-700/80">
                    <td className="px-3 py-2 text-slate-200">{formatHouseholdDate(row.paid_on, dateDisplayFormat)}</td>
                    <td className="px-3 py-2 text-slate-300">{maskSensitiveAmount(obfuscate, money(row.amount, currency))}</td>
                    <td className="px-3 py-2 text-slate-400">{maskSensitiveText(obfuscate, row.note) || "—"}</td>
                    <td className="px-3 py-2">
                      <ConfirmDeleteForm
                        action={deleteLoanRepayment.bind(null, row.id, loanId)}
                        message={isHebrew ? "למחוק את ההחזר? לא ניתן לבטל." : "Delete this repayment? This cannot be undone."}
                      >
                        <button type="submit" className="text-xs text-rose-400 hover:text-rose-300">
                          {isHebrew ? "מחיקה" : "Delete"}
                        </button>
                      </ConfirmDeleteForm>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
