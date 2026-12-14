"use client";

import Link from "next/link";
import {
  type ReactNode,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";
import { DownloadIcon, ShareIcon } from "@/components/ui/icons";
import { cn } from "@/lib/cn";

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

export type Platform = "android" | "ios" | "desktop";

export type PlatformInfo = {
  platform: Platform;
  /** Any touch input: phone, tablet or a touch-screen laptop. */
  touch: boolean;
  /** Phone or tablet rather than a desktop-class device. */
  mobile: boolean;
  /** Already running as the installed app. */
  standalone: boolean;
};

/**
 * Small client-only platform probe. No dependency, no user-agent database:
 * just the three families this app has distinct install flows for.
 */
export function detectPlatform(): PlatformInfo {
  if (typeof window === "undefined") {
    return { platform: "desktop", touch: false, mobile: false, standalone: false };
  }

  const nav = window.navigator;
  const ua = nav.userAgent || "";
  const maxTouchPoints = nav.maxTouchPoints ?? 0;
  const coarse = window.matchMedia("(pointer: coarse)").matches;
  const touch = maxTouchPoints > 0 || "ontouchstart" in window || coarse;
  // iPadOS 13+ reports a desktop Mac user agent but keeps multi-touch.
  const ipadOs = /Macintosh/i.test(ua) && maxTouchPoints > 1;
  const ios = /iPad|iPhone|iPod/i.test(ua) || ipadOs;
  const android = !ios && /Android/i.test(ua);
  const platform: Platform = ios ? "ios" : android ? "android" : "desktop";

  const standalone =
    ["standalone", "fullscreen", "minimal-ui"].some((mode) =>
      window.matchMedia(`(display-mode: ${mode})`).matches,
    ) ||
    Boolean((nav as Navigator & { standalone?: boolean }).standalone);

  return {
    platform,
    touch,
    mobile: ios || android || (touch && coarse),
    standalone,
  };
}

/** Runs detection after mount so server and client HTML always match. */
export function usePlatform(): PlatformInfo | null {
  const [info, setInfo] = useState<PlatformInfo | null>(null);

  useEffect(() => {
    setInfo(detectPlatform());
  }, []);

  return info;
}

/*
 * `beforeinstallprompt` can fire before React hydrates, so the event is kept
 * in a module store instead of component state. Both the popup and the button
 * then see the same prompt and can only use it once.
 */
let deferredPrompt: BeforeInstallPromptEvent | null = null;
const promptListeners = new Set<() => void>();

function notifyPromptListeners() {
  for (const listener of promptListeners) listener();
}

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredPrompt = event as BeforeInstallPromptEvent;
    notifyPromptListeners();
  });
  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    notifyPromptListeners();
  });
}

function subscribeToPrompt(listener: () => void) {
  promptListeners.add(listener);
  return () => {
    promptListeners.delete(listener);
  };
}

function getPromptSnapshot() {
  return deferredPrompt;
}

function getPromptServerSnapshot() {
  return null;
}

function useInstallPrompt() {
  return useSyncExternalStore(subscribeToPrompt, getPromptSnapshot, getPromptServerSnapshot);
}

function clearInstallPrompt() {
  deferredPrompt = null;
  notifyPromptListeners();
}

const PRIMARY_BUTTON =
  "inline-flex w-full items-center justify-center gap-2 rounded-xl bg-accent font-bold text-accent-text shadow-lg transition active:scale-[0.99]";

type InstallActionProps = {
  downloadUrl?: string | null;
  /** Desktop fallback target. Omit on pages that already show the QR. */
  desktopHref?: string;
  onNavigate?: () => void;
  compact?: boolean;
};

/**
 * The one primary install control. It uses the native browser prompt when it
 * exists and otherwise explains the exact browser path for this device.
 */
export function InstallAction({
  downloadUrl,
  desktopHref,
  onNavigate,
  compact = false,
}: InstallActionProps) {
  const info = usePlatform();
  const deferred = useInstallPrompt();
  const [message, setMessage] = useState<string | null>(null);
  const [installing, setInstalling] = useState(false);

  const install = async () => {
    if (!deferred) {
      setMessage(
        info?.platform === "ios"
          ? "Tap Share in Safari, then Add to Home Screen."
          : info?.platform === "android"
            ? "Open the browser menu and tap Install app."
            : "Use the install icon in your browser's address bar.",
      );
      return;
    }
    try {
      await deferred.prompt();
      const choice = await deferred.userChoice;
      clearInstallPrompt();
      if (choice.outcome === "accepted") {
        setInstalling(true);
      } else {
        setMessage("Install cancelled. You can retry from the browser menu.");
      }
    } catch {
      clearInstallPrompt();
      setMessage("Could not open the install prompt. Use the browser menu instead.");
    }
  };

  if (info?.standalone) {
    return (
      <p className="w-full max-w-sm rounded-xl border border-line bg-surface2 px-4 py-3 text-center text-sm text-muted">
        Campus Drugs Mart is already installed.
      </p>
    );
  }

  if (installing) {
    return (
      <div className="flex w-full max-w-sm flex-col gap-2">
        <p className="rounded-2xl border border-mint/40 bg-mint/10 p-4 text-center text-sm font-semibold text-mint">
          Installing Campus Drugs Mart…
        </p>
        <p className="text-center text-xs text-muted">
          Check your home screen when it finishes.
        </p>
      </div>
    );
  }

  const buttonClass = cn(PRIMARY_BUTTON, compact ? "h-12 text-sm" : "h-14 text-base");

  let action: ReactNode;
  if (downloadUrl) {
    action = (
      <a href={downloadUrl} rel="noopener noreferrer" className={buttonClass}>
        <DownloadIcon size={18} /> Download the app
      </a>
    );
  } else if (deferred) {
    action = (
      <button type="button" onClick={() => void install()} className={buttonClass}>
        <DownloadIcon size={18} /> Install the app
      </button>
    );
  } else if (info?.platform === "ios") {
    action = (
      <div className="w-full rounded-2xl border border-accent/40 bg-accent/10 p-4 text-left">
        <p className="flex items-center gap-2 text-sm font-bold text-accent">
          <ShareIcon size={18} /> Add to Home Screen
        </p>
        <p className="mt-1.5 text-xs leading-relaxed text-text">
          In Safari: tap <strong>Share</strong> → <strong>Add to Home Screen</strong> →{" "}
          <strong>Add</strong>.
        </p>
      </div>
    );
  } else if (info?.platform === "android") {
    action = (
      <div className="w-full rounded-2xl border border-accent/40 bg-accent/10 p-4 text-left">
        <p className="flex items-center gap-2 text-sm font-bold text-accent">
          <DownloadIcon size={18} /> Install from browser menu
        </p>
        <p className="mt-1.5 text-xs leading-relaxed text-text">
          In Chrome: open the browser menu → <strong>Install app</strong> →{" "}
          <strong>Install</strong>.
        </p>
        <p className="mt-1 text-[11px] text-muted">
          No “Install app”? Choose “Add to Home screen”.
        </p>
      </div>
    );
  } else if (desktopHref) {
    action = (
      <Link href={desktopHref} onClick={onNavigate} className={buttonClass}>
        <DownloadIcon size={18} /> Get the app
      </Link>
    );
  } else {
    action = (
      <button type="button" onClick={() => void install()} className={buttonClass}>
        <DownloadIcon size={18} /> Install the app
      </button>
    );
  }

  return (
    <div className="flex w-full max-w-sm flex-col gap-2">
      {action}
      {message ? (
        <p role="status" className="text-center text-xs text-muted">
          {message}
        </p>
      ) : null}
    </div>
  );
}

/** Platform-specific, step-by-step instructions for the two install pages. */
export function InstallSteps({
  compact = false,
  className,
}: {
  compact?: boolean;
  className?: string;
}) {
  const info = usePlatform();
  if (!info) return null;

  const steps =
    info.platform === "ios"
      ? [
          "Open this page in Safari.",
          "Tap the Share button.",
          "Tap “Add to Home Screen”, then “Add”.",
        ]
      : info.platform === "android"
        ? [
            "Open this page in Chrome.",
            "Tap the browser menu (top right).",
            "Tap “Install app” (or “Add to Home screen”).",
          ]
        : [
            "On your phone, open this page and use Share → Add to Home Screen (iPhone) · Install app (Android/Chrome).",
            "On this computer, use the install icon in the address bar (Chrome or Edge).",
          ];

  if (compact) {
    return (
      <ol className={cn("space-y-1 text-left text-xs text-muted", className)}>
        {steps.map((step, index) => (
          <li key={step} className="flex gap-1.5">
            <span className="shrink-0 font-semibold text-accent">{index + 1}.</span>
            <span className="min-w-0">{step}</span>
          </li>
        ))}
      </ol>
    );
  }

  return (
    <ol className={cn("flex w-full max-w-md flex-col gap-2 text-left text-sm", className)}>
      {steps.map((step, index) => (
        <li key={step} className="flex gap-3 rounded-xl border border-line bg-surface p-3">
          <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-accent/15 text-xs font-bold text-accent">
            {index + 1}
          </span>
          <span className="min-w-0 leading-relaxed">{step}</span>
        </li>
      ))}
    </ol>
  );
}
