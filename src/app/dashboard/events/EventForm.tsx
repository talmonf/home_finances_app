"use client";

import { useMemo, useState } from "react";
import { HouseholdDateField } from "@/components/household-date-field";
import { useObfuscateSensitive } from "@/components/household-preferences-context";
import { SensitiveTextarea, SensitiveTextInput } from "@/components/sensitive-fields";
import {
  FINANCIAL_EVENT_KINDS,
  entityKindsForEvent,
  financialEntityKindLabel,
  financialEventKindLabel,
  type FinancialEntityKind,
  type FinancialEntityOption,
  type FinancialEventKind,
} from "@/lib/financial-event-catalog";

const CURRENCY_CHOICES = ["ILS", "USD", "EUR", "GBP"] as const;

type EventFormInitial = {
  event_kind?: FinancialEventKind;
  title?: string | null;
  entity_kind?: FinancialEntityKind;
  entity_id?: string | null;
  event_date?: string | null;
  amount?: string | null;
  currency?: string | null;
  notes?: string | null;
};

export function EventForm({
  action,
  eventId,
  initial,
  options,
  defaultCurrency,
  uiLanguage = "en",
  returnTo,
}: {
  action: (formData: FormData) => void | Promise<void>;
  eventId?: string;
  initial?: EventFormInitial;
  options: Record<FinancialEntityKind, FinancialEntityOption[]>;
  defaultCurrency: string;
  uiLanguage?: "en" | "he";
  returnTo?: string | null;
}) {
  const isHebrew = uiLanguage === "he";
  const obfuscate = useObfuscateSensitive();
  const fieldClass = "w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100";
  const startingKind = initial?.event_kind ?? "loan_taken";
  const startingAllowed = entityKindsForEvent(startingKind);
  const [eventKind, setEventKind] = useState<FinancialEventKind>(startingKind);
  const [entityKind, setEntityKind] = useState<FinancialEntityKind>(
    initial?.entity_kind && startingAllowed.includes(initial.entity_kind) ? initial.entity_kind : startingAllowed[0],
  );
  const [entityId, setEntityId] = useState(initial?.entity_id ?? "");

  const allowedKinds = entityKindsForEvent(eventKind);
  const records = options[entityKind] ?? [];
  const currencyChoices = useMemo(() => {
    const current = (initial?.currency ?? defaultCurrency).toUpperCase();
    return (CURRENCY_CHOICES as readonly string[]).includes(current) ? [...CURRENCY_CHOICES] : [...CURRENCY_CHOICES, current];
  }, [defaultCurrency, initial?.currency]);

  function changeEventKind(next: FinancialEventKind) {
    const nextAllowed = entityKindsForEvent(next);
    setEventKind(next);
    const nextEntityKind = nextAllowed.includes(entityKind) ? entityKind : nextAllowed[0];
    setEntityKind(nextEntityKind);
    const nextRecords = options[nextEntityKind] ?? [];
    if (!nextRecords.some((row) => row.id === entityId)) setEntityId("");
  }

  function changeEntityKind(next: FinancialEntityKind) {
    setEntityKind(next);
    const nextRecords = options[next] ?? [];
    if (!nextRecords.some((row) => row.id === entityId)) setEntityId("");
  }

  return (
    <form action={action} className="grid gap-4 rounded-xl border border-slate-700 bg-slate-900/60 p-4 lg:grid-cols-2">
      {eventId ? <input type="hidden" name="id" value={eventId} /> : null}
      {returnTo ? <input type="hidden" name="return_to" value={returnTo} /> : null}

      <div>
        <label htmlFor="event_kind" className="mb-1 block text-xs font-medium text-slate-400">
          {isHebrew ? "מה קרה" : "What happened"}
        </label>
        <select
          id="event_kind"
          name="event_kind"
          required
          value={eventKind}
          onChange={(event) => changeEventKind(event.target.value as FinancialEventKind)}
          className={fieldClass}
        >
          {FINANCIAL_EVENT_KINDS.map((kind) => (
            <option key={kind} value={kind}>
              {financialEventKindLabel(kind, isHebrew)}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="event_date" className="mb-1 block text-xs font-medium text-slate-400">
          {isHebrew ? "תאריך" : "Date"}
        </label>
        <HouseholdDateField
          id="event_date"
          name="event_date"
          required
          defaultIsoYmd={initial?.event_date ?? ""}
          className={fieldClass}
        />
      </div>

      {allowedKinds.length > 1 ? (
        <div>
          <label htmlFor="entity_kind" className="mb-1 block text-xs font-medium text-slate-400">
            {isHebrew ? "סוג רשומה" : "Record type"}
          </label>
          <select
            id="entity_kind"
            name="entity_kind"
            required
            value={entityKind}
            onChange={(event) => changeEntityKind(event.target.value as FinancialEntityKind)}
            className={fieldClass}
          >
            {allowedKinds.map((kind) => (
              <option key={kind} value={kind}>
                {financialEntityKindLabel(kind, isHebrew)}
              </option>
            ))}
          </select>
        </div>
      ) : (
        <input type="hidden" name="entity_kind" value={entityKind} />
      )}

      <div className={allowedKinds.length > 1 ? "" : "lg:col-span-2"}>
        <label htmlFor="entity_id" className="mb-1 block text-xs font-medium text-slate-400">
          {isHebrew ? "רשומה מקושרת" : "Linked record"}
        </label>
        <select
          id="entity_id"
          name="entity_id"
          required
          value={entityId}
          onChange={(event) => setEntityId(event.target.value)}
          className={fieldClass}
        >
          <option value="">{isHebrew ? "בחירה" : "Choose"}</option>
          {records.map((row) => (
            <option key={row.id} value={row.id}>
              {row.label}
            </option>
          ))}
        </select>
      </div>

      <div className="lg:col-span-2">
        <label htmlFor="title" className="mb-1 block text-xs font-medium text-slate-400">
          {eventKind === "other"
            ? isHebrew
              ? "מה קרה"
              : "What happened"
            : isHebrew
              ? "כותרת (אופציונלי)"
              : "Title (optional)"}
        </label>
        <SensitiveTextInput
          obfuscate={obfuscate}
          id="title"
          name="title"
          type="text"
          required={eventKind === "other"}
          maxLength={200}
          value={initial?.title ?? ""}
          className={fieldClass}
        />
      </div>

      <div>
        <label htmlFor="amount" className="mb-1 block text-xs font-medium text-slate-400">
          {isHebrew ? "סכום (אופציונלי)" : "Amount (optional)"}
        </label>
        <input
          id="amount"
          name="amount"
          type="number"
          min="0"
          step="0.01"
          defaultValue={initial?.amount ?? ""}
          className={fieldClass}
        />
      </div>

      <div>
        <label htmlFor="currency" className="mb-1 block text-xs font-medium text-slate-400">
          {isHebrew ? "מטבע" : "Currency"}
        </label>
        <select
          id="currency"
          name="currency"
          defaultValue={(initial?.currency ?? defaultCurrency).toUpperCase()}
          className={fieldClass}
        >
          {currencyChoices.map((code) => (
            <option key={code} value={code}>
              {code}
            </option>
          ))}
        </select>
      </div>

      <div className="lg:col-span-2">
        <label htmlFor="notes" className="mb-1 block text-xs font-medium text-slate-400">
          {isHebrew ? "הערות (אופציונלי)" : "Notes (optional)"}
        </label>
        <SensitiveTextarea
          obfuscate={obfuscate}
          id="notes"
          name="notes"
          rows={3}
          maxLength={4000}
          value={initial?.notes ?? ""}
          className={fieldClass}
        />
      </div>

      <div className="flex items-end">
        <button
          type="submit"
          className="rounded-lg bg-sky-500 px-4 py-2 text-sm font-semibold text-slate-950 shadow-sm transition hover:bg-sky-400"
        >
          {eventId ? (isHebrew ? "שמירת אירוע" : "Save event") : isHebrew ? "דיווח על אירוע" : "Report event"}
        </button>
      </div>
    </form>
  );
}
