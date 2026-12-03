import { prisma } from "@/lib/auth";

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

function joinLabel(parts: Array<string | null | undefined>): string {
  const text = parts.map((part) => part?.trim() ?? "").filter(Boolean).join(" · ");
  return text || "—";
}

export async function loadFinancialEntityOptions(
  householdId: string,
): Promise<Record<FinancialEntityKind, FinancialEntityOption[]>> {
  const [
    loans,
    cars,
    properties,
    purchases,
    bankAccounts,
    creditCards,
    digitalMethods,
    subscriptions,
    donations,
    insurancePolicies,
    savingsPolicies,
    jobs,
    trips,
    studies,
    familyMembers,
    appointments,
    rentals,
  ] = await Promise.all([
    prisma.loans.findMany({
      where: { household_id: householdId },
      select: { id: true, institution_name: true, loan_number: true },
      orderBy: { institution_name: "asc" },
    }),
    prisma.cars.findMany({
      where: { household_id: householdId },
      select: { id: true, custom_name: true, maker: true, model: true },
      orderBy: { maker: "asc" },
    }),
    prisma.properties.findMany({
      where: { household_id: householdId },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    prisma.significant_purchases.findMany({
      where: { household_id: householdId },
      select: { id: true, item_name: true },
      orderBy: { item_name: "asc" },
    }),
    prisma.bank_accounts.findMany({
      where: { household_id: householdId },
      select: { id: true, account_name: true, bank_name: true },
      orderBy: { account_name: "asc" },
    }),
    prisma.credit_cards.findMany({
      where: { household_id: householdId },
      select: { id: true, card_name: true, card_last_four: true },
      orderBy: { card_name: "asc" },
    }),
    prisma.digital_payment_methods.findMany({
      where: { household_id: householdId },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    prisma.subscriptions.findMany({
      where: { household_id: householdId },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    prisma.donations.findMany({
      where: { household_id: householdId },
      select: { id: true, organization_name: true },
      orderBy: { organization_name: "asc" },
    }),
    prisma.insurance_policies.findMany({
      where: { household_id: householdId },
      select: { id: true, policy_name: true, provider_name: true },
      orderBy: { policy_name: "asc" },
    }),
    prisma.savings_policies.findMany({
      where: { household_id: householdId },
      select: { id: true, policy_name: true, provider_name: true },
      orderBy: { policy_name: "asc" },
    }),
    prisma.jobs.findMany({
      where: { household_id: householdId },
      select: { id: true, job_title: true, employer_name: true },
      orderBy: { job_title: "asc" },
    }),
    prisma.trips.findMany({
      where: { household_id: householdId },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    prisma.studies_and_classes.findMany({
      where: { household_id: householdId },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    prisma.family_members.findMany({
      where: { household_id: householdId },
      select: { id: true, full_name: true },
      orderBy: { full_name: "asc" },
    }),
    prisma.medical_appointments.findMany({
      where: { household_id: householdId },
      select: { id: true, provider_name: true },
      orderBy: { provider_name: "asc" },
    }),
    prisma.rentals.findMany({
      where: { household_id: householdId },
      select: { id: true, rental_type: true, property_id: true, property: { select: { name: true } } },
      orderBy: { created_at: "desc" },
    }),
  ]);

  return {
    loan: loans.map((row) => ({
      id: row.id,
      label: joinLabel([row.institution_name, row.loan_number]),
      href: financialEntityHref("loan", row.id),
    })),
    car: cars.map((row) => ({
      id: row.id,
      label: row.custom_name?.trim() || joinLabel([row.maker, row.model]),
      href: financialEntityHref("car", row.id),
    })),
    property: properties.map((row) => ({
      id: row.id,
      label: row.name,
      href: financialEntityHref("property", row.id),
    })),
    significant_purchase: purchases.map((row) => ({
      id: row.id,
      label: row.item_name,
      href: financialEntityHref("significant_purchase", row.id),
    })),
    bank_account: bankAccounts.map((row) => ({
      id: row.id,
      label: joinLabel([row.account_name, row.bank_name]),
      href: financialEntityHref("bank_account", row.id),
    })),
    credit_card: creditCards.map((row) => ({
      id: row.id,
      label: joinLabel([row.card_name, row.card_last_four]),
      href: financialEntityHref("credit_card", row.id),
    })),
    digital_payment_method: digitalMethods.map((row) => ({
      id: row.id,
      label: row.name,
      href: financialEntityHref("digital_payment_method", row.id),
    })),
    subscription: subscriptions.map((row) => ({
      id: row.id,
      label: row.name,
      href: financialEntityHref("subscription", row.id),
    })),
    donation: donations.map((row) => ({
      id: row.id,
      label: row.organization_name,
      href: financialEntityHref("donation", row.id),
    })),
    insurance_policy: insurancePolicies.map((row) => ({
      id: row.id,
      label: joinLabel([row.policy_name, row.provider_name]),
      href: financialEntityHref("insurance_policy", row.id),
    })),
    savings_policy: savingsPolicies.map((row) => ({
      id: row.id,
      label: joinLabel([row.policy_name, row.provider_name]),
      href: financialEntityHref("savings_policy", row.id),
    })),
    job: jobs.map((row) => ({
      id: row.id,
      label: joinLabel([row.job_title, row.employer_name]),
      href: financialEntityHref("job", row.id),
    })),
    trip: trips.map((row) => ({
      id: row.id,
      label: row.name,
      href: financialEntityHref("trip", row.id),
    })),
    study: studies.map((row) => ({
      id: row.id,
      label: row.name,
      href: financialEntityHref("study", row.id),
    })),
    family_member: familyMembers.map((row) => ({
      id: row.id,
      label: row.full_name,
      href: financialEntityHref("family_member", row.id),
    })),
    medical_appointment: appointments.map((row) => ({
      id: row.id,
      label: row.provider_name,
      href: financialEntityHref("medical_appointment", row.id),
    })),
    rental: rentals.map((row) => ({
      id: row.id,
      label: joinLabel([row.property.name, row.rental_type.replaceAll("_", " ")]),
      href: financialEntityHref("rental", row.id, row.property_id),
    })),
  };
}

export async function financialEntityExists(
  householdId: string,
  kind: FinancialEntityKind,
  entityId: string,
): Promise<{ ok: true; propertyId: string | null } | { ok: false }> {
  switch (kind) {
    case "loan": {
      const row = await prisma.loans.findFirst({ where: { id: entityId, household_id: householdId }, select: { id: true } });
      return row ? { ok: true, propertyId: null } : { ok: false };
    }
    case "car": {
      const row = await prisma.cars.findFirst({ where: { id: entityId, household_id: householdId }, select: { id: true } });
      return row ? { ok: true, propertyId: null } : { ok: false };
    }
    case "property": {
      const row = await prisma.properties.findFirst({ where: { id: entityId, household_id: householdId }, select: { id: true } });
      return row ? { ok: true, propertyId: null } : { ok: false };
    }
    case "significant_purchase": {
      const row = await prisma.significant_purchases.findFirst({
        where: { id: entityId, household_id: householdId },
        select: { id: true },
      });
      return row ? { ok: true, propertyId: null } : { ok: false };
    }
    case "bank_account": {
      const row = await prisma.bank_accounts.findFirst({
        where: { id: entityId, household_id: householdId },
        select: { id: true },
      });
      return row ? { ok: true, propertyId: null } : { ok: false };
    }
    case "credit_card": {
      const row = await prisma.credit_cards.findFirst({
        where: { id: entityId, household_id: householdId },
        select: { id: true },
      });
      return row ? { ok: true, propertyId: null } : { ok: false };
    }
    case "digital_payment_method": {
      const row = await prisma.digital_payment_methods.findFirst({
        where: { id: entityId, household_id: householdId },
        select: { id: true },
      });
      return row ? { ok: true, propertyId: null } : { ok: false };
    }
    case "subscription": {
      const row = await prisma.subscriptions.findFirst({
        where: { id: entityId, household_id: householdId },
        select: { id: true },
      });
      return row ? { ok: true, propertyId: null } : { ok: false };
    }
    case "donation": {
      const row = await prisma.donations.findFirst({
        where: { id: entityId, household_id: householdId },
        select: { id: true },
      });
      return row ? { ok: true, propertyId: null } : { ok: false };
    }
    case "insurance_policy": {
      const row = await prisma.insurance_policies.findFirst({
        where: { id: entityId, household_id: householdId },
        select: { id: true },
      });
      return row ? { ok: true, propertyId: null } : { ok: false };
    }
    case "savings_policy": {
      const row = await prisma.savings_policies.findFirst({
        where: { id: entityId, household_id: householdId },
        select: { id: true },
      });
      return row ? { ok: true, propertyId: null } : { ok: false };
    }
    case "job": {
      const row = await prisma.jobs.findFirst({ where: { id: entityId, household_id: householdId }, select: { id: true } });
      return row ? { ok: true, propertyId: null } : { ok: false };
    }
    case "trip": {
      const row = await prisma.trips.findFirst({ where: { id: entityId, household_id: householdId }, select: { id: true } });
      return row ? { ok: true, propertyId: null } : { ok: false };
    }
    case "study": {
      const row = await prisma.studies_and_classes.findFirst({
        where: { id: entityId, household_id: householdId },
        select: { id: true },
      });
      return row ? { ok: true, propertyId: null } : { ok: false };
    }
    case "family_member": {
      const row = await prisma.family_members.findFirst({
        where: { id: entityId, household_id: householdId },
        select: { id: true },
      });
      return row ? { ok: true, propertyId: null } : { ok: false };
    }
    case "medical_appointment": {
      const row = await prisma.medical_appointments.findFirst({
        where: { id: entityId, household_id: householdId },
        select: { id: true },
      });
      return row ? { ok: true, propertyId: null } : { ok: false };
    }
    case "rental": {
      const row = await prisma.rentals.findFirst({
        where: { id: entityId, household_id: householdId },
        select: { id: true, property_id: true },
      });
      return row ? { ok: true, propertyId: row.property_id } : { ok: false };
    }
  }
}

function entityKey(kind: string, id: string): string {
  return `${kind}:${id}`;
}

export async function resolveFinancialEntities(
  householdId: string,
  links: Array<{ entity_kind: string; entity_id: string }>,
): Promise<Map<string, ResolvedFinancialEntity>> {
  const idsByKind = new Map<FinancialEntityKind, Set<string>>();
  for (const link of links) {
    if (!isFinancialEntityKind(link.entity_kind)) continue;
    const set = idsByKind.get(link.entity_kind) ?? new Set<string>();
    set.add(link.entity_id);
    idsByKind.set(link.entity_kind, set);
  }

  const resolved = new Map<string, ResolvedFinancialEntity>();
  const tasks: Promise<void>[] = [];

  const remember = (kind: FinancialEntityKind, id: string, label: string, propertyId?: string | null) => {
    resolved.set(entityKey(kind, id), { label, href: financialEntityHref(kind, id, propertyId) });
  };

  const ids = (kind: FinancialEntityKind) => [...(idsByKind.get(kind) ?? [])];

  if (ids("loan").length) {
    tasks.push(
      prisma.loans
        .findMany({
          where: { household_id: householdId, id: { in: ids("loan") } },
          select: { id: true, institution_name: true, loan_number: true },
        })
        .then((rows) => {
          for (const row of rows) remember("loan", row.id, joinLabel([row.institution_name, row.loan_number]));
        }),
    );
  }
  if (ids("car").length) {
    tasks.push(
      prisma.cars
        .findMany({
          where: { household_id: householdId, id: { in: ids("car") } },
          select: { id: true, custom_name: true, maker: true, model: true },
        })
        .then((rows) => {
          for (const row of rows) {
            remember("car", row.id, row.custom_name?.trim() || joinLabel([row.maker, row.model]));
          }
        }),
    );
  }
  if (ids("property").length) {
    tasks.push(
      prisma.properties
        .findMany({
          where: { household_id: householdId, id: { in: ids("property") } },
          select: { id: true, name: true },
        })
        .then((rows) => {
          for (const row of rows) remember("property", row.id, row.name);
        }),
    );
  }
  if (ids("significant_purchase").length) {
    tasks.push(
      prisma.significant_purchases
        .findMany({
          where: { household_id: householdId, id: { in: ids("significant_purchase") } },
          select: { id: true, item_name: true },
        })
        .then((rows) => {
          for (const row of rows) remember("significant_purchase", row.id, row.item_name);
        }),
    );
  }
  if (ids("bank_account").length) {
    tasks.push(
      prisma.bank_accounts
        .findMany({
          where: { household_id: householdId, id: { in: ids("bank_account") } },
          select: { id: true, account_name: true, bank_name: true },
        })
        .then((rows) => {
          for (const row of rows) remember("bank_account", row.id, joinLabel([row.account_name, row.bank_name]));
        }),
    );
  }
  if (ids("credit_card").length) {
    tasks.push(
      prisma.credit_cards
        .findMany({
          where: { household_id: householdId, id: { in: ids("credit_card") } },
          select: { id: true, card_name: true, card_last_four: true },
        })
        .then((rows) => {
          for (const row of rows) remember("credit_card", row.id, joinLabel([row.card_name, row.card_last_four]));
        }),
    );
  }
  if (ids("digital_payment_method").length) {
    tasks.push(
      prisma.digital_payment_methods
        .findMany({
          where: { household_id: householdId, id: { in: ids("digital_payment_method") } },
          select: { id: true, name: true },
        })
        .then((rows) => {
          for (const row of rows) remember("digital_payment_method", row.id, row.name);
        }),
    );
  }
  if (ids("subscription").length) {
    tasks.push(
      prisma.subscriptions
        .findMany({
          where: { household_id: householdId, id: { in: ids("subscription") } },
          select: { id: true, name: true },
        })
        .then((rows) => {
          for (const row of rows) remember("subscription", row.id, row.name);
        }),
    );
  }
  if (ids("donation").length) {
    tasks.push(
      prisma.donations
        .findMany({
          where: { household_id: householdId, id: { in: ids("donation") } },
          select: { id: true, organization_name: true },
        })
        .then((rows) => {
          for (const row of rows) remember("donation", row.id, row.organization_name);
        }),
    );
  }
  if (ids("insurance_policy").length) {
    tasks.push(
      prisma.insurance_policies
        .findMany({
          where: { household_id: householdId, id: { in: ids("insurance_policy") } },
          select: { id: true, policy_name: true, provider_name: true },
        })
        .then((rows) => {
          for (const row of rows) remember("insurance_policy", row.id, joinLabel([row.policy_name, row.provider_name]));
        }),
    );
  }
  if (ids("savings_policy").length) {
    tasks.push(
      prisma.savings_policies
        .findMany({
          where: { household_id: householdId, id: { in: ids("savings_policy") } },
          select: { id: true, policy_name: true, provider_name: true },
        })
        .then((rows) => {
          for (const row of rows) remember("savings_policy", row.id, joinLabel([row.policy_name, row.provider_name]));
        }),
    );
  }
  if (ids("job").length) {
    tasks.push(
      prisma.jobs
        .findMany({
          where: { household_id: householdId, id: { in: ids("job") } },
          select: { id: true, job_title: true, employer_name: true },
        })
        .then((rows) => {
          for (const row of rows) remember("job", row.id, joinLabel([row.job_title, row.employer_name]));
        }),
    );
  }
  if (ids("trip").length) {
    tasks.push(
      prisma.trips
        .findMany({
          where: { household_id: householdId, id: { in: ids("trip") } },
          select: { id: true, name: true },
        })
        .then((rows) => {
          for (const row of rows) remember("trip", row.id, row.name);
        }),
    );
  }
  if (ids("study").length) {
    tasks.push(
      prisma.studies_and_classes
        .findMany({
          where: { household_id: householdId, id: { in: ids("study") } },
          select: { id: true, name: true },
        })
        .then((rows) => {
          for (const row of rows) remember("study", row.id, row.name);
        }),
    );
  }
  if (ids("family_member").length) {
    tasks.push(
      prisma.family_members
        .findMany({
          where: { household_id: householdId, id: { in: ids("family_member") } },
          select: { id: true, full_name: true },
        })
        .then((rows) => {
          for (const row of rows) remember("family_member", row.id, row.full_name);
        }),
    );
  }
  if (ids("medical_appointment").length) {
    tasks.push(
      prisma.medical_appointments
        .findMany({
          where: { household_id: householdId, id: { in: ids("medical_appointment") } },
          select: { id: true, provider_name: true },
        })
        .then((rows) => {
          for (const row of rows) remember("medical_appointment", row.id, row.provider_name);
        }),
    );
  }
  if (ids("rental").length) {
    tasks.push(
      prisma.rentals
        .findMany({
          where: { household_id: householdId, id: { in: ids("rental") } },
          select: { id: true, rental_type: true, property_id: true, property: { select: { name: true } } },
        })
        .then((rows) => {
          for (const row of rows) {
            remember(
              "rental",
              row.id,
              joinLabel([row.property.name, row.rental_type.replaceAll("_", " ")]),
              row.property_id,
            );
          }
        }),
    );
  }

  await Promise.all(tasks);
  return resolved;
}

export function resolvedEntityKey(kind: string, id: string): string {
  return entityKey(kind, id);
}
