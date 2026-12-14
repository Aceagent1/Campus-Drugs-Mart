"use client";

import { useEffect, useRef, useState } from "react";
import { CheckIcon, MoonIcon, SparkIcon, SunIcon } from "@/components/ui/icons";
import { cn } from "@/lib/cn";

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
  const baseMode = w.__CDM_BASE_MODE__ ?? (document.documentElement.dataset.mode === "light" ? "light" : "dark");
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

export function ThemeToggle({ compact = false }: { compact?: boolean }) {
  const [choice, setChoice] = useState<ModeChoice>("site");
  const [baseMode, setBaseMode] = useState<"dark" | "light">("dark");
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const w = window as ThemeWindow;
    const base = w.__CDM_BASE_THEME__ ?? document.documentElement.dataset.baseTheme ?? "midnight";
    setChoice(readChoice(base));
    setBaseMode(w.__CDM_BASE_MODE__ ?? (document.documentElement.dataset.mode === "light" ? "light" : "dark"));
  }, []);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const effective = choice === "site" ? baseMode : choice;
  const Icon = effective === "light" ? SunIcon : MoonIcon;
  const visibleLabel = choice === "site" ? "Theme" : choice;

  const choose = (next: ModeChoice) => {
    setChoice(next);
    setOpen(false);
    applyChoice(next);
  };

  const options: { id: ModeChoice; label: string; hint: string; icon: typeof SunIcon }[] = [
    { id: "site", label: "Site theme", hint: "Use the shop default", icon: SparkIcon },
    { id: "dark", label: "Dark", hint: "Always dark", icon: MoonIcon },
    { id: "light", label: "Light", hint: "Always light", icon: SunIcon },
  ];

  return (
    <div ref={wrapRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-label={`Change appearance: ${visibleLabel}`}
        aria-haspopup="menu"
        aria-expanded={open}
        title={`Appearance: ${choice === "site" ? "site theme" : choice}. Open menu.`}
        className={cn(
          "relative grid place-items-center rounded-lg text-muted transition hover:text-text",
          compact
            ? "h-10 w-10 bg-surface2 hover:brightness-110"
            : "h-9 gap-1.5 border border-line bg-surface px-2.5 text-xs hover:border-accent/50 sm:flex",
        )}
      >
        <Icon size={17} />
        {!compact ? <span className="hidden capitalize sm:inline">{choice === "site" ? "Theme" : choice}</span> : null}
        {choice !== "site" ? (
          <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-accent" aria-hidden="true" />
        ) : null}
      </button>

      {open ? (
        <div
          role="menu"
          aria-label="Appearance"
          className="admin-pop-in absolute right-0 top-full z-50 mt-2 w-56 overflow-hidden rounded-xl bg-surface/85 p-1.5 shadow-[var(--shadow)] backdrop-blur-2xl"
        >
          <p className="px-2.5 pb-1 pt-1.5 text-[9px] font-semibold uppercase tracking-[0.18em] text-muted">
            Appearance
          </p>
          {options.map((option) => {
            const OptionIcon = option.icon;
            const active = choice === option.id;
            return (
              <button
                key={option.id}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                onClick={() => choose(option.id)}
                className={cn(
                  "flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition",
                  active ? "bg-accent/10 text-text" : "text-muted hover:bg-surface2 hover:text-text",
                )}
              >
                <span
                  className={cn(
                    "grid h-7 w-7 shrink-0 place-items-center rounded-lg",
                    active ? "bg-accent/10 text-accent" : "bg-surface2 text-muted",
                  )}
                >
                  <OptionIcon size={14} />
                </span>
                <span className="min-w-0">
                  <span className="block text-xs font-semibold">{option.label}</span>
                  <span className="block truncate text-[10px] text-muted">{option.hint}</span>
                </span>
                {active ? <CheckIcon size={14} className="ml-auto shrink-0 text-accent" /> : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
