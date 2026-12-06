"use client";

import { useMemo, useState } from "react";
import { useHouseholdDateFormat, useUiLanguage } from "@/components/household-preferences-context";
import { formatIsoDateStringForHousehold } from "@/lib/household-date-format";
import { clientShownInConsultationList } from "@/lib/therapy/client-service-dates";
import { useConsultationOccurredOn } from "./consultation-occurred-on";

type ClientOption = {
  id: string;
  label: string;
  isActive: boolean;
  startDate: string | null;
  endDate: string | null;
};

function todayIsoDate() {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

type Props = {
  clients: ClientOption[];
  labels: {
    clients: string;
    selectClientPlaceholder: string;
    noDateClientHint: string;
    addAdditionalClient: string;
    remove: string;
  };
  initialParticipantIds: string[];
  /** Sit in one grid column beside Type, instead of spanning the form. */
  column?: boolean;
};

function initialRows(ids: string[]): string[] {
  return ids.length > 0 ? [...ids] : [""];
}

export function ConsultationModalParticipantsPicker({
  clients,
  labels,
  initialParticipantIds,
  column = false,
}: Props) {
  const { isoDate } = useConsultationOccurredOn();
  const dateFormat = useHouseholdDateFormat();
  const uiLanguage = useUiLanguage();
  const dateChosen = /^\d{4}-\d{2}-\d{2}$/.test(isoDate);
  const consultationDate = dateChosen ? isoDate : todayIsoDate();
  const [participantIds, setParticipantIds] = useState<string[]>(() => initialRows(initialParticipantIds));
  const [trackedDate, setTrackedDate] = useState(consultationDate);
  const selectedIds = useMemo(() => new Set(participantIds.filter(Boolean)), [participantIds]);
  const visibleClients = useMemo(
    () =>
      clients.filter((client) =>
        clientShownInConsultationList(
          { isActive: client.isActive, startDate: client.startDate, endDate: client.endDate },
          consultationDate,
          dateChosen,
        ),
      ),
    [clients, consultationDate, dateChosen],
  );
  const visibleKey = visibleClients.map((client) => client.id).join(",");

  if (trackedDate !== consultationDate) {
    const allowed = new Set(visibleClients.map((client) => client.id));
    setTrackedDate(consultationDate);
    setParticipantIds((prev) => {
      const next = prev.map((id) => (id && !allowed.has(id) ? "" : id));
      return next.every((id, index) => id === prev[index]) ? prev : next;
    });
  }

  const formattedDate = formatIsoDateStringForHousehold(consultationDate, dateFormat);
  const dateHint = dateChosen
    ? uiLanguage === "he"
      ? `לקוחות לתאריך ${formattedDate}.`
      : `Clients for ${formattedDate}.`
    : labels.noDateClientHint;

  return (
    <div className={column ? undefined : "md:col-span-2"}>
      <span className="block text-xs text-slate-400">{labels.clients}</span>
      <p className="mt-1 text-xs text-slate-500">{dateHint}</p>
      <div className={column ? "mt-1 space-y-2" : "mt-2 space-y-2"}>
        {participantIds.map((clientId, index) => (
          <div key={`consultation-client-${index}`} className="flex items-center gap-2">
            <select
              key={`${consultationDate}:${visibleKey}:${index}`}
              name="additional_participant_ids"
              value={clientId}
              onChange={(e) => {
                const next = [...participantIds];
                next[index] = e.target.value;
                setParticipantIds(next);
              }}
              className={
                column
                  ? "w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100"
                  : "w-full max-w-sm rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100"
              }
            >
              <option value="">{labels.selectClientPlaceholder}</option>
              {visibleClients.map((cl) => (
                <option key={cl.id} value={cl.id} disabled={selectedIds.has(cl.id) && cl.id !== clientId}>
                  {cl.label}
                </option>
              ))}
            </select>
            {participantIds.length > 1 ? (
              <button
                type="button"
                onClick={() => setParticipantIds((prev) => prev.filter((_, rowIndex) => rowIndex !== index))}
                className="shrink-0 rounded-lg border border-slate-600 px-3 py-2 text-xs text-slate-200 hover:bg-slate-800"
              >
                {labels.remove}
              </button>
            ) : null}
          </div>
        ))}
        <button
          type="button"
          onClick={() => setParticipantIds((prev) => [...prev, ""])}
          className="text-sm text-sky-400 underline-offset-2 hover:text-sky-300 hover:underline"
        >
          {labels.addAdditionalClient}
        </button>
      </div>
    </div>
  );
}
