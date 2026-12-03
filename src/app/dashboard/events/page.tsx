import {
  prisma,
  requireHouseholdMember,
  getCurrentHouseholdId,
  getCurrentHouseholdDateDisplayFormat,
  getCurrentObfuscateSensitive,
  getCurrentUiLanguage,
} from "@/lib/auth";
import { formatHouseholdDate } from "@/lib/household-date-format";
import { formatDecimalAmountForDisplay, maskSensitiveText } from "@/lib/privacy-display";
import { DashboardAddButton } from "@/components/dashboard-add-button";
import { DashboardModal } from "@/components/dashboard-modal";
import { ConfirmDeleteForm } from "@/components/confirm-delete";
import Link from "next/link";
import { redirect } from "next/navigation";
import {
  FINANCIAL_EVENT_KINDS,
  defaultEventKindForEntity,
  financialEntityKindLabel,
  financialEventKindLabel,
  financialEventSummary,
  isFinancialEntityKind,
  isFinancialEventKind,
  loadFinancialEntityOptions,
  resolveFinancialEntities,
  resolvedEntityKey,
  safeDashboardReturnPath,
  type FinancialEntityKind,
  type FinancialEventKind,
} from "@/lib/financial-events";
import { createFinancialEvent, deleteFinancialEvent } from "./actions";
import { EventForm } from "./EventForm";

export const dynamic = "force-dynamic";

type PageProps = {
  searchParams?: Promise<{
    created?: string;
    updated?: string;
    error?: string;
    modal?: string;
    kind?: string;
    entityKind?: string;
    entityId?: string;
    returnTo?: string;
  }>;
};

function maskOptions(
  options: Awaited<ReturnType<typeof loadFinancialEntityOptions>>,
  obfuscate: boolean,
) {
  const masked = { ...options };
  for (const kind of Object.keys(masked) as FinancialEntityKind[]) {
    masked[kind] = masked[kind].map((row) => ({
      ...row,
      label: maskSensitiveText(obfuscate, row.label),
    }));
  }
  return masked;
}

export default async function FinancialEventsPage({ searchParams }: PageProps) {
  await requireHouseholdMember();
  const householdId = await getCurrentHouseholdId();
  if (!householdId) redirect("/");

  const dateDisplayFormat = await getCurrentHouseholdDateDisplayFormat();
  const uiLanguage = await getCurrentUiLanguage();
  const obfuscate = await getCurrentObfuscateSensitive();
  const isHebrew = uiLanguage === "he";
  const resolvedSearchParams = searchParams ? await searchParams : undefined;
  const kindFilter = resolvedSearchParams?.kind && isFinancialEventKind(resolvedSearchParams.kind)
    ? resolvedSearchParams.kind
    : "";
  const modalMode = resolvedSearchParams?.modal === "new" ? "new" : null;
  const presetEntityKind =
    resolvedSearchParams?.entityKind && isFinancialEntityKind(resolvedSearchParams.entityKind)
      ? resolvedSearchParams.entityKind
      : null;
  const presetEntityId = resolvedSearchParams?.entityId?.trim() || null;
  const returnTo = safeDashboardReturnPath(resolvedSearchParams?.returnTo);

  const household = await prisma.households.findFirst({
    where: { id: householdId },
    select: { primary_currency: true },
  });

  const where = {
    household_id: householdId,
    ...(kindFilter ? { event_kind: kindFilter } : {}),
  };

  const [rows, options] = await Promise.all([
    prisma.financial_events.findMany({
      where,
      orderBy: [{ event_date: "desc" }, { created_at: "desc" }],
    }),
    modalMode ? loadFinancialEntityOptions(householdId) : Promise.resolve(null),
  ]);

  const resolved = await resolveFinancialEntities(
    householdId,
    rows.map((row) => ({ entity_kind: row.entity_kind, entity_id: row.entity_id })),
  );

  const presetKind: FinancialEventKind = presetEntityKind
    ? defaultEventKindForEntity(presetEntityKind)
    : "loan_taken";

  const missingLabel = isHebrew ? "הרשומה אינה זמינה" : "Record no longer available";

  return (
    <div className="flex min-h-screen justify-center bg-slate-950 px-4 py-10">
      <div className="w-full max-w-screen-2xl space-y-8 rounded-2xl bg-slate-900 p-8 shadow-xl shadow-slate-950/60 ring-1 ring-slate-700">
        <header className="space-y-3">
          <div>
            <Link href="/" className="mb-2 inline-block text-sm text-slate-400 hover:text-slate-200">
              {isHebrew ? "חזרה ללוח הבקרה →" : "← Back to dashboard"}
            </Link>
            <h1 className="text-2xl font-semibold text-slate-50">{isHebrew ? "אירועים" : "Events"}</h1>
            <p className="text-sm text-slate-400">
              {isHebrew
                ? "דיווח על אירועים שבחרתם לרשום, כגון לקיחת הלוואה, החזר הלוואה, או קנייה ומכירה של נכס. האירוע מקושר לרשומה ואינו משנה אותה."
                : "Report events you choose to write down, such as taking out a loan, repaying one, or buying and selling an asset. The event stays linked to the record and does not change it."}
            </p>
          </div>
          {(resolvedSearchParams?.created || resolvedSearchParams?.updated || resolvedSearchParams?.error) && (
            <div
              className={`rounded-lg border px-3 py-2 text-xs ${
                resolvedSearchParams?.error
                  ? "border-rose-600 bg-rose-950/60 text-rose-100"
                  : "border-emerald-600 bg-emerald-950/40 text-emerald-100"
              }`}
            >
              {resolvedSearchParams?.error
                ? decodeURIComponent(resolvedSearchParams.error.replace(/\+/g, " "))
                : resolvedSearchParams?.updated
                  ? isHebrew
                    ? "האירוע עודכן."
                    : "Event updated."
                  : isHebrew
                    ? "האירוע נשמר."
                    : "Event saved."}
            </div>
          )}
        </header>

        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-medium text-slate-200">{isHebrew ? "האירועים שלך" : "Your events"}</h2>
            <DashboardAddButton basePath="/dashboard/events" label={isHebrew ? "דיווח על אירוע" : "Report event"} />
          </div>

          <form method="get" className="flex flex-wrap items-end gap-3">
            <div>
              <label htmlFor="kind" className="mb-1 block text-xs font-medium text-slate-400">
                {isHebrew ? "סוג" : "Kind"}
              </label>
              <select
                id="kind"
                name="kind"
                defaultValue={kindFilter}
                className="rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100"
              >
                <option value="">{isHebrew ? "הכל" : "All"}</option>
                {FINANCIAL_EVENT_KINDS.map((kind) => (
                  <option key={kind} value={kind}>
                    {financialEventKindLabel(kind, isHebrew)}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="submit"
              className="rounded-lg border border-slate-600 px-3 py-2 text-sm text-slate-200 hover:bg-slate-800"
            >
              {isHebrew ? "סינון" : "Filter"}
            </button>
          </form>

          {rows.length === 0 ? (
            <p className="rounded-xl border border-slate-700 bg-slate-900/60 p-6 text-center text-sm text-slate-400">
              {isHebrew ? "אין אירועים עדיין. ניתן לדווח למעלה." : "No events yet. Report one above."}
            </p>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-slate-700">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-700 bg-slate-800/80">
                    <th className="px-4 py-3 font-medium text-slate-300">{isHebrew ? "תאריך" : "Date"}</th>
                    <th className="px-4 py-3 font-medium text-slate-300">{isHebrew ? "מה קרה" : "What happened"}</th>
                    <th className="px-4 py-3 font-medium text-slate-300">{isHebrew ? "רשומה" : "Record"}</th>
                    <th className="px-4 py-3 font-medium text-slate-300">{isHebrew ? "סכום" : "Amount"}</th>
                    <th className="px-4 py-3 font-medium text-slate-300">{isHebrew ? "הערות" : "Notes"}</th>
                    <th className="px-4 py-3 font-medium text-slate-300">{isHebrew ? "פעולות" : "Actions"}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    const linked = resolved.get(resolvedEntityKey(row.entity_kind, row.entity_id));
                    const kindLabel = financialEntityKindLabel(row.entity_kind, isHebrew);
                    return (
                      <tr key={row.id} className="border-b border-slate-700/80 hover:bg-slate-800/40">
                        <td className="px-4 py-3 text-slate-300">
                          {formatHouseholdDate(row.event_date, dateDisplayFormat)}
                        </td>
                        <td className="px-4 py-3 text-slate-100">
                          {maskSensitiveText(obfuscate, financialEventSummary(row, isHebrew))}
                        </td>
                        <td className="px-4 py-3 text-slate-300">
                          <div className="text-xs text-slate-500">{kindLabel}</div>
                          {linked ? (
                            <Link href={linked.href} className="text-sky-400 hover:text-sky-300">
                              {maskSensitiveText(obfuscate, linked.label)}
                            </Link>
                          ) : (
                            <span className="text-slate-500">{missingLabel}</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-slate-300 tabular-nums">
                          {row.amount
                            ? formatDecimalAmountForDisplay(obfuscate, row.amount, row.currency, uiLanguage)
                            : "—"}
                        </td>
                        <td className="max-w-[16rem] truncate px-4 py-3 text-slate-500">
                          {maskSensitiveText(obfuscate, row.notes) || "—"}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-3">
                            <Link
                              href={`/dashboard/events/${row.id}`}
                              className="text-xs font-medium text-sky-400 hover:text-sky-300"
                            >
                              {isHebrew ? "עריכה" : "Edit"}
                            </Link>
                            <ConfirmDeleteForm action={deleteFinancialEvent}>
                              <input type="hidden" name="id" value={row.id} />
                              <input type="hidden" name="return_to" value="/dashboard/events" />
                              <button type="submit" className="text-xs font-medium text-rose-400 hover:text-rose-300">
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

        {modalMode === "new" && options ? (
          <DashboardModal
            title={isHebrew ? "דיווח על אירוע" : "Report event"}
            closeHref={returnTo ?? "/dashboard/events"}
            closeLabel={isHebrew ? "סגירה" : "Close"}
          >
            <EventForm
              action={createFinancialEvent}
              options={maskOptions(options, obfuscate)}
              defaultCurrency={household?.primary_currency ?? "ILS"}
              uiLanguage={uiLanguage}
              returnTo={returnTo}
              initial={{
                event_kind: presetKind,
                entity_kind: presetEntityKind ?? undefined,
                entity_id: presetEntityId,
              }}
            />
          </DashboardModal>
        ) : null}
      </div>
    </div>
  );
}
