import {
  prisma,
  requireHouseholdMember,
  getCurrentHouseholdId,
  getCurrentHouseholdDateDisplayFormat,
  getCurrentUiLanguage,
  getCurrentObfuscateSensitive,
} from "@/lib/auth";
import { HouseholdDateField } from "@/components/household-date-field";
import { formatHouseholdDate, utcDateToHtmlDateInputValue } from "@/lib/household-date-format";
import { SensitiveTextInput, SensitiveTextarea } from "@/components/sensitive-fields";
import { maskSensitiveText } from "@/lib/privacy-display";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ConfirmDeleteFormActionButton } from "@/components/confirm-delete";
import { DashboardAddButton } from "@/components/dashboard-add-button";
import { DashboardModal } from "@/components/dashboard-modal";
import { createTrip, updateTrip, deleteTrip } from "./actions";
import { EntityEventsPanel, loadFinancialEventsForEntities } from "@/components/entity-events-panel";

export const dynamic = "force-dynamic";

type PageProps = {
  searchParams?: Promise<{ created?: string; updated?: string; error?: string; modal?: string }>;
};

export default async function TripsPage({ searchParams }: PageProps) {
  await requireHouseholdMember();
  const householdId = await getCurrentHouseholdId();
  if (!householdId) redirect("/");
  const dateDisplayFormat = await getCurrentHouseholdDateDisplayFormat();
  const uiLanguage = await getCurrentUiLanguage();
  const obfuscate = await getCurrentObfuscateSensitive();
  const isHebrew = uiLanguage === "he";
  const resolved = searchParams ? await searchParams : undefined;
  const modalMode = resolved?.modal === "new" ? "new" : null;
  const errorMessage = resolved?.error
    ? decodeURIComponent(resolved.error.replace(/\+/g, " "))
    : null;
  const showPageError = Boolean(errorMessage && modalMode !== "new");

  const [trips, members] = await Promise.all([
    prisma.trips.findMany({
      where: { household_id: householdId },
      include: {
        participants: { include: { family_member: true } },
      },
      orderBy: [{ start_date: "desc" }, { created_at: "desc" }],
    }),
    prisma.family_members.findMany({
      where: { household_id: householdId, is_active: true },
      orderBy: { full_name: "asc" },
    }),
  ]);

  const tripEvents = await loadFinancialEventsForEntities(
    householdId,
    "trip",
    trips.map((trip) => trip.id),
  );

  return (
    <div className="flex min-h-screen justify-center bg-slate-950 px-4 py-10">
      <div className="w-full max-w-screen-2xl space-y-8 rounded-2xl bg-slate-900 p-8 shadow-xl shadow-slate-950/60 ring-1 ring-slate-700">
        <header className="space-y-3">
          <Link href="/" className="mb-2 inline-block text-sm text-slate-400 hover:text-slate-200">
            {isHebrew ? "חזרה ללוח הבקרה →" : "← Back to dashboard"}
          </Link>
          <h1 className="text-2xl font-semibold text-slate-50">Trips</h1>
          <p className="text-sm text-slate-400">Track travel details and group related transactions.</p>
          {(resolved?.created || resolved?.updated || showPageError) && (
            <div
              className={`rounded-lg border px-3 py-2 text-xs ${
                showPageError
                  ? "border-rose-600 bg-rose-950/60 text-rose-100"
                  : "border-emerald-600 bg-emerald-950/40 text-emerald-100"
              }`}
            >
              {showPageError
                ? errorMessage
                : resolved?.created
                  ? "Trip added."
                  : "Trip updated."}
            </div>
          )}
        </header>

        {modalMode === "new" ? (
          <DashboardModal
            title={isHebrew ? "הוספת נסיעה חדשה" : "Add new trip"}
            closeHref="/dashboard/trips"
            closeLabel={isHebrew ? "ביטול" : "Cancel"}
          >
            {errorMessage ? (
              <div className="mb-4 rounded-lg border border-rose-600 bg-rose-950/60 px-3 py-2 text-xs text-rose-100">
                {errorMessage}
              </div>
            ) : null}
          <form action={createTrip} className="grid gap-3 rounded-xl border border-slate-700 bg-slate-900/60 p-4 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label className="mb-1 block text-xs text-slate-400">Name</label>
              <input name="name" required className="w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100" />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">{isHebrew ? "סוג" : "Type"}</label>
              <input name="trip_type" placeholder="Business / Holiday / Other" className="w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100" />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">City</label>
              <input name="city" className="w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100" />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">Country</label>
              <input name="country" className="w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100" />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">Start date</label>
              <HouseholdDateField name="start_date" className="w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100" />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">End date</label>
              <HouseholdDateField name="end_date" className="w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100" />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs text-slate-400">Family members on this trip</label>
              <select
                name="family_member_ids"
                multiple
                size={Math.min(6, Math.max(3, members.length))}
                className="w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100"
              >
                {members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {maskSensitiveText(obfuscate, m.full_name)}
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs text-slate-400">Notes</label>
              <textarea name="notes" rows={2} className="w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100" />
            </div>
            <div className="flex items-end">
              <button type="submit" className="rounded-lg bg-sky-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-sky-400">{isHebrew ? "הוספת נסיעה" : "Add trip"}</button>
            </div>
          </form>
          </DashboardModal>
        ) : null}

        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-medium text-slate-200">{isHebrew ? "רשימת נסיעות" : "Trips list"}</h2>
            <DashboardAddButton basePath="/dashboard/trips" label={isHebrew ? "הוספת נסיעה" : "Add trip"} />
          </div>
          {trips.length === 0 ? (
            <p className="rounded-xl border border-slate-700 bg-slate-900/60 p-6 text-center text-sm text-slate-400">
              {isHebrew ? "אין נסיעות עדיין." : "No trips yet."}
            </p>
          ) : (
            <div className="space-y-3">
              {trips.map((trip) => (
                <div key={trip.id} className="space-y-3">
                <form action={updateTrip} className="grid gap-3 rounded-xl border border-slate-700 bg-slate-900/60 p-4 sm:grid-cols-2 lg:grid-cols-4">
                  <input type="hidden" name="id" value={trip.id} />
                  <div>
                    <label className="mb-1 block text-xs text-slate-400">Name</label>
                    <SensitiveTextInput
                      obfuscate={obfuscate}
                      name="name"
                      value={trip.name}
                      required
                      className="w-full rounded border border-slate-600 bg-slate-800 px-2 py-1 text-sm text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs text-slate-400">{isHebrew ? "סוג" : "Type"}</label>
                    <SensitiveTextInput
                      obfuscate={obfuscate}
                      name="trip_type"
                      value={trip.trip_type ?? ""}
                      className="w-full rounded border border-slate-600 bg-slate-800 px-2 py-1 text-sm text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs text-slate-400">City</label>
                    <SensitiveTextInput
                      obfuscate={obfuscate}
                      name="city"
                      value={trip.city ?? ""}
                      className="w-full rounded border border-slate-600 bg-slate-800 px-2 py-1 text-sm text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs text-slate-400">Country</label>
                    <SensitiveTextInput
                      obfuscate={obfuscate}
                      name="country"
                      value={trip.country ?? ""}
                      className="w-full rounded border border-slate-600 bg-slate-800 px-2 py-1 text-sm text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs text-slate-400">Start</label>
                    <HouseholdDateField name="start_date" defaultIsoYmd={utcDateToHtmlDateInputValue(trip.start_date)} className="w-full rounded border border-slate-600 bg-slate-800 px-2 py-1 text-sm text-slate-100" />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs text-slate-400">End</label>
                    <HouseholdDateField name="end_date" defaultIsoYmd={utcDateToHtmlDateInputValue(trip.end_date)} className="w-full rounded border border-slate-600 bg-slate-800 px-2 py-1 text-sm text-slate-100" />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-xs text-slate-400">
                      Participants ({trip.participants.length}) ·{" "}
                      {formatHouseholdDate(trip.start_date, dateDisplayFormat)} -{" "}
                      {formatHouseholdDate(trip.end_date, dateDisplayFormat)}
                    </label>
                    <select
                      name="family_member_ids"
                      multiple
                      size={Math.min(6, Math.max(3, members.length))}
                      defaultValue={trip.participants.map((p) => p.family_member_id)}
                      className="w-full rounded border border-slate-600 bg-slate-800 px-2 py-1 text-sm text-slate-100"
                    >
                      {members.map((m) => (
                        <option key={m.id} value={m.id}>
                          {maskSensitiveText(obfuscate, m.full_name)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-xs text-slate-400">Notes</label>
                    <SensitiveTextarea
                      obfuscate={obfuscate}
                      name="notes"
                      rows={2}
                      value={trip.notes ?? ""}
                      className="w-full rounded border border-slate-600 bg-slate-800 px-2 py-1 text-sm text-slate-100"
                    />
                  </div>
                  <div className="flex items-end gap-3">
                    <button type="submit" className="rounded bg-sky-600 px-3 py-1.5 text-xs text-white hover:bg-sky-500">{isHebrew ? "שמירה" : "Save"}</button>
                    <ConfirmDeleteFormActionButton
                      formAction={deleteTrip.bind(null, trip.id)}
                      className="rounded bg-rose-700 px-3 py-1.5 text-xs text-white hover:bg-rose-600"
                    >
                      {isHebrew ? "מחיקה" : "Delete"}
                    </ConfirmDeleteFormActionButton>
                  </div>
                </form>
                <EntityEventsPanel
                  entityKind="trip"
                  entityId={trip.id}
                  events={tripEvents.get(trip.id) ?? []}
                  dateDisplayFormat={dateDisplayFormat}
                  obfuscate={obfuscate}
                  isHebrew={isHebrew}
                  returnTo={`/dashboard/trips#event-entity-${trip.id}`}
                />
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
