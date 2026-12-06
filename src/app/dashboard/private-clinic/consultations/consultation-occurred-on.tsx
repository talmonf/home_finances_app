"use client";

import { createContext, useContext, useMemo, useState, type ComponentProps, type ReactNode } from "react";
import { SplitDateTimeField } from "@/components/split-datetime-field";

type ConsultationOccurredOn = {
  /** `yyyy-mm-dd` from the consultation date field, or empty when that field is blank. */
  isoDate: string;
  setIsoDate: (isoYmd: string) => void;
};

const ConsultationOccurredOnContext = createContext<ConsultationOccurredOn | null>(null);

export function ConsultationOccurredOnProvider({
  initialIso = "",
  children,
}: {
  initialIso?: string;
  children: ReactNode;
}) {
  const [isoDate, setIsoDate] = useState(initialIso);
  const value = useMemo(() => ({ isoDate, setIsoDate }), [isoDate]);
  return <ConsultationOccurredOnContext.Provider value={value}>{children}</ConsultationOccurredOnContext.Provider>;
}

export function useConsultationOccurredOn(): ConsultationOccurredOn {
  const value = useContext(ConsultationOccurredOnContext);
  if (!value) {
    throw new Error("Consultation date is unavailable");
  }
  return value;
}

export function ConsultationOccurredAtField(props: ComponentProps<typeof SplitDateTimeField>) {
  const { setIsoDate } = useConsultationOccurredOn();
  return <SplitDateTimeField {...props} onDateChange={setIsoDate} />;
}
