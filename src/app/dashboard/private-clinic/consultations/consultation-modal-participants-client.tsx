"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { clientListedForConsultationDate } from "@/lib/therapy/client-service-dates";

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
  const rootRef = useRef<HTMLDivElement>(null);
  const [participantIds, setParticipantIds] = useState<string[]>(() => initialRows(initialParticipantIds));
  const [consultationDate, setConsultationDate] = useState(todayIsoDate);
  const selectedIds = useMemo(() => new Set(participantIds.filter(Boolean)), [participantIds]);
  const visibleClients = useMemo(
    () =>
      clients.filter(
        (client) =>
          selectedIds.has(client.id) ||
          clientListedForConsultationDate(
            { isActive: client.isActive, startDate: client.startDate, endDate: client.endDate },
            consultationDate,
          ),
      ),
    [clients, consultationDate, selectedIds],
  );

  useEffect(() => {
    const form = rootRef.current?.closest("form");
    if (!form) return;
    const sync = () => {
      const raw = form.querySelector<HTMLInputElement>('input[name="occurred_at"]')?.value ?? "";
      const iso = raw.slice(0, 10);
      setConsultationDate(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso : todayIsoDate());
    };
    sync();
    form.addEventListener("change", sync);
    return () => form.removeEventListener("change", sync);
  }, []);

  return (
    <div ref={rootRef} className={column ? undefined : "md:col-span-2"}>
      <span className="block text-xs text-slate-400">{labels.clients}</span>
      <div className={column ? "mt-1 space-y-2" : "mt-2 space-y-2"}>
        {participantIds.map((clientId, index) => (
          <div key={`consultation-client-${index}`} className="flex items-center gap-2">
            <select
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
