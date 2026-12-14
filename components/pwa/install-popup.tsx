"use client";

import { useCallback, useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { ArrowRightIcon, CheckIcon, CloseIcon, TruckIcon } from "@/components/ui/icons";
import { InstallAction, detectPlatform, usePlatform } from "./install-button";
import { formatPaise } from "@/lib/money";

const DISMISS_KEY = "cdm.install.prompt.v1";

/**
 * First-visit install advert. Shown once per browser, never inside the
 * installed app. The primary action is the native prompt when the browser
 * offers one; otherwise it explains this device's exact install path inline.
 * It never sends a phone user to the QR code.
 */
export function InstallPopup({ deliveryFeePaise }: { deliveryFeePaise?: number } = {}) {
  const info = usePlatform();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (detectPlatform().standalone) return;
    let dismissed = false;
    try {
      dismissed = window.localStorage.getItem(DISMISS_KEY) === "1";
    } catch {
      dismissed = false;
    }
    if (dismissed) return;

    const onInstalled = () => {
      setOpen(false);
      try {
        window.localStorage.setItem(DISMISS_KEY, "1");
      } catch {
        /* storage blocked */
      }
    };

    window.addEventListener("appinstalled", onInstalled);
    const timer = window.setTimeout(() => setOpen(true), 2600);

    return () => {
      window.removeEventListener("appinstalled", onInstalled);
      window.clearTimeout(timer);
    };
  }, []);

  const dismiss = useCallback(() => {
    setOpen(false);
    try {
      window.localStorage.setItem(DISMISS_KEY, "1");
    } catch {
      /* storage blocked */
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") dismiss();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, dismiss]);

  if (!open) return null;

  const desktop = info?.platform === "desktop";

  return (
    <div
      className="fixed inset-0 z-[60] grid place-items-center p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="install-popup-title"
    >
      <button
        type="button"
        onClick={dismiss}
        aria-label="Close install prompt"
        className="absolute inset-0 bg-black/50 backdrop-blur-sm"
      />

      <div className="relative flex max-h-[calc(100dvh-1.5rem)] w-full max-w-md flex-col overflow-y-auto rounded-3xl bg-surface/95 shadow-2xl backdrop-blur-2xl rise sm:max-h-[calc(100dvh-2rem)]">
        <button
          type="button"
          onClick={dismiss}
          aria-label="Close"
          className="absolute right-3 top-3 z-20 grid h-9 w-9 place-items-center rounded-full bg-surface2/90 text-muted transition hover:text-text active:scale-95"
        >
          <CloseIcon size={18} />
        </button>

        <div className="px-4 pb-4 pt-6 sm:px-6 sm:pb-5 sm:pt-7">
          <div className="flex items-center gap-3 pr-8 sm:gap-4">
            <Image
              src="/brand/v4/logo-master.png"
              alt="Campus Drugs Mart"
              width={64}
              height={64}
              sizes="(min-width: 640px) 56px, 48px"
              className="h-12 w-12 shrink-0 rounded-lg object-contain sm:h-14 sm:w-14"
            />
            <div className="min-w-0">
              <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-accent">
                Campus Drugs Mart
              </p>
              <h2
                id="install-popup-title"
                className="mt-1 font-display text-lg font-bold leading-tight sm:text-xl"
              >
                {desktop ? "Get the app" : "Get the app on your phone"}
              </h2>
            </div>
          </div>

          <p className="mt-3 text-xs leading-relaxed text-muted">
            Add Campus Drugs Mart to your home screen. It installs from your browser as a web
            app (PWA) and opens like any other app.
          </p>

          <ul className="mt-3 flex flex-col gap-1.5 text-[13px] text-muted">
            <li className="flex items-center gap-2">
              <CheckIcon size={15} className="shrink-0 text-mint" /> Faster ordering and live tracking
            </li>
            <li className="flex items-center gap-2">
              <TruckIcon size={15} className="shrink-0 text-mint" />{" "}
              {deliveryFeePaise !== undefined
                ? `Flat ${formatPaise(deliveryFeePaise)} delivery to every hostel`
                : "Low flat delivery to every hostel"}
            </li>
          </ul>

          <div className="mt-4">
            <InstallAction compact desktopHref="/install" onNavigate={dismiss} />
          </div>

          <div className="mt-2 flex items-center justify-between gap-2 text-xs text-muted">
            <button
              type="button"
              onClick={dismiss}
              className="inline-flex h-11 items-center px-1 font-medium"
            >
              Not now
            </button>
            {desktop ? null : (
              <Link
                href="/install"
                onClick={dismiss}
                className="inline-flex h-11 items-center gap-1 font-semibold text-accent"
              >
                How to get the app <ArrowRightIcon size={14} />
              </Link>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
