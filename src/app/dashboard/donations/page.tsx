import {
  prisma,
  requireHouseholdMember,
  getCurrentHouseholdId,
  getCurrentHouseholdDateDisplayFormat,
  getCurrentObfuscateSensitive,
  getCurrentUiLanguage,
} from "@/lib/auth";
import { formatCreditCardOptionLabel } from "@/lib/credit-card-label";
import { formatHouseholdDate } from "@/lib/household-date-format";
import { maskSensitiveAmount, maskSensitiveText } from "@/lib/privacy-display";
import { DonationKind } from "@/generated/prisma/enums";
import { DashboardAddButton } from "@/components/dashboard-add-button";
import { DashboardModal } from "@/components/dashboard-modal";
import Link from "next/link";
import { redirect } from "next/navigation";
import { createDonation } from "./actions";
import { DonationForm } from "./DonationForm";

export const dynamic = "force-dynamic";

type PageProps = {
  searchParams?: Promise<{
    created?: string;
    updated?: string;
    error?: string;
    modal?: string;
  }>;
};

function formatMoney(value: unknown) {
  if (value == null) return "—";
  const n =
    typeof value === "object" &&
    value !== null &&
    "toNumber" in value
      ? (value as { toNumber(): number }).toNumber()
      : Number(value);
  return Number.isNaN(n)
    ? "—"
    : n.toLocaleString("en-IL", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function formatPaymentDetail(
  d: {
  payment_method: string | null;
  credit_card?: {
    card_name: string;
    card_last_four: string;
    family_member?: { full_name: string | null } | null;
  } | null;
  bank_account?: { account_name: string; bank_name: string } | null;
  digital_payment_method?: { name: string } | null;
},
  language: "en" | "he",
  obfuscate: boolean,
) {
  switch (d.payment_method) {
    case "cash":
      return language === "he" ? "מזומן" : "Cash";
    case "credit_card":
      return d.credit_card
        ? maskSensitiveText(
            obfuscate,
            formatCreditCardOptionLabel(d.credit_card),
          )
        : language === "he"
          ? "כרטיס אשראי"
          : "Credit card";
    case "bank_account":
      return d.bank_account
        ? maskSensitiveText(
            obfuscate,
            `${d.bank_account.account_name} · ${d.bank_account.bank_name}`,
          )
        : language === "he"
          ? "חשבון בנק"
          : "Bank account";
    case "digital_wallet":
      return d.digital_payment_method
        ? maskSensitiveText(obfuscate, d.digital_payment_method.name)
        : language === "he"
          ? "ארנק דיגיטלי"
          : "Digital wallet";
    case "other":
      return language === "he" ? "אחר" : "Other";
    default:
      return "—";
  }
}

export default async function DonationsPage({ searchParams }: PageProps) {
  await requireHouseholdMember();
  const householdId = await getCurrentHouseholdId();
  if (!householdId) redirect("/");

  const dateDisplayFormat = await getCurrentHouseholdDateDisplayFormat();
  const uiLanguage = await getCurrentUiLanguage();
  const obfuscate = await getCurrentObfuscateSensitive();
  const isHebrew = uiLanguage === "he";
  const resolvedSearchParams = searchParams ? await searchParams : undefined;
  const modalMode = resolvedSearchParams?.modal === "new" ? "new" : null;
  const errorMessage = resolvedSearchParams?.error
    ? decodeURIComponent(resolvedSearchParams.error.replace(/\+/g, " "))
    : null;
  const showPageError = Boolean(errorMessage && modalMode !== "new");

  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  const [rows, payees, familyMembers, creditCards, bankAccounts, digitalPaymentMethods] = await Promise.all([
    prisma.donations.findMany({
      where: { household_id: householdId },
      include: {
        payee: true,
        family_member: true,
        credit_card: { include: { family_member: { select: { full_name: true } } } },
        bank_account: true,
        digital_payment_method: true,
      },
      orderBy: [{ created_at: "desc" }],
    }),
    prisma.payees.findMany({
      where: { household_id: householdId },
      orderBy: { name: "asc" },
    }),
    prisma.family_members.findMany({
      where: { household_id: householdId, is_active: true },
      orderBy: { full_name: "asc" },
    }),
    prisma.credit_cards.findMany({
      where: {
        household_id: householdId,
        cancelled_at: null,
        OR: [{ expiry_date: null }, { expiry_date: { gte: today } }],
      },
      include: { family_member: { select: { full_name: true } } },
      orderBy: { card_name: "asc" },
    }),
    prisma.bank_accounts.findMany({
      where: { household_id: householdId, is_active: true },
      orderBy: { account_name: "asc" },
    }),
    prisma.digital_payment_methods.findMany({
      where: { household_id: householdId, is_active: true },
      orderBy: { name: "asc" },
    }),
  ]);

  return (
    <div className="flex min-h-screen justify-center bg-slate-950 px-4 py-10">
      <div className="w-full max-w-screen-2xl space-y-8 rounded-2xl bg-slate-900 p-8 shadow-xl shadow-slate-950/60 ring-1 ring-slate-700">
        <header className="space-y-3">
          <div>
            <Link href="/" className="mb-2 inline-block text-sm text-slate-400 hover:text-slate-200">
              {isHebrew ? "חזרה ללוח הבקרה →" : "← Back to dashboard"}
            </Link>
            <h1 className="text-2xl font-semibold text-slate-50">Donations</h1>
            <p className="text-sm text-slate-400">
              Record one-time gifts and monthly commitments, with organization details for tax (Seif 46)
              tracking. Set an optional renewal date to include the entry on Upcoming renewals.
            </p>
          </div>

          {(resolvedSearchParams?.created ||
            resolvedSearchParams?.updated ||
            showPageError) && (
            <div
              className={`flex items-center justify-between rounded-lg border px-3 py-2 text-xs ${
                showPageError
                  ? "border-rose-600 bg-rose-950/60 text-rose-100"
                  : "border-emerald-600 bg-emerald-950/40 text-emerald-100"
              }`}
            >
              <span>
                {showPageError
                  ? errorMessage
                  : resolvedSearchParams?.created
                    ? "Donation saved."
                    : "Updated."}
              </span>
            </div>
          )}
        </header>

        {modalMode === "new" ? (
          <DashboardModal
            title={isHebrew ? "הוספת תרומה" : "Add donation"}
            closeHref="/dashboard/donations"
            closeLabel={isHebrew ? "ביטול" : "Cancel"}
          >
            {errorMessage ? (
              <div className="mb-4 rounded-lg border border-rose-600 bg-rose-950/60 px-3 py-2 text-xs text-rose-100">
                {errorMessage}
              </div>
            ) : null}
            <DonationForm
              action={createDonation}
              payees={payees.map((p) => ({ id: p.id, name: p.name }))}
              familyMembers={familyMembers.map((m) => ({ id: m.id, full_name: m.full_name }))}
              creditCards={creditCards.map((c) => ({ id: c.id, label: formatCreditCardOptionLabel(c) }))}
              bankAccounts={bankAccounts.map((a) => ({ id: a.id, label: `${a.account_name} · ${a.bank_name}` }))}
              digitalPaymentMethods={digitalPaymentMethods.map((d) => ({ id: d.id, label: d.name }))}
              uiLanguage={uiLanguage}
              dateDisplayFormat={dateDisplayFormat}
            />
          </DashboardModal>
        ) : null}

        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-medium text-slate-200">{isHebrew ? "תרומות שתועדו" : "Recorded donations"}</h2>
            <DashboardAddButton basePath="/dashboard/donations" label={isHebrew ? "הוספת תרומה" : "Add donation"} />
          </div>
          {rows.length === 0 ? (
            <p className="rounded-xl border border-slate-700 bg-slate-900/60 p-6 text-center text-sm text-slate-400">
              {isHebrew ? "אין עדיין תרומות." : "No donations yet."}
            </p>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-slate-700">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-700 bg-slate-800/80">
                    <th className="px-4 py-3 font-medium text-slate-300">{isHebrew ? "סוג" : "Type"}</th>
                    <th className="px-4 py-3 font-medium text-slate-300">Organization</th>
                    <th className="px-4 py-3 font-medium text-slate-300">{isHebrew ? "קטגוריה" : "Category"}</th>
                    <th className="px-4 py-3 font-medium text-slate-300">{isHebrew ? "סכום" : "Amount"}</th>
                    <th className="px-4 py-3 font-medium text-slate-300">Tax / Seif 46</th>
                    <th className="px-4 py-3 font-medium text-slate-300">Contact</th>
                    <th className="px-4 py-3 font-medium text-slate-300">Renewal</th>
                    <th className="px-4 py-3 font-medium text-slate-300">Notes</th>
                    <th className="px-4 py-3 font-medium text-slate-300">{isHebrew ? "סטטוס" : "Status"}</th>
                    <th className="px-4 py-3 font-medium text-slate-300">{isHebrew ? "בן משפחה / תשלום" : "Family / Payment"}</th>
                    <th className="px-4 py-3 font-medium text-slate-300">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((d) => {
                    const amountSummary =
                      d.kind === DonationKind.one_time
                        ? `${maskSensitiveAmount(obfuscate, `${formatMoney(d.one_time_amount)} ${d.currency}`)} on ${formatHouseholdDate(d.donation_date, dateDisplayFormat)}`
                        : `${maskSensitiveAmount(obfuscate, `${formatMoney(d.monthly_amount)} ${d.currency}`)}/mo × ${d.commitment_months ?? "—"} mo${
                            d.commitment_start_date
                              ? ` (from ${formatHouseholdDate(d.commitment_start_date, dateDisplayFormat)})`
                              : ""
                          }`;
                    return (
                      <tr key={d.id} className="border-b border-slate-700/80 hover:bg-slate-800/40">
                        <td className="px-4 py-3 text-slate-300">
                          {d.kind === DonationKind.one_time ? (isHebrew ? "חד פעמי" : "One-time") : isHebrew ? "התחייבות חודשית" : "Monthly commitment"}
                        </td>
                        <td className="px-4 py-3 text-slate-100">
                          {maskSensitiveText(obfuscate, d.organization_name)}
                          {d.payee ? (
                            <span className="block text-xs text-slate-500">
                              Payee: {maskSensitiveText(obfuscate, d.payee.name)}
                            </span>
                          ) : null}
                        </td>
                        <td className="px-4 py-3 text-slate-400">{d.category}</td>
                        <td className="px-4 py-3 text-slate-400">{amountSummary}</td>
                        <td className="px-4 py-3 text-slate-400">
                          <div>{maskSensitiveText(obfuscate, d.organization_tax_number) || "—"}</div>
                          <div className="text-xs text-slate-500">
                            {d.provides_seif_46_receipts ? "Seif 46 receipts" : "No Seif 46"}
                          </div>
                          <div className="text-xs text-slate-500">
                            {d.tax_authority_info_passed ? "Submitted to Tax Authority" : "Not submitted to Tax Authority"}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-slate-400">
                          <div>{maskSensitiveText(obfuscate, d.organization_phone) || "—"}</div>
                          <div className="text-xs">
                            {maskSensitiveText(obfuscate, d.organization_email) || "—"}
                          </div>
                          <div className="text-xs">
                            {d.organization_website_url ? (
                              obfuscate ? (
                                maskSensitiveText(obfuscate, d.organization_website_url)
                              ) : (
                                <a
                                  href={d.organization_website_url}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="text-sky-400 hover:text-sky-300"
                                >
                                  Website
                                </a>
                              )
                            ) : (
                              "—"
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-slate-400">
                        {formatHouseholdDate(d.renewal_date, dateDisplayFormat)}
                      </td>
                        <td className="max-w-[12rem] truncate px-4 py-3 text-slate-500" title={obfuscate ? undefined : d.notes ?? undefined}>
                          {maskSensitiveText(obfuscate, d.notes) || "—"}
                        </td>
                        <td className="px-4 py-3">
                          <span className={d.is_active ? "text-emerald-400" : "text-slate-500"}>
                            {d.is_active ? "Active" : "Historic"}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-slate-400">
                          <div>
                            {maskSensitiveText(obfuscate, d.family_member?.full_name) || "—"}
                          </div>
                          <div className="text-xs text-slate-500">
                            {formatPaymentDetail(d, uiLanguage, obfuscate)}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <Link
                            href={`/dashboard/donations/${d.id}`}
                            className="text-xs font-medium text-sky-400 hover:text-sky-300"
                          >
                            {isHebrew ? "עריכה" : "Edit"}
                          </Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
