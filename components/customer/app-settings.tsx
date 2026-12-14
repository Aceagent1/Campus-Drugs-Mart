"use client";

import { useEffect, useState } from "react";
import { InstallAction, usePlatform } from "@/components/pwa/install-button";
import {
  ArrowRightIcon,
  BellIcon,
  CheckIcon,
  DownloadIcon,
  MoonIcon,
  PhoneIcon,
  SparkIcon,
  SunIcon,
  TrashIcon,
} from "@/components/ui/icons";
import type { AlertPermission } from "@/lib/domain/alerts";
import { whatsappHref } from "@/lib/domain/legal";
import { cn } from "@/lib/cn";

/**
 * Appearance helpers mirror `ThemeToggle` (components/shop/theme-toggle.tsx),
 * which does not export them: same per-theme storage key, override style and
 * theme ids, so both controls always agree on the applied theme.
 */
type ModeChoice = "site" | "dark" | "light";

type ThemeWindow = Window & {
  __CDM_BASE_THEME__?: string;
  __CDM_BASE_MODE__?: "dark" | "light";
  __CDM_THEMES__?: Record<string, string>;
};

const OVERRIDE_STYLE_ID = "cdm-mode-override";

function readChoice(base: string): ModeChoice {
  try {
    const stored = window.localStorage.getItem(`cdm-mode:${base}`);
    return stored === "dark" || stored === "light" ? stored : "site";
  } catch {
    return "site";
  }
}

function applyChoice(choice: ModeChoice) {
  const w = window as ThemeWindow;
  const base = w.__CDM_BASE_THEME__ ?? document.documentElement.dataset.baseTheme ?? "midnight";
  const baseMode =
    w.__CDM_BASE_MODE__ ??
    (document.documentElement.dataset.mode === "light" ? "light" : "dark");
  const existing = document.getElementById(OVERRIDE_STYLE_ID) as HTMLStyleElement | null;

  try {
    if (choice === "site") {
      window.localStorage.removeItem(`cdm-mode:${base}`);
      document.documentElement.dataset.theme = base;
      document.documentElement.dataset.mode = baseMode;
      document.documentElement.style.colorScheme = baseMode;
      existing?.remove();
      return;
    }

    window.localStorage.setItem(`cdm-mode:${base}`, choice);
    const themeId = choice === "dark" ? "midnight" : "porcelain";
    const css = w.__CDM_THEMES__?.[themeId];
    if (css) {
      const style = existing ?? document.createElement("style");
      style.id = OVERRIDE_STYLE_ID;
      style.textContent = css;
      if (!existing) document.head.appendChild(style);
    }
    document.documentElement.dataset.theme = themeId;
    document.documentElement.dataset.mode = choice;
    document.documentElement.style.colorScheme = choice;
  } catch {
    // Storage can be unavailable in private mode; the server theme still works.
  }
}

const THEME_OPTIONS: { id: ModeChoice; label: string; icon: typeof SunIcon }[] = [
  { id: "site", label: "Site", icon: SparkIcon },
  { id: "light", label: "Light", icon: SunIcon },
  { id: "dark", label: "Dark", icon: MoonIcon },
];

/** Read-only permission probe; the prompt itself only happens in PushToggle. */
function browserPermission(): AlertPermission {
  if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
  return window.Notification.permission;
}

function permissionLine(permission: AlertPermission | null): string {
  switch (permission) {
    case "granted":
      return "Browser permission: allowed";
    case "denied":
      return "Browser permission: blocked in browser settings";
    case "default":
      return "Browser permission: not asked yet";
    case "unsupported":
      return "Notifications are not supported in this browser";
    default:
      return "Order alerts on this device";
  }
}

const ROW_CLASS = "flex min-h-11 items-center justify-between gap-3 px-2.5 py-2";
const LABEL_CLASS =
  "block font-display text-[13px] font-semibold tracking-[-0.01em] text-text sm:text-sm";
const HINT_CLASS = "mt-0.5 block text-[10px] leading-relaxed text-muted sm:text-[11px]";

export function AppSettings({
  shopPhone,
  shopWhatsapp,
}: {
  shopPhone?: string;
  shopWhatsapp?: string;
}) {
  const [choice, setChoice] = useState<ModeChoice>("site");
  const [permission, setPermission] = useState<AlertPermission | null>(null);
  const platform = usePlatform();

  useEffect(() => {
    const w = window as ThemeWindow;
    const base =
      w.__CDM_BASE_THEME__ ?? document.documentElement.dataset.baseTheme ?? "midnight";
    setChoice(readChoice(base));
  }, []);

  useEffect(() => {
    const refresh = () => setPermission(browserPermission());
    refresh();
    const onVisibility = () => {
      if (document.visibilityState === "visible") refresh();
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  const choose = (next: ModeChoice) => {
    setChoice(next);
    applyChoice(next);
  };

  const phone = shopPhone?.trim() ?? "";
  const telHref = phone ? `tel:${phone.replace(/[^\d+]/g, "")}` : null;
  const whatsappLink = whatsappHref(shopWhatsapp?.trim() || phone, "Hello Campus Drugs Mart");
  const showShop = Boolean(telHref || whatsappLink);

  return (
    <section
      aria-label="App settings"
      className="rounded-2xl border border-line/60 bg-surface p-2"
    >
      <p className="px-2.5 pb-1 pt-2 text-[9px] font-semibold uppercase tracking-[0.16em] text-muted">
        App settings
      </p>

      <div className="divide-y divide-line/50">
        {/* Appearance — same theme mechanism as ThemeToggle. */}
        <div className={ROW_CLASS}>
          <span className="min-w-0">
            <span className={LABEL_CLASS}>Appearance</span>
            <span className={HINT_CLASS}>Site, light or dark</span>
          </span>
          <span className="flex shrink-0 flex-wrap justify-end gap-1.5" role="group" aria-label="Appearance">
            {THEME_OPTIONS.map((option) => {
              const OptionIcon = option.icon;
              const active = choice === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => choose(option.id)}
                  className={cn(
                    "inline-flex min-h-11 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition active:scale-[0.98]",
                    active
                      ? "border-accent/50 bg-accent/10 text-text"
                      : "border-line bg-surface text-muted hover:border-accent/50 hover:text-text",
                  )}
                >
                  <OptionIcon size={14} />
                  {option.label}
                </button>
              );
            })}
          </span>
        </div>

        {/* Notifications — permission state; the real toggle is the Order alerts
            section above (same PushToggle/topic), linked here to avoid a second
            toggle that would go stale. */}
        <div className={ROW_CLASS}>
          <span className="min-w-0">
            <span className={LABEL_CLASS}>
              <BellIcon size={13} className="mr-1.5 inline-block shrink-0 text-muted" />
              Notifications
            </span>
            <span className={HINT_CLASS}>{permissionLine(permission)}</span>
          </span>
          <a
            href="#order-alerts"
            className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-xs font-semibold text-text transition hover:border-accent/50 active:scale-[0.98]"
          >
            Order alerts
            <ArrowRightIcon size={12} className="text-muted" />
          </a>
        </div>

        {/* App — install the PWA, or say so when already installed. */}
        <div className="px-2.5 py-2">
          <div className="flex min-h-11 items-center justify-between gap-3">
            <span className="min-w-0">
              <span className={LABEL_CLASS}>
                <DownloadIcon size={13} className="mr-1.5 inline-block shrink-0 text-muted" />
                App
              </span>
              <span className={HINT_CLASS}>
                {platform?.standalone
                  ? "You are using the installed app"
                  : "Add Campus Drugs Mart to your home screen"}
              </span>
            </span>
            {platform?.standalone ? (
              <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-semibold text-muted">
                <CheckIcon size={14} className="text-accent" />
                Installed
              </span>
            ) : null}
          </div>
          {platform && !platform.standalone ? (
            <div className="mt-2 [&>*]:max-w-none">
              <InstallAction compact />
            </div>
          ) : null}
        </div>

        {/* Your data — links to the device data note above, which owns the
            two-step clear flow (clearDeviceData). */}
        <a
          href="#device-data"
          className="group flex min-h-11 items-center justify-between gap-3 px-2.5 py-2 transition hover:bg-surface2 active:scale-[0.99]"
        >
          <span className="min-w-0">
            <span className={LABEL_CLASS}>
              <TrashIcon size={13} className="mr-1.5 inline-block shrink-0 text-muted" />
              Clear data on this device
            </span>
            <span className={HINT_CLASS}>Cart, details and preferences in this browser</span>
          </span>
          <ArrowRightIcon
            size={13}
            className="shrink-0 text-muted transition group-hover:translate-x-0.5 group-hover:text-accent"
          />
        </a>

        {/* Shop contact — only when the page passes real numbers. */}
        {showShop ? (
          <>
            {telHref ? (
              <a
                href={telHref}
                className="group flex min-h-11 items-center justify-between gap-3 px-2.5 py-2 transition hover:bg-surface2 active:scale-[0.99]"
              >
                <span className="min-w-0">
                  <span className={LABEL_CLASS}>
                    <PhoneIcon size={13} className="mr-1.5 inline-block shrink-0 text-muted" />
                    Call the shop
                  </span>
                  <span className={HINT_CLASS}>{phone}</span>
                </span>
                <ArrowRightIcon
                  size={13}
                  className="shrink-0 text-muted transition group-hover:translate-x-0.5 group-hover:text-accent"
                />
              </a>
            ) : null}
            {whatsappLink ? (
              <a
                href={whatsappLink}
                target="_blank"
                rel="noopener noreferrer"
                className="group flex min-h-11 items-center justify-between gap-3 px-2.5 py-2 transition hover:bg-surface2 active:scale-[0.99]"
              >
                <span className="min-w-0">
                  <span className={LABEL_CLASS}>
                    <PhoneIcon size={13} className="mr-1.5 inline-block shrink-0 text-muted" />
                    WhatsApp
                  </span>
                  <span className={HINT_CLASS}>{shopWhatsapp?.trim() || phone}</span>
                </span>
                <ArrowRightIcon
                  size={13}
                  className="shrink-0 text-muted transition group-hover:translate-x-0.5 group-hover:text-accent"
                />
              </a>
            ) : null}
          </>
        ) : null}
      </div>
    </section>
  );
}
