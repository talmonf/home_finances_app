import {
  prisma,
  requireHouseholdMember,
  getCurrentHouseholdId,
  getCurrentObfuscateSensitive,
  getCurrentUiLanguage,
} from "@/lib/auth";
import { utcDateToHtmlDateInputValue } from "@/lib/household-date-format";
import { ConfirmDeleteForm } from "@/components/confirm-delete";
import Link from "next/link";
import { redirect } from "next/navigation";
import {
  isFinancialEntityKind,
  isFinancialEventKind,
  loadFinancialEntityOptions,
  safeDashboardReturnPath,
  type FinancialEntityKind,
} from "@/lib/financial-events";
import { maskSensitiveText } from "@/lib/privacy-display";
import { deleteFinancialEvent, updateFinancialEvent } from "../actions";
import { EventForm } from "../EventForm";

export const dynamic = "force-dynamic";

type PageProps = {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{
    error?: string;
    returnTo?: string;
  }>;
};

export default async function EditFinancialEventPage({ params, searchParams }: PageProps) {
  await requireHouseholdMember();
  const householdId = await getCurrentHouseholdId();
  if (!householdId) redirect("/");

  const uiLanguage = await getCurrentUiLanguage();
  const obfuscate = await getCurrentObfuscateSensitive();
  const isHebrew = uiLanguage === "he";
  const { id } = await params;
  const resolvedSearchParams = searchParams ? await searchParams : undefined;
  const returnTo = safeDashboardReturnPath(resolvedSearchParams?.returnTo);

  const [event, options, household] = await Promise.all([
    prisma.financial_events.findFirst({ where: { id, household_id: householdId } }),
    loadFinancialEntityOptions(householdId),
    prisma.households.findFirst({ where: { id: householdId }, select: { primary_currency: true } }),
  ]);

  if (!event || !isFinancialEventKind(event.event_kind)) {
    redirect("/dashboard/events?error=Not+found");
  }

  const entityKind: FinancialEntityKind | undefined = isFinancialEntityKind(event.entity_kind)
    ? event.entity_kind
    : undefined;

  const maskedOptions = { ...options };
  for (const kind of Object.keys(maskedOptions) as FinancialEntityKind[]) {
    maskedOptions[kind] = maskedOptions[kind].map((row) => ({
      ...row,
      label: maskSensitiveText(obfuscate, row.label),
    }));
  }

  return (
    <div className="flex min-h-screen justify-center bg-slate-950 px-4 py-10">
      <div className="w-full max-w-screen-2xl space-y-8 rounded-2xl bg-slate-900 p-8 shadow-xl shadow-slate-950/60 ring-1 ring-slate-700">
        <header className="space-y-3">
          <div>
            <Link
              href={returnTo ?? "/dashboard/events"}
              className="mb-2 inline-block text-sm text-slate-400 hover:text-slate-200"
            >
              {isHebrew ? "חזרה →" : "← Back"}
            </Link>
            <h1 className="text-2xl font-semibold text-slate-50">{isHebrew ? "עריכת אירוע" : "Edit event"}</h1>
            <p className="text-sm text-slate-400">
              {isHebrew
                ? "עדכון התאריך, הקישור לרשומה, והסכום. הרשומה המקושרת עצמה לא משתנה."
                : "Update the date, linked record, and amount. The linked record itself stays unchanged."}
            </p>
          </div>
          {resolvedSearchParams?.error ? (
            <div className="rounded-lg border border-rose-600 bg-rose-950/60 px-3 py-2 text-xs text-rose-100">
              {decodeURIComponent(resolvedSearchParams.error.replace(/\+/g, " "))}
            </div>
          ) : null}
        </header>

        <EventForm
          action={updateFinancialEvent}
          eventId={event.id}
          options={maskedOptions}
          defaultCurrency={event.currency ?? household?.primary_currency ?? "ILS"}
          uiLanguage={uiLanguage}
          returnTo={returnTo}
          initial={{
            event_kind: event.event_kind,
            title: event.title,
            entity_kind: entityKind,
            entity_id: event.entity_id,
            event_date: utcDateToHtmlDateInputValue(event.event_date),
            amount: event.amount ? event.amount.toFixed(2) : "",
            currency: event.currency,
            notes: event.notes,
          }}
        />

        <ConfirmDeleteForm action={deleteFinancialEvent}>
          <input type="hidden" name="id" value={event.id} />
          <input type="hidden" name="return_to" value={returnTo ?? "/dashboard/events"} />
          <button type="submit" className="text-sm font-medium text-rose-400 hover:text-rose-300">
            {isHebrew ? "מחיקת אירוע" : "Delete event"}
          </button>
        </ConfirmDeleteForm>
      </div>
    </div>
  );
}
