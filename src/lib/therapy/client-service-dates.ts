/** Calendar day from a Postgres date column (stored at UTC midnight). */
export function serviceDateToIso(value: Date | null | undefined): string | null {
  if (!value || Number.isNaN(value.getTime())) return null;
  const year = value.getUTCFullYear();
  const month = String(value.getUTCMonth() + 1).padStart(2, "0");
  const day = String(value.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function isIsoDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

/** Inclusive. A missing start or end date does not limit that side. */
export function clientCoversIsoDate(
  start: Date | string | null | undefined,
  end: Date | string | null | undefined,
  isoYmd: string,
): boolean {
  if (!isIsoDate(isoYmd)) return false;
  const startIso = start instanceof Date ? serviceDateToIso(start) : start?.trim() || null;
  const endIso = end instanceof Date ? serviceDateToIso(end) : end?.trim() || null;
  if (startIso && startIso > isoYmd) return false;
  if (endIso && endIso < isoYmd) return false;
  return true;
}

/**
 * The consultation day must fall in the client's start–end span.
 * A missing end date means the client is still in service only while marked active.
 * An inactive client with no end date is omitted. An inactive client with an end date is included when the day is inside the span.
 * A client with neither date is included only while marked active.
 */
export function clientListedForConsultationDate(
  client: {
    isActive: boolean;
    startDate: Date | string | null | undefined;
    endDate: Date | string | null | undefined;
  },
  isoYmd: string,
): boolean {
  const startIso = client.startDate instanceof Date ? serviceDateToIso(client.startDate) : client.startDate?.trim() || null;
  const endIso = client.endDate instanceof Date ? serviceDateToIso(client.endDate) : client.endDate?.trim() || null;
  if (!startIso && !endIso) return client.isActive;
  if (!client.isActive && !endIso) return false;
  return clientCoversIsoDate(startIso, endIso, isoYmd);
}

/**
 * Options for the consultation client dropdown.
 * With no date chosen, only clients marked active and still in service today are listed.
 * After a date is chosen, a client is listed when that day falls in their start–end span,
 * including someone no longer marked active.
 */
export function clientShownInConsultationList(
  client: {
    isActive: boolean;
    startDate: Date | string | null | undefined;
    endDate: Date | string | null | undefined;
  },
  isoYmd: string,
  dateChosen: boolean,
): boolean {
  if (!dateChosen && !client.isActive) return false;
  return clientListedForConsultationDate(client, isoYmd);
}
