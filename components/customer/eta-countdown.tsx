"use client";

import { useEffect, useState } from "react";
import { ClockIcon } from "@/components/ui/icons";

/** Live "arriving in" pill. Computed on the client to avoid clock mismatches. */
export function EtaCountdown({ dueAt, isLate }: { dueAt: string | null; isLate: boolean }) {
  const [minutes, setMinutes] = useState<number | null>(null);

  useEffect(() => {
    if (!dueAt) return;
    const update = () => {
      const remaining = Math.ceil((Date.parse(dueAt) - Date.now()) / 60000);
      setMinutes(remaining);
    };
    update();
    const timer = window.setInterval(update, 30000);
    return () => window.clearInterval(timer);
  }, [dueAt]);

  if (!dueAt || minutes === null) return null;

  const late = isLate || minutes < 0;
  const label = late
    ? "Delayed · arriving soon"
    : minutes > 1
      ? `Arriving in about ${minutes} min`
      : minutes === 1
        ? "Arriving in about 1 min"
        : "Arriving any minute";

  return (
    <span
      className={
        late
          ? "inline-flex items-center gap-1.5 rounded-full border border-accent/40 bg-accent/10 px-3 py-1.5 text-xs font-semibold text-accent"
          : "inline-flex items-center gap-1.5 rounded-full border border-mint/40 bg-mint/15 px-3 py-1.5 text-xs font-semibold text-pine dark:text-mint"
      }
    >
      <ClockIcon size={13} />
      {label}
    </span>
  );
}
