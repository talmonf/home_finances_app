"use client";

import { useEffect, useRef, useState } from "react";
import { AGE_AT_START_MAX_YEARS, ageAtStartFromIsoDates } from "@/lib/therapy/client-age-at-start";
import { OBFUSCATED } from "@/lib/privacy-display";

function readHiddenIso(form: HTMLFormElement, name: string): string {
  const input = form.querySelector(`input[type="hidden"][name="${name}"]`) as HTMLInputElement | null;
  return input?.value.trim() ?? "";
}

export function TherapyClientAgeAtStartField({
  id,
  dateOfBirthName,
  startDateName,
  defaultDateOfBirthIso,
  defaultStartDateIso,
  defaultAgeAtStart,
  obfuscate,
  label,
  hintCalculated,
  hintManual,
}: {
  id: string;
  dateOfBirthName: string;
  startDateName: string;
  defaultDateOfBirthIso: string;
  defaultStartDateIso: string;
  defaultAgeAtStart: number | null;
  obfuscate: boolean;
  label: string;
  hintCalculated: string;
  hintManual: string;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const initialCalculated = ageAtStartFromIsoDates(defaultDateOfBirthIso, defaultStartDateIso);
  const [calculated, setCalculated] = useState(initialCalculated != null);
  const [ageText, setAgeText] = useState(() => {
    if (initialCalculated != null) return String(initialCalculated);
    return defaultAgeAtStart != null ? String(defaultAgeAtStart) : "";
  });

  useEffect(() => {
    if (obfuscate) return;
    const form = rootRef.current?.closest("form");
    if (!form) return;

    const refresh = () => {
      const nextCalculated = ageAtStartFromIsoDates(
        readHiddenIso(form, dateOfBirthName),
        readHiddenIso(form, startDateName),
      );
      if (nextCalculated != null) {
        setCalculated(true);
        setAgeText(String(nextCalculated));
        return;
      }
      setCalculated(false);
    };

    refresh();
    form.addEventListener("input", refresh);
    form.addEventListener("change", refresh);
    return () => {
      form.removeEventListener("input", refresh);
      form.removeEventListener("change", refresh);
    };
  }, [dateOfBirthName, obfuscate, startDateName]);

  if (obfuscate) {
    return (
      <div ref={rootRef} className="space-y-1">
        <p className="block text-xs text-slate-400">{label}</p>
        <input type="hidden" name="age_at_start" value={ageText} />
        <input
          id={id}
          readOnly
          value={ageText ? OBFUSCATED : ""}
          className="w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100"
        />
      </div>
    );
  }

  return (
    <div ref={rootRef} className="space-y-1">
      <label htmlFor={id} className="block text-xs text-slate-400">
        {label}
      </label>
      <input
        id={id}
        name="age_at_start"
        type="number"
        min={0}
        max={AGE_AT_START_MAX_YEARS}
        step={1}
        inputMode="numeric"
        readOnly={calculated}
        value={ageText}
        onChange={(event) => {
          if (!calculated) setAgeText(event.target.value);
        }}
        className="w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100 read-only:bg-slate-950/40"
      />
      <p className="text-xs text-slate-500">{calculated ? hintCalculated : hintManual}</p>
    </div>
  );
}
