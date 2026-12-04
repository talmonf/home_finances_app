"use server";

import { prisma, requireHouseholdMember, getCurrentHouseholdId } from "@/lib/auth";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  eventKindAllowsEntity,
  financialEntityExists,
  financialEntityRevalidatePath,
  isFinancialEntityKind,
  isFinancialEventKind,
  safeDashboardReturnPath,
} from "@/lib/financial-events";
import { syncLoanRepaymentFromEvent } from "@/lib/loan-repayment-events";

function parseDateOnlyLocalNoon(raw: string): Date | null {
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const monthIndex = Number(match[2]) - 1;
  const day = Number(match[3]);
  const date = new Date(year, monthIndex, day, 12, 0, 0, 0);
  if (date.getFullYear() !== year || date.getMonth() !== monthIndex || date.getDate() !== day) return null;
  return date;
}

function parseOptionalAmount(raw: string | null): { ok: true; value: string | null } | { ok: false; error: string } {
  const text = raw?.trim() ?? "";
  if (!text) return { ok: true, value: null };
  const amount = Number(text.replace(",", "."));
  if (!Number.isFinite(amount) || amount < 0) return { ok: false, error: "Invalid amount" };
  return { ok: true, value: amount.toFixed(2) };
}

function redirectWithError(path: string, error: string): never {
  const separator = path.includes("?") ? "&" : "?";
  redirect(`${path}${separator}error=${encodeURIComponent(error)}`);
}

async function readEventInput(formData: FormData, householdId: string, fallbackPath: string) {
  const eventKindRaw = (formData.get("event_kind") as string | null)?.trim() ?? "";
  const entityKindRaw = (formData.get("entity_kind") as string | null)?.trim() ?? "";
  const entityId = (formData.get("entity_id") as string | null)?.trim() ?? "";
  const eventDateRaw = (formData.get("event_date") as string | null)?.trim() ?? "";
  const titleRaw = (formData.get("title") as string | null)?.trim() ?? "";
  const notesRaw = (formData.get("notes") as string | null)?.trim() ?? "";
  const currencyRaw = ((formData.get("currency") as string | null)?.trim() ?? "").toUpperCase();
  const returnTo = safeDashboardReturnPath((formData.get("return_to") as string | null) ?? null);

  if (!isFinancialEventKind(eventKindRaw)) redirectWithError(fallbackPath, "Choose what happened");
  if (!isFinancialEntityKind(entityKindRaw) || !eventKindAllowsEntity(eventKindRaw, entityKindRaw)) {
    redirectWithError(fallbackPath, "That record type does not match this event");
  }
  if (!entityId) redirectWithError(fallbackPath, "Choose the linked record");

  const eventDate = parseDateOnlyLocalNoon(eventDateRaw);
  if (!eventDate) redirectWithError(fallbackPath, "Enter a valid date");

  if (eventKindRaw === "other" && !titleRaw) redirectWithError(fallbackPath, "Describe what happened");
  if (titleRaw.length > 200) redirectWithError(fallbackPath, "Title is too long");
  if (notesRaw.length > 4000) redirectWithError(fallbackPath, "Notes are too long");

  const amount = parseOptionalAmount((formData.get("amount") as string | null) ?? null);
  if (!amount.ok) redirectWithError(fallbackPath, amount.error);

  let currency: string | null = null;
  if (amount.value) {
    if (!/^[A-Z]{3}$/.test(currencyRaw)) redirectWithError(fallbackPath, "Use a 3-letter currency code");
    currency = currencyRaw;
  }

  const entity = await financialEntityExists(householdId, entityKindRaw, entityId);
  if (!entity.ok) redirectWithError(fallbackPath, "Linked record was not found");

  return {
    eventKind: eventKindRaw,
    entityKind: entityKindRaw,
    entityId,
    propertyId: entity.propertyId,
    eventDate,
    title: titleRaw || null,
    notes: notesRaw || null,
    amount: amount.value,
    currency,
    returnTo,
  };
}

function revalidateEventPaths(entityKind: Parameters<typeof financialEntityRevalidatePath>[0], entityId: string, propertyId: string | null) {
  revalidatePath("/dashboard/events");
  revalidatePath(financialEntityRevalidatePath(entityKind, entityId, propertyId));
}

export async function createFinancialEvent(formData: FormData) {
  await requireHouseholdMember();
  const householdId = await getCurrentHouseholdId();
  if (!householdId) redirect("/");

  const returnTo = safeDashboardReturnPath((formData.get("return_to") as string | null) ?? null);
  const preset = new URLSearchParams({ modal: "new" });
  if (returnTo) preset.set("returnTo", returnTo);
  const presetKind = (formData.get("entity_kind") as string | null)?.trim();
  const presetId = (formData.get("entity_id") as string | null)?.trim();
  if (presetKind) preset.set("entityKind", presetKind);
  if (presetId) preset.set("entityId", presetId);
  const fallback = `/dashboard/events?${preset.toString()}`;
  const input = await readEventInput(formData, householdId, fallback);

  const created = await prisma.financial_events.create({
    data: {
      household_id: householdId,
      event_date: input.eventDate,
      event_kind: input.eventKind,
      title: input.title,
      entity_kind: input.entityKind,
      entity_id: input.entityId,
      amount: input.amount,
      currency: input.currency,
      notes: input.notes,
    },
  });
  await syncLoanRepaymentFromEvent(created);

  revalidateEventPaths(input.entityKind, input.entityId, input.propertyId);
  redirect(input.returnTo ?? "/dashboard/events?created=1");
}

export async function updateFinancialEvent(formData: FormData) {
  await requireHouseholdMember();
  const householdId = await getCurrentHouseholdId();
  if (!householdId) redirect("/");

  const id = (formData.get("id") as string | null)?.trim() ?? "";
  if (!id) redirect("/dashboard/events?error=Not+found");

  const existing = await prisma.financial_events.findFirst({
    where: { id, household_id: householdId },
    select: { id: true, entity_kind: true, entity_id: true },
  });
  if (!existing) redirect("/dashboard/events?error=Not+found");

  const returnTo = safeDashboardReturnPath((formData.get("return_to") as string | null) ?? null);
  const fallback = returnTo
    ? `/dashboard/events/${id}?returnTo=${encodeURIComponent(returnTo)}`
    : `/dashboard/events/${id}`;
  const input = await readEventInput(formData, householdId, fallback);

  const updated = await prisma.financial_events.update({
    where: { id },
    data: {
      event_date: input.eventDate,
      event_kind: input.eventKind,
      title: input.title,
      entity_kind: input.entityKind,
      entity_id: input.entityId,
      amount: input.amount,
      currency: input.currency,
      notes: input.notes,
    },
  });
  await syncLoanRepaymentFromEvent(updated);

  if (isFinancialEntityKind(existing.entity_kind)) {
    const previous = await financialEntityExists(householdId, existing.entity_kind, existing.entity_id);
    revalidateEventPaths(existing.entity_kind, existing.entity_id, previous.ok ? previous.propertyId : null);
  } else {
    revalidatePath("/dashboard/events");
  }
  revalidateEventPaths(input.entityKind, input.entityId, input.propertyId);
  redirect(input.returnTo ?? "/dashboard/events?updated=1");
}

export async function deleteFinancialEvent(formData: FormData) {
  await requireHouseholdMember();
  const householdId = await getCurrentHouseholdId();
  if (!householdId) redirect("/");

  const id = (formData.get("id") as string | null)?.trim() ?? "";
  const returnTo = safeDashboardReturnPath((formData.get("return_to") as string | null) ?? null) ?? "/dashboard/events";
  if (!id) redirect(returnTo);

  const existing = await prisma.financial_events.findFirst({
    where: { id, household_id: householdId },
    select: { id: true, entity_kind: true, entity_id: true },
  });
  if (!existing) redirect(returnTo);

  await prisma.financial_events.delete({ where: { id } });

  if (isFinancialEntityKind(existing.entity_kind)) {
    const entity = await financialEntityExists(householdId, existing.entity_kind, existing.entity_id);
    revalidateEventPaths(existing.entity_kind, existing.entity_id, entity.ok ? entity.propertyId : null);
  } else {
    revalidatePath("/dashboard/events");
  }

  redirect(returnTo);
}
