export const FINANCIAL_EVENT_KINDS = [
  "loan_taken",
  "loan_repaid_partial",
  "loan_repaid_full",
  "asset_bought",
  "asset_sold",
  "other",
] as const;

export type FinancialEventKind = (typeof FINANCIAL_EVENT_KINDS)[number];

export const FINANCIAL_ENTITY_KINDS = [
  "loan",
  "car",
  "property",
  "significant_purchase",
  "bank_account",
  "credit_card",
  "digital_payment_method",
  "subscription",
  "donation",
  "insurance_policy",
  "savings_policy",
  "job",
  "trip",
  "study",
  "family_member",
  "medical_appointment",
  "rental",
] as const;

export type FinancialEntityKind = (typeof FINANCIAL_ENTITY_KINDS)[number];

export const ASSET_ENTITY_KINDS = ["car", "property", "significant_purchase"] as const satisfies readonly FinancialEntityKind[];

const EVENT_KIND_LABELS: Record<FinancialEventKind, { en: string; he: string }> = {
  loan_taken: { en: "Took out a loan", he: "נלקחה הלוואה" },
  loan_repaid_partial: { en: "Repaid a loan partially", he: "החזר חלקי של הלוואה" },
  loan_repaid_full: { en: "Repaid a loan in full", he: "החזר מלא של הלוואה" },
  asset_bought: { en: "Bought an asset", he: "נרכש נכס" },
  asset_sold: { en: "Sold an asset", he: "נמכר נכס" },
  other: { en: "Other", he: "אחר" },
};

const ENTITY_KIND_LABELS: Record<FinancialEntityKind, { en: string; he: string }> = {
  loan: { en: "Loan", he: "הלוואה" },
  car: { en: "Car", he: "רכב" },
  property: { en: "Property", he: "נכס" },
  significant_purchase: { en: "Significant purchase", he: "רכישה משמעותית" },
  bank_account: { en: "Bank account", he: "חשבון בנק" },
  credit_card: { en: "Credit card", he: "כרטיס אשראי" },
  digital_payment_method: { en: "Digital payment method", he: "אמצעי תשלום דיגיטלי" },
  subscription: { en: "Subscription", he: "מנוי" },
  donation: { en: "Donation", he: "תרומה" },
  insurance_policy: { en: "Insurance policy", he: "פוליסת ביטוח" },
  savings_policy: { en: "Savings policy", he: "חיסכון" },
  job: { en: "Job", he: "משרה" },
  trip: { en: "Trip", he: "נסיעה" },
  study: { en: "Study or class", he: "לימודים או חוג" },
  family_member: { en: "Family member", he: "בן משפחה" },
  medical_appointment: { en: "Medical appointment", he: "תור רפואי" },
  rental: { en: "Rental", he: "השכרה" },
};

export type FinancialEntityOption = {
  id: string;
  label: string;
  href: string;
};

export type ResolvedFinancialEntity = {
  label: string;
  href: string;
};

export function isFinancialEventKind(value: string): value is FinancialEventKind {
  return (FINANCIAL_EVENT_KINDS as readonly string[]).includes(value);
}

export function isFinancialEntityKind(value: string): value is FinancialEntityKind {
  return (FINANCIAL_ENTITY_KINDS as readonly string[]).includes(value);
}

export function entityKindsForEvent(kind: FinancialEventKind): FinancialEntityKind[] {
  switch (kind) {
    case "loan_taken":
    case "loan_repaid_partial":
    case "loan_repaid_full":
      return ["loan"];
    case "asset_bought":
    case "asset_sold":
      return [...ASSET_ENTITY_KINDS];
    case "other":
      return [...FINANCIAL_ENTITY_KINDS];
  }
}

export function eventKindAllowsEntity(kind: FinancialEventKind, entityKind: FinancialEntityKind): boolean {
  return entityKindsForEvent(kind).includes(entityKind);
}

export function defaultEventKindForEntity(kind: FinancialEntityKind): FinancialEventKind {
  if (kind === "loan") return "loan_taken";
  if ((ASSET_ENTITY_KINDS as readonly string[]).includes(kind)) return "asset_bought";
  return "other";
}

export function financialEventKindLabel(kind: string, isHebrew: boolean): string {
  if (!isFinancialEventKind(kind)) return kind;
  return isHebrew ? EVENT_KIND_LABELS[kind].he : EVENT_KIND_LABELS[kind].en;
}

export function financialEntityKindLabel(kind: string, isHebrew: boolean): string {
  if (!isFinancialEntityKind(kind)) return kind;
  return isHebrew ? ENTITY_KIND_LABELS[kind].he : ENTITY_KIND_LABELS[kind].en;
}

export function financialEventSummary(event: { event_kind: string; title: string | null }, isHebrew: boolean): string {
  const kindLabel = financialEventKindLabel(event.event_kind, isHebrew);
  const title = event.title?.trim() ?? "";
  if (event.event_kind === "other") return title || kindLabel;
  if (title) return `${kindLabel} — ${title}`;
  return kindLabel;
}

export function financialEntityHref(kind: FinancialEntityKind, id: string, propertyId?: string | null): string {
  switch (kind) {
    case "loan":
      return `/dashboard/loans/${id}`;
    case "car":
      return `/dashboard/cars/${id}`;
    case "property":
      return `/dashboard/properties/${id}`;
    case "significant_purchase":
      return `/dashboard/significant-purchases#event-entity-${id}`;
    case "bank_account":
      return `/dashboard/bank-accounts/${id}`;
    case "credit_card":
      return `/dashboard/credit-cards/${id}`;
    case "digital_payment_method":
      return `/dashboard/digital-payment-methods/${id}`;
    case "subscription":
      return `/dashboard/subscriptions/${id}`;
    case "donation":
      return `/dashboard/donations/${id}`;
    case "insurance_policy":
      return `/dashboard/insurance-policies/${id}`;
    case "savings_policy":
      return `/dashboard/savings-policies#event-entity-${id}`;
    case "job":
      return `/dashboard/jobs/${id}`;
    case "trip":
      return `/dashboard/trips#event-entity-${id}`;
    case "study":
      return `/dashboard/studies-and-classes#event-entity-${id}`;
    case "family_member":
      return `/dashboard/family-members/${id}`;
    case "medical_appointment":
      return `/dashboard/medical-appointments/${id}`;
    case "rental":
      return propertyId
        ? `/dashboard/properties/${propertyId}/rentals?rentalId=${encodeURIComponent(id)}`
        : "/dashboard/properties";
  }
}

/** Path to revalidate after an event changes. Query strings are dropped. */
export function financialEntityRevalidatePath(kind: FinancialEntityKind, id: string, propertyId?: string | null): string {
  const href = financialEntityHref(kind, id, propertyId);
  const hash = href.indexOf("#");
  const path = hash >= 0 ? href.slice(0, hash) : href;
  const query = path.indexOf("?");
  return query >= 0 ? path.slice(0, query) : path;
}

export function reportFinancialEventHref(entityKind: FinancialEntityKind, entityId: string, returnTo: string): string {
  const params = new URLSearchParams({
    modal: "new",
    entityKind,
    entityId,
    returnTo,
  });
  return `/dashboard/events?${params.toString()}`;
}

export function safeDashboardReturnPath(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const value = raw.trim();
  if (!value.startsWith("/dashboard/")) return null;
  if (value.startsWith("//") || value.includes("\\") || value.includes("://")) return null;
  if (value.includes("\n") || value.includes("\r")) return null;
  return value;
}
