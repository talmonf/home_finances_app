"use client";

import { useState } from "react";
import { HouseholdDateField } from "@/components/household-date-field";
import { PendingSubmitButtonWithSpinner } from "@/components/pending-submit-button-with-spinner";
import type { TherapyClientHoldReason } from "@/generated/prisma/enums";
import {
  deleteTherapyClientHoldPeriod,
  updateTherapyClientHoldPeriod,
} from "../actions";

const HOLD_REASONS: TherapyClientHoldReason[] = ["hospital", "other"];

const fieldClass = "w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100";
const saveBtnClass =
  "inline-flex w-fit items-center rounded-lg bg-sky-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-50";
const deleteBtnClass =
  "inline-flex items-center rounded-lg border border-rose-700 px-3 py-2 text-sm text-rose-300 hover:bg-rose-950/50 disabled:cursor-not-allowed disabled:opacity-60";
const editBtnClass =
  "rounded border border-slate-600 px-2 py-1 text-xs text-slate-300 hover:bg-slate-800";
const cancelBtnClass =
  "inline-flex items-center rounded-lg border border-slate-600 px-3 py-2 text-sm text-slate-300 hover:bg-slate-800";

export type TherapyClientHoldHistoryRow = {
  id: string;
  startedOnIso: string;
  endedOnIso: string;
  startedOnLabel: string;
  endedOnLabel: string;
  reason: TherapyClientHoldReason | null;
  reasonLabel: string;
  notes: string | null;
};

export type TherapyClientHoldHistoryLabels = {
  title: string;
  empty: string;
  colStart: string;
  colReturned: string;
  colReason: string;
  colNotes: string;
  colActions: string;
  edit: string;
  cancel: string;
  save: string;
  delete: string;
  notesPlaceholder: string;
  reasonNone: string;
  reasonHospital: string;
  reasonOther: string;
  pendingLabel: string;
};

function reasonLabel(
  labels: TherapyClientHoldHistoryLabels,
  reason: TherapyClientHoldReason | null,
): string {
  if (reason === "hospital") return labels.reasonHospital;
  if (reason === "other") return labels.reasonOther;
  return labels.reasonNone;
}

export function TherapyClientHoldHistoryTable({
  rows,
  obfuscate,
  clientId,
  redirectOnError,
  labels,
}: {
  rows: TherapyClientHoldHistoryRow[];
  obfuscate: boolean;
  clientId: string;
  redirectOnError: string;
  labels: TherapyClientHoldHistoryLabels;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const editing = rows.find((row) => row.id === editingId) ?? null;

  return (
    <div className="space-y-3 border-t border-slate-800 pt-3">
      <h3 className="text-sm font-semibold text-slate-200">{labels.title}</h3>
      {rows.length === 0 ? (
        <p className="text-sm text-slate-500">{labels.empty}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[28rem] border-collapse text-left text-sm text-slate-200">
            <thead>
              <tr className="border-b border-slate-700 text-xs text-slate-400">
                <th className="py-2 pr-3 font-medium">{labels.colStart}</th>
                <th className="py-2 pr-3 font-medium">{labels.colReturned}</th>
                <th className="py-2 pr-3 font-medium">{labels.colReason}</th>
                <th className="py-2 pr-3 font-medium">{labels.colNotes}</th>
                {!obfuscate ? <th className="py-2 font-medium">{labels.colActions}</th> : null}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr
                  key={row.id}
                  className={`border-b border-slate-800 ${editingId === row.id ? "bg-slate-800/40" : ""}`}
                >
                  <td className="py-2 pr-3 whitespace-nowrap">{row.startedOnLabel}</td>
                  <td className="py-2 pr-3 whitespace-nowrap">{row.endedOnLabel}</td>
                  <td className="py-2 pr-3">{row.reasonLabel}</td>
                  <td className="py-2 pr-3 text-slate-400">{row.notes?.trim() ? row.notes : "—"}</td>
                  {!obfuscate ? (
                    <td className="py-2">
                      <button
                        type="button"
                        className={editBtnClass}
                        onClick={() => setEditingId(row.id)}
                      >
                        {labels.edit}
                      </button>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {editing && !obfuscate ? (
        <form
          key={editing.id}
          action={updateTherapyClientHoldPeriod}
          className="grid gap-3 rounded-lg border border-slate-700 bg-slate-950/40 p-3 md:grid-cols-2"
        >
          <input type="hidden" name="id" value={editing.id} />
          <input type="hidden" name="client_id" value={clientId} />
          <input type="hidden" name="redirect_on_error" value={redirectOnError} />
          <div className="space-y-1">
            <label htmlFor={`hold_hist_start_${editing.id}`} className="block text-xs text-slate-400">
              {labels.colStart}
            </label>
            <HouseholdDateField
              id={`hold_hist_start_${editing.id}`}
              name="started_on"
              required
              defaultIsoYmd={editing.startedOnIso}
              className={fieldClass}
            />
          </div>
          <div className="space-y-1">
            <label htmlFor={`hold_hist_end_${editing.id}`} className="block text-xs text-slate-400">
              {labels.colReturned}
            </label>
            <HouseholdDateField
              id={`hold_hist_end_${editing.id}`}
              name="ended_on"
              defaultIsoYmd={editing.endedOnIso}
              className={fieldClass}
            />
          </div>
          <div className="space-y-1">
            <label htmlFor={`hold_hist_reason_${editing.id}`} className="block text-xs text-slate-400">
              {labels.colReason}
            </label>
            <select
              id={`hold_hist_reason_${editing.id}`}
              name="reason"
              defaultValue={editing.reason ?? ""}
              className={fieldClass}
            >
              <option value="">{labels.reasonNone}</option>
              {HOLD_REASONS.map((r) => (
                <option key={r} value={r}>
                  {reasonLabel(labels, r)}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label htmlFor={`hold_hist_notes_${editing.id}`} className="block text-xs text-slate-400">
              {labels.colNotes}
            </label>
            <input
              id={`hold_hist_notes_${editing.id}`}
              name="notes"
              defaultValue={editing.notes ?? ""}
              placeholder={labels.notesPlaceholder}
              className={fieldClass}
            />
          </div>
          <div className="flex flex-wrap items-center gap-2 md:col-span-2">
            <PendingSubmitButtonWithSpinner
              label={labels.save}
              pendingLabel={labels.pendingLabel}
              className={saveBtnClass}
            />
            <PendingSubmitButtonWithSpinner
              label={labels.delete}
              pendingLabel={labels.pendingLabel}
              formAction={deleteTherapyClientHoldPeriod}
              className={deleteBtnClass}
            />
            <button type="button" className={cancelBtnClass} onClick={() => setEditingId(null)}>
              {labels.cancel}
            </button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
