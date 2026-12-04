"use client";

import { FormEvent, useState, type ReactNode } from "react";
import { parseMoneyInput } from "@/lib/amount-input";

export function ActivityEntryForm({
  action,
  className,
  amountName,
  amountLabel,
  children,
}: {
  action: (formData: FormData) => void | Promise<void>;
  className?: string;
  amountName: string;
  amountLabel: string;
  children: ReactNode;
}) {
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    const data = new FormData(event.currentTarget);
    const amount = String(data.get(amountName) ?? "").trim();
    const note = String(data.get("note") ?? "").trim();
    const kind = String(data.get("event_kind") ?? "").trim();
    let message: string | null = null;
    if (!amount) message = `${amountLabel} is required`;
    else if (parseMoneyInput(amount) == null) message = `${amountLabel} must be a number, such as 80,716.00`;
    else if (note.length > 2000) message = "Note is too long";
    else if (kind && kind !== "loan_repaid_partial" && kind !== "loan_repaid_full") message = "Choose a repayment kind";

    if (message || event.defaultPrevented) {
      event.preventDefault();
      setError(message);
      setSaving(false);
      return;
    }
    setError(null);
    setSaving(true);
  }

  return (
    <form action={action} className={className} data-skip-global-submit-feedback="" onSubmit={onSubmit}>
      {error ? (
        <p className="text-sm text-rose-300 col-span-full" role="alert">
          {error}
        </p>
      ) : null}
      {children}
      {saving ? <span className="sr-only">Saving</span> : null}
    </form>
  );
}
