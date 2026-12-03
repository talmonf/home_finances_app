import { prisma } from "@/lib/auth";
import {
  financialEntityHref,
  isFinancialEntityKind,
  type FinancialEntityKind,
  type FinancialEntityOption,
  type ResolvedFinancialEntity,
} from "@/lib/financial-event-catalog";

export {
  ASSET_ENTITY_KINDS,
  FINANCIAL_ENTITY_KINDS,
  FINANCIAL_EVENT_KINDS,
  defaultEventKindForEntity,
  entityKindsForEvent,
  eventKindAllowsEntity,
  financialEntityHref,
  financialEntityKindLabel,
  financialEntityRevalidatePath,
  financialEventKindLabel,
  financialEventSummary,
  isFinancialEntityKind,
  isFinancialEventKind,
  reportFinancialEventHref,
  safeDashboardReturnPath,
  type FinancialEntityKind,
  type FinancialEntityOption,
  type FinancialEventKind,
  type ResolvedFinancialEntity,
} from "@/lib/financial-event-catalog";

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
