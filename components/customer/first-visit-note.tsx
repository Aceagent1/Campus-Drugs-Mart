"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { PhoneIcon } from "@/components/ui/icons";
import { WELCOME_STORAGE_KEY } from "@/lib/device-storage";

/**
 * A small, dismissible welcome note shown once per device. It is not a cookie
 * banner and does not block anything: it simply explains that the cart and the
 * saved name/phone stay in this browser so the next checkout is quicker.
 *
 * The note sits above the mobile bottom navigation and below overlays such as
 * the checkout action bar, so it can never cover the primary tap targets.
 */
export function FirstVisitNote() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    try {
      if (window.localStorage.getItem(WELCOME_STORAGE_KEY) !== "1") setVisible(true);
    } catch {
      // Storage can be unavailable (private mode, blocked cookies). The note is
      // optional, so staying hidden is the safe fallback.
    }
  }, []);

  const dismiss = () => {
    setVisible(false);
    try {
      window.localStorage.setItem(WELCOME_STORAGE_KEY, "1");
    } catch {
      // It still hides for this view even when storage is blocked.
    }
  };

  if (!visible) return null;

  return (
    <aside
      aria-label="A quick note about this phone"
      className="fixed inset-x-3 bottom-[calc(var(--bottom-nav-h)_+_0.75rem)] z-20 rounded-2xl border border-line bg-surface/95 p-3.5 shadow-2xl backdrop-blur-xl sm:inset-x-auto sm:right-4 sm:w-[22rem] sm:p-4 lg:bottom-6"
    >
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-mint/15 text-mint"
        >
          <PhoneIcon size={17} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold">Good to see you!</p>
          <p className="mt-1 text-xs leading-relaxed text-muted">
            Your cart, name and phone stay on this phone, so your next visit is quicker. No sign-in
            needed.
          </p>
        </div>
      </div>
      <div className="mt-3 flex items-center justify-between gap-2">
        <Link
          href="/privacy"
          className="inline-flex min-h-9 items-center text-[11px] font-medium text-muted underline-offset-2 transition hover:text-text hover:underline"
        >
          What we save
        </Link>
        <Button
          type="button"
          size="sm"
          className="min-h-11 px-5 active:scale-[0.98]"
          onClick={dismiss}
        >
          OK
        </Button>
      </div>
    </aside>
  );
}
