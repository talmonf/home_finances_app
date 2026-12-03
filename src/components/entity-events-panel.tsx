import Link from "next/link";
import { ConfirmDeleteForm } from "@/components/confirm-delete";
import { deleteFinancialEvent } from "@/app/dashboard/events/actions";
import {
  getCurrentHouseholdDateDisplayFormat,
  getCurrentHouseholdId,
  getCurrentObfuscateSensitive,
  getCurrentUiLanguage,
  prisma,
} from "@/lib/auth";
import { formatHouseholdDate } from "@/lib/household-date-format";
import {
  financialEntityHref,
  financialEventSummary,
  isFinancialEntityKind,
  reportFinancialEventHref,
  type FinancialEntityKind,
} from "@/lib/financial-events";
import { formatDecimalAmountForDisplay, maskSensitiveText } from "@/lib/privacy-display";

export type EntityEventListItem = {
  id: string;
  event_date: Date;
  event_kind: string;
  title: string | null;
  amount: { toString(): string } | null;
  currency: string | null;
  notes: string | null;
};

export function EntityEventsPanel({
  entityKind,
  entityId,
  events,
  dateDisplayFormat,
  obfuscate,
  isHebrew,
  returnTo,
}: {
  entityKind: FinancialEntityKind;
  entityId: string;
  events: EntityEventListItem[];
  dateDisplayFormat: Awaited<ReturnType<typeof getCurrentHouseholdDateDisplayFormat>>;
  obfuscate: boolean;
  isHebrew: boolean;
  returnTo: string;
}) {
  const reportHref = reportFinancialEventHref(entityKind, entityId, returnTo);

  return (
    <section id={`event-entity-${entityId}`} className="space-y-3 rounded-xl border border-slate-700 bg-slate-950/40 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-sm font-medium text-slate-200">{isHebrew ? "אירועים" : "Events"}</h2>
        <Link href={reportHref} className="text-xs font-medium text-sky-400 hover:text-sky-300">
          {isHebrew ? "דיווח על אירוע" : "Report event"}
        </Link>
      </div>
      {events.length === 0 ? (
        <p className="text-xs text-slate-500">{isHebrew ? "אין אירועים לרשומה זו." : "No events for this record."}</p>
      ) : (
        <ul className="space-y-2">
          {events.map((event) => {
            const summary = financialEventSummary(event, isHebrew);
            return (
              <li key={event.id} className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-800 pb-2 last:border-0 last:pb-0">
                <div className="min-w-0 space-y-1">
                  <div className="text-sm text-slate-100">{maskSensitiveText(obfuscate, summary)}</div>
                  <div className="text-xs text-slate-400">
                    {formatHouseholdDate(event.event_date, dateDisplayFormat)}
                    {event.amount
                      ? ` · ${formatDecimalAmountForDisplay(obfuscate, event.amount, event.currency, isHebrew ? "he" : "en")}`
                      : ""}
                  </div>
                  {event.notes?.trim() ? (
                    <p className="text-xs text-slate-500">{maskSensitiveText(obfuscate, event.notes.trim())}</p>
                  ) : null}
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  <Link
                    href={`/dashboard/events/${event.id}?returnTo=${encodeURIComponent(returnTo)}`}
                    className="text-xs font-medium text-sky-400 hover:text-sky-300"
                  >
                    {isHebrew ? "עריכה" : "Edit"}
                  </Link>
                  <ConfirmDeleteForm action={deleteFinancialEvent}>
                    <input type="hidden" name="id" value={event.id} />
                    <input type="hidden" name="return_to" value={returnTo} />
                    <button type="submit" className="text-xs font-medium text-rose-400 hover:text-rose-300">
                      {isHebrew ? "מחיקה" : "Delete"}
                    </button>
                  </ConfirmDeleteForm>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export async function EntityEventsSection({
  entityKind,
  entityId,
  returnTo,
}: {
  entityKind: FinancialEntityKind;
  entityId: string;
  returnTo?: string;
}) {
  const householdId = await getCurrentHouseholdId();
  if (!householdId || !isFinancialEntityKind(entityKind)) return null;

  const [events, dateDisplayFormat, obfuscate, uiLanguage] = await Promise.all([
    prisma.financial_events.findMany({
      where: { household_id: householdId, entity_kind: entityKind, entity_id: entityId },
      orderBy: [{ event_date: "desc" }, { created_at: "desc" }],
    }),
    getCurrentHouseholdDateDisplayFormat(),
    getCurrentObfuscateSensitive(),
    getCurrentUiLanguage(),
  ]);

  return (
    <EntityEventsPanel
      entityKind={entityKind}
      entityId={entityId}
      events={events}
      dateDisplayFormat={dateDisplayFormat}
      obfuscate={obfuscate}
      isHebrew={uiLanguage === "he"}
      returnTo={returnTo ?? financialEntityHref(entityKind, entityId)}
    />
  );
}

export async function loadFinancialEventsForEntities(
  householdId: string,
  entityKind: FinancialEntityKind,
  entityIds: string[],
): Promise<Map<string, EntityEventListItem[]>> {
  const grouped = new Map<string, EntityEventListItem[]>();
  if (entityIds.length === 0) return grouped;
  const rows = await prisma.financial_events.findMany({
    where: { household_id: householdId, entity_kind: entityKind, entity_id: { in: entityIds } },
    orderBy: [{ event_date: "desc" }, { created_at: "desc" }],
  });
  for (const row of rows) {
    const list = grouped.get(row.entity_id) ?? [];
    list.push(row);
    grouped.set(row.entity_id, list);
  }
  return grouped;
}
