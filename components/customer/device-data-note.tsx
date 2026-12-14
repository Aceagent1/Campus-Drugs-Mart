"use client";

import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { CheckIcon, ShieldIcon, TrashIcon } from "@/components/ui/icons";
import { clearDeviceData, type ClearDeviceDataResult } from "@/lib/device-storage";
import { cn } from "@/lib/cn";

type Phase = "idle" | "confirm" | "clearing" | "cleared" | "error";

/**
 * Compact, plain-English disclosure of everything the shop keeps in this
 * browser, with a two-step clear action. Clearing reloads the page so the
 * in-memory cart/profile/order state cannot linger after storage is removed.
 */
export function DeviceDataNote({ className }: { className?: string }) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [result, setResult] = useState<ClearDeviceDataResult | null>(null);
  const confirmTitleId = useId();

  const clear = async () => {
    setPhase("clearing");
    try {
      const cleared = await clearDeviceData();
      setResult(cleared);
      setPhase("cleared");
      // Let the status be readable, then reload so visible state resets too.
      window.setTimeout(() => window.location.reload(), 1200);
    } catch {
      setPhase("error");
    }
  };

  const removedCount = result
    ? result.removedLocalStorageKeys.length + result.removedSessionStorageKeys.length
    : 0;

  return (
    <section
      aria-labelledby="device-data-title"
      className={cn("rounded-2xl border border-line/60 bg-surface p-3.5 sm:p-4", className)}
    >
      <h2
        id="device-data-title"
        className="flex items-center gap-1.5 font-display text-sm font-bold tracking-[-0.02em]"
      >
        <ShieldIcon size={14} className="shrink-0 text-muted" />
        On this device
      </h2>
      <p className="mt-1 text-[11px] leading-relaxed text-muted sm:text-xs">
        No customer login — your details, cart and preferences stay in this browser only.
      </p>

      <ul className="mt-2.5 flex flex-wrap gap-1.5" aria-label="Stored on this device">
        {["Details & cart", "Saved & activity", "Preferences"].map((item) => (
          <li
            key={item}
            className="rounded-full border border-line/70 bg-surface2/60 px-2.5 py-1 text-[11px] font-medium text-text/80"
          >
            {item}
          </li>
        ))}
      </ul>

      <p className="mt-2.5 text-[11px] leading-relaxed text-muted sm:text-xs">
        Order records on the shop&apos;s server are kept for legal and tax reasons.
      </p>

      {phase === "idle" || phase === "error" ? (
        <div className="mt-3 flex flex-col gap-2">
          {phase === "error" ? (
            <p role="alert" className="text-[11px] leading-relaxed text-coral">
              Could not clear everything. Close other tabs of this site and try again.
            </p>
          ) : null}
          <Button
            type="button"
            variant="outline"
            className="min-h-11 w-full rounded-xl text-xs sm:w-auto"
            onClick={() => setPhase("confirm")}
          >
            <TrashIcon size={14} />
            Clear my data on this device
          </Button>
        </div>
      ) : null}

      {phase === "confirm" ? (
        <div
          role="alertdialog"
          aria-labelledby={confirmTitleId}
          className="mt-3 rounded-xl border border-coral/30 bg-coral/5 p-3 sm:p-3.5"
        >
          <p
            id={confirmTitleId}
            className="text-xs font-semibold leading-relaxed text-text sm:text-sm"
          >
            Clear cart, profile, saved items, order list, preferences and offline files?
          </p>
          <p className="mt-1 text-[11px] leading-relaxed text-muted sm:text-xs">
            This cannot be undone on this device. Order records on the shop&apos;s server are
            kept.
          </p>
          <div className="mt-2.5 flex flex-col gap-2 sm:flex-row">
            <Button
              type="button"
              className="min-h-11 rounded-xl bg-coral text-white text-xs hover:brightness-105 sm:flex-1"
              onClick={() => void clear()}
            >
              Yes, clear device data
            </Button>
            <Button
              type="button"
              variant="outline"
              className="min-h-11 rounded-xl text-xs sm:flex-1"
              onClick={() => setPhase("idle")}
            >
              Cancel
            </Button>
          </div>
        </div>
      ) : null}

      {phase === "clearing" ? (
        <p role="status" className="mt-3 text-[11px] text-muted sm:text-xs">
          Clearing this device…
        </p>
      ) : null}

      {phase === "cleared" ? (
        <p
          role="status"
          className="mt-3 flex items-start gap-1.5 rounded-xl bg-mint/10 px-3 py-2.5 text-[11px] leading-relaxed text-pine dark:text-mint sm:text-xs"
        >
          <CheckIcon size={13} className="mt-0.5 shrink-0" />
          <span>
            Cleared {removedCount} stored {removedCount === 1 ? "item" : "items"} and{" "}
            {result?.deletedCaches.length ?? 0} offline{" "}
            {result?.deletedCaches.length === 1 ? "cache" : "caches"}. Reloading…
            {result && result.failedCaches.length > 0
              ? " Some offline files could not be removed; close other tabs and try again."
              : ""}
          </span>
        </p>
      ) : null}
    </section>
  );
}
