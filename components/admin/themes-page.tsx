"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CheckIcon, CloseIcon, PaletteIcon, SparkIcon } from "@/components/ui/icons";
import { ErrorState, Skeleton } from "@/components/ui/states";
import { useApi, apiRequest } from "@/hooks/useApi";
import { cn } from "@/lib/cn";
import { getTheme, THEMES, type ShopTheme } from "@/lib/domain/themes";
import type { Settings } from "@/types";

function MiniProduct({
  theme,
  label,
  tint,
  className,
}: {
  theme: ShopTheme;
  label: string;
  tint: string;
  className?: string;
}) {
  const c = theme.colors;
  return (
    <div
      className={cn("overflow-hidden border", className)}
      style={{
        background: c.surface,
        borderColor: theme.id === "brutalist" ? c.text : c.line,
        borderRadius: theme.id === "brutalist" ? 0 : 4,
      }}
    >
      <div
        className="h-7 w-full"
        style={{ background: `linear-gradient(135deg, ${tint}55, ${c.surface2})` }}
      />
      <div className="p-1.5">
        <p className="truncate text-[6px] font-semibold" style={{ color: c.text }}>
          {label}
        </p>
        <div className="mt-1 flex items-center justify-between">
          <span className="font-mono text-[6px]" style={{ color: c.muted }}>₹49</span>
          <span
            className="grid h-3.5 w-3.5 place-items-center rounded-[2px] text-[7px] font-bold"
            style={{ background: c.accent, color: c.accentText }}
          >
            +
          </span>
        </div>
      </div>
    </div>
  );
}

function ThemeSwatches({ theme }: { theme: ShopTheme }) {
  const c = theme.colors;
  return (
    <span className="flex items-center gap-1" aria-hidden="true">
      <span className="h-2.5 w-2.5 rounded-full ring-1 ring-line/40" style={{ backgroundColor: c.accent }} />
      <span className="h-2.5 w-2.5 rounded-full ring-1 ring-line/40" style={{ backgroundColor: c.mint }} />
      <span className="h-2.5 w-2.5 rounded-full ring-1 ring-line/40" style={{ backgroundColor: c.surface2 }} />
    </span>
  );
}

function PreviewHeader({ theme }: { theme: ShopTheme }) {
  const c = theme.colors;
  return (
    <div
      className="flex items-center justify-between border-b px-3 py-2"
      style={{ borderColor: c.line, background: c.surface }}
    >
      <span
        className={cn(
          "font-bold uppercase tracking-[0.2em]",
          theme.id === "arcade" ? "font-mono text-[7px]" : "text-[7px]",
        )}
        style={{ color: c.text }}
      >
        Campus Drugs Mart
      </span>
      <span className="flex items-center gap-1">
        <span className="h-1 w-1 rounded-full" style={{ background: c.mint }} />
        <span className="h-1 w-1 rounded-full" style={{ background: c.accent }} />
        <span className="h-1 w-1 rounded-full" style={{ background: c.coral }} />
      </span>
    </div>
  );
}

function ThemePreview({ theme, large = false }: { theme: ShopTheme; large?: boolean }) {
  const c = theme.colors;
  const radius = theme.id === "brutalist" ? 0 : large ? 16 : 12;
  const imageSrc = `/theme-previews/${theme.id}-${large ? "desktop" : "mobile"}.png`;
  const aspectClass = large ? "aspect-[4/3] sm:aspect-[16/9]" : "aspect-[4/3]";

  // Real captured storefront screenshots take priority; the hand-built CSS
  // mock below stays as a graceful fallback when a preview is missing.
  if (imageSrc) {
    return (
      <div className={cn("relative w-full overflow-hidden", aspectClass)}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={imageSrc}
          alt={`${theme.label} storefront preview`}
          className="absolute inset-0 h-full w-full object-cover"
        />
      </div>
    );
  }

  const shell = (
    <div
      aria-hidden="true"
      className="relative h-full w-full overflow-hidden"
      style={{
        background: c.bg,
        borderColor: c.line,
        color: c.text,
        borderRadius: radius,
        borderWidth: theme.id === "brutalist" ? 2 : 1,
        borderStyle: "solid",
        boxShadow: theme.id === "brutalist" ? `4px 4px 0 ${c.text}` : "none",
      }}
    >
      <PreviewHeader theme={theme} />

      {theme.id === "midnight" ? (
        <div className={cn("grid grid-cols-[1.05fr_0.95fr] gap-3", large ? "p-5" : "p-3.5")}>
          <div>
            <p className="text-[6px] font-bold uppercase tracking-[0.25em]" style={{ color: c.accent }}>
              Est. 2024 · Night dispensary
            </p>
            <p
              className={cn("mt-2 font-serif leading-[0.92]", large ? "text-[32px]" : "text-[21px]")}
              style={{ color: c.text }}
            >
              The night
              <br />
              pharmacy.
            </p>
            <div className="mt-2 h-px w-10" style={{ background: c.accent }} />
            <p className={cn("mt-2 leading-snug", large ? "text-[10px]" : "text-[7px]")} style={{ color: c.muted }}>
              Daily essentials, quietly delivered to your hostel.
            </p>
            <span
              className={cn("mt-2 inline-block border px-2 py-1 font-bold uppercase tracking-[0.16em]", large ? "text-[8px]" : "text-[6px]")}
              style={{ borderColor: c.accent, color: c.accent }}
            >
              Enter the shop
            </span>
          </div>
          <div className="relative">
            <span
              className="absolute -right-2 -top-2 z-10 grid h-10 w-10 place-items-center rounded-full border text-center text-[5px] font-bold uppercase leading-tight tracking-[0.12em]"
              style={{ borderColor: c.accent, color: c.accent, background: c.bg }}
            >
              Bronze
              <br />
              seal
            </span>
            <div className="grid grid-cols-2 gap-1.5">
              <MiniProduct theme={theme} label="Night cream" tint={c.amber} />
              <MiniProduct theme={theme} label="Herbal tea" tint={c.mint} />
              <MiniProduct theme={theme} label="Lip balm" tint={c.rose} />
              <MiniProduct theme={theme} label="Vitamins" tint={c.violet} />
            </div>
          </div>
        </div>
      ) : null}

      {theme.id === "porcelain" ? (
        <div
          className={cn("relative", large ? "p-5" : "p-3.5")}
          style={{
            backgroundImage: `linear-gradient(to right, ${c.line}55 1px, transparent 1px), linear-gradient(to bottom, ${c.line}55 1px, transparent 1px)`,
            backgroundSize: large ? "34px 34px" : "24px 24px",
          }}
        >
          <div className="flex items-center justify-between">
            <p className="text-[6px] font-bold uppercase tracking-[0.24em]" style={{ color: c.muted }}>
              Issue 08 / Campus edit
            </p>
            <p className="text-[6px] font-bold uppercase tracking-[0.2em]" style={{ color: c.accent }}>
              20:00—06:00
            </p>
          </div>
          <p
            className={cn("mt-2 font-black leading-[0.84] tracking-[-0.07em]", large ? "text-[42px]" : "text-[27px]")}
            style={{ color: c.text }}
          >
            Daily
            <br />
            essentials<span style={{ color: c.accent }}>.</span>
          </p>
          <div className="mt-2 flex items-end gap-2">
            <div className="grid flex-1 grid-cols-3 gap-1.5">
              <MiniProduct theme={theme} label="Snacks" tint={c.amber} />
              <MiniProduct theme={theme} label="Skin" tint={c.sky} />
              <MiniProduct theme={theme} label="Care" tint={c.rose} />
            </div>
            <span
              className="grid h-10 w-10 shrink-0 place-items-center text-[7px] font-bold uppercase tracking-widest"
              style={{ background: c.accent, color: c.accentText }}
            >
              12
              <br />
              cols
            </span>
          </div>
        </div>
      ) : null}

      {theme.id === "neon" ? (
        <div
          className={cn("relative overflow-hidden", large ? "p-5" : "p-3.5")}
          style={{
            backgroundImage: `linear-gradient(to right, ${c.accent}18 1px, transparent 1px), linear-gradient(to bottom, ${c.accent}18 1px, transparent 1px)`,
            backgroundSize: "22px 22px",
          }}
        >
          <div className="flex items-center gap-1.5">
            <span className="h-1.5 w-1.5 rounded-full" style={{ background: c.mint }} />
            <p className="font-mono text-[6px] uppercase tracking-[0.2em]" style={{ color: c.mint }}>
              Sys.online // 20:00
            </p>
            <span className="ml-auto border px-1.5 py-0.5 font-mono text-[5px] uppercase" style={{ borderColor: `${c.coral}66`, color: c.coral }}>
              Rain 24°
            </span>
          </div>
          <p
            className={cn("mt-2 font-black uppercase leading-[0.82] tracking-[-0.04em]", large ? "text-[36px]" : "text-[24px]")}
            style={{ color: c.accent, textShadow: `0 0 18px ${c.accent}66` }}
          >
            Night
            <br />
            shift
          </p>
          <div className="mt-2 grid grid-cols-3 gap-1.5">
            {["Hydrate", "Focus", "Reset"].map((label, index) => (
              <div
                key={label}
                className="border p-1.5"
                style={{
                  background: `${c.surface}DD`,
                  borderColor: index === 1 ? c.coral : `${c.accent}55`,
                  clipPath: "polygon(0 0, calc(100% - 6px) 0, 100% 6px, 100% 100%, 0 100%)",
                }}
              >
                <span className="block h-4 w-full" style={{ background: `linear-gradient(90deg, ${index === 1 ? c.coral : c.accent}44, transparent)` }} />
                <p className="mt-1 font-mono text-[5px] uppercase tracking-wide" style={{ color: c.muted }}>{label}</p>
              </div>
            ))}
          </div>
          <div
            className="pointer-events-none absolute inset-0 opacity-[0.08]"
            style={{ backgroundImage: `repeating-linear-gradient(0deg, ${c.text} 0 1px, transparent 1px 3px)` }}
          />
        </div>
      ) : null}

      {theme.id === "vapor" ? (
        <div className={cn("relative", large ? "p-5" : "p-3.5")}>
          <div
            className="relative overflow-hidden border"
            style={{ borderColor: `${c.text}33`, background: `linear-gradient(180deg, ${c.sky}33, ${c.violet}22 45%, ${c.bg} 46%)`, borderRadius: 4 }}
          >
            <div className="flex items-center gap-1 border-b px-2 py-1" style={{ borderColor: `${c.text}22`, background: `${c.text}0D` }}>
              <span className="h-1.5 w-1.5 rounded-full" style={{ background: c.coral }} />
              <span className="h-1.5 w-1.5 rounded-full" style={{ background: c.amber }} />
              <span className="h-1.5 w-1.5 rounded-full" style={{ background: c.mint }} />
              <span className="ml-2 font-mono text-[5px] uppercase tracking-widest" style={{ color: c.muted }}>mall_directory.exe</span>
            </div>
            <div className="relative grid grid-cols-[1fr_auto] items-center gap-2 p-3">
              <div>
                <p className="text-[6px] font-bold uppercase tracking-[0.24em]" style={{ color: c.accent }}>Campus mall · after hours</p>
                <p className={cn("mt-1 font-black leading-[0.9]", large ? "text-[27px]" : "text-[18px]")} style={{ color: c.text }}>
                  Meet me
                  <br />
                  at the mall.
                </p>
                <span className="mt-2 inline-block px-2 py-1 text-[6px] font-bold uppercase tracking-widest" style={{ background: c.accent, color: c.accentText }}>
                  Enter mall
                </span>
              </div>
              <div className="relative h-16 w-16 shrink-0">
                <span
                  className="absolute inset-0 rounded-full"
                  style={{ background: `radial-gradient(circle at 35% 28%, #fff, ${c.sky} 22%, ${c.violet} 52%, ${c.coral} 78%, ${c.bg} 100%)`, boxShadow: `0 0 24px ${c.accent}55` }}
                />
                <span className="absolute inset-3 rounded-full border" style={{ borderColor: `${c.text}55` }} />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-1.5 px-3 pb-3">
              <MiniProduct theme={theme} label="CD: snacks" tint={c.accent} />
              <MiniProduct theme={theme} label="CD: care" tint={c.sky} />
              <MiniProduct theme={theme} label="CD: daily" tint={c.violet} />
            </div>
          </div>
        </div>
      ) : null}

      {theme.id === "aurora" ? (
        <div className={cn("relative overflow-hidden", large ? "p-5" : "p-3.5")}>
          <div className="pointer-events-none absolute -left-8 -top-10 h-32 w-32 rounded-full opacity-30 blur-2xl" style={{ background: c.mint }} />
          <div className="pointer-events-none absolute -right-8 top-4 h-28 w-28 rounded-full opacity-25 blur-2xl" style={{ background: c.violet }} />
          <div className="relative">
            <p className="text-[6px] font-bold uppercase tracking-[0.24em]" style={{ color: c.mint }}>A slower kind of night</p>
            <p className={cn("mt-2 max-w-[14rem] font-semibold leading-[0.95] tracking-tight", large ? "text-[28px]" : "text-[19px]")} style={{ color: c.text }}>
              Everything you need to feel human again.
            </p>
            <div className="mt-3 grid grid-cols-3 gap-1.5">
              {["Sleep", "Glow", "Reset"].map((label, index) => (
                <div
                  key={label}
                  className="border p-2 backdrop-blur-md"
                  style={{ borderColor: `${c.text}22`, background: `${c.surface}99`, borderRadius: 8, boxShadow: `inset 0 1px 0 ${c.text}12` }}
                >
                  <span className="block h-4 w-4 rounded-full" style={{ background: index === 0 ? c.mint : index === 1 ? c.rose : c.sky }} />
                  <p className="mt-1 text-[6px] font-semibold" style={{ color: c.text }}>{label}</p>
                </div>
              ))}
            </div>
            <div className="mt-2 flex items-center gap-1 rounded-full border px-2 py-1 text-[5px] uppercase tracking-widest" style={{ borderColor: `${c.mint}44`, color: c.mint, background: `${c.mint}0F` }}>
              <span className="h-1 w-1 rounded-full" style={{ background: c.mint }} /> Delivered after dark
            </div>
          </div>
        </div>
      ) : null}

      {theme.id === "brutalist" ? (
        <div className={cn("relative", large ? "p-5" : "p-3.5")}>
          <div className="flex items-center justify-between border-b-2 pb-1" style={{ borderColor: c.text }}>
            <p className="text-[6px] font-bold uppercase tracking-[0.24em]" style={{ color: c.text }}>No frills / just essentials</p>
            <p className="text-[6px] font-bold uppercase tracking-[0.2em]" style={{ color: c.accent }}>Open 20:00</p>
          </div>
          <p className={cn("mt-2 font-black uppercase leading-[0.78] tracking-[-0.06em]", large ? "text-[38px]" : "text-[25px]")} style={{ color: c.text }}>
            Campus
            <br />
            drugs
            <br />
            mart<span style={{ color: c.accent }}>.</span>
          </p>
          <div className="mt-2 grid grid-cols-3 gap-1.5">
            {["Snacks", "Meds", "Care"].map((label) => (
              <div key={label} className="border-2 p-1.5" style={{ borderColor: c.text, background: c.surface, boxShadow: `3px 3px 0 ${c.text}` }}>
                <span className="block h-3 w-full" style={{ background: c.accent }} />
                <p className="mt-1 text-[6px] font-black uppercase" style={{ color: c.text }}>{label}</p>
              </div>
            ))}
          </div>
          <div className="mt-2 overflow-hidden border-y-2 py-1" style={{ borderColor: c.text, background: c.accent }}>
            <p className="whitespace-nowrap text-[6px] font-black uppercase tracking-[0.2em]" style={{ color: c.accentText }}>
              Flat ₹20 delivery · every hostel · cash on delivery
            </p>
          </div>
        </div>
      ) : null}

      {theme.id === "chrome" ? (
        <div className={cn("relative overflow-hidden", large ? "p-5" : "p-3.5")}>
          <div className="pointer-events-none absolute left-1/2 top-1/2 h-40 w-40 -translate-x-1/2 -translate-y-1/2 rounded-full border opacity-40" style={{ borderColor: `${c.accent}55` }} />
          <div className="pointer-events-none absolute left-1/2 top-1/2 h-28 w-28 -translate-x-1/2 -translate-y-1/2 rounded-full border opacity-30" style={{ borderColor: `${c.sky}66` }} />
          <div className="relative flex items-start justify-between">
            <div>
              <p className="font-mono text-[6px] uppercase tracking-[0.24em]" style={{ color: c.sky }}>Object 01 / Orbit</p>
              <p className={cn("mt-2 max-w-[12rem] font-semibold leading-[0.9] tracking-tight", large ? "text-[28px]" : "text-[19px]")} style={{ color: c.text }}>
                Everyday essentials, engineered for the night.
              </p>
            </div>
            <div
              className="relative h-16 w-16 shrink-0 rounded-full"
              style={{ background: `radial-gradient(circle at 32% 26%, #fff, ${c.sky} 20%, ${c.violet} 48%, ${c.accentText} 78%, ${c.bg} 100%)`, boxShadow: `0 0 30px ${c.sky}55, inset -8px -10px 20px #00000066` }}
            >
              <span className="absolute inset-2 rounded-full border" style={{ borderColor: "#ffffff55" }} />
            </div>
          </div>
          <div className="relative mt-3 grid grid-cols-3 gap-1.5">
            {["Hydration", "Focus", "Recovery"].map((label) => (
              <div key={label} className="border p-1.5" style={{ borderColor: `${c.accent}44`, background: `${c.surface}CC`, borderRadius: 4 }}>
                <span className="block h-3 w-full" style={{ background: `linear-gradient(90deg, ${c.sky}55, ${c.violet}33)` }} />
                <p className="mt-1 font-mono text-[5px] uppercase tracking-wide" style={{ color: c.muted }}>{label}</p>
              </div>
            ))}
          </div>
          <p className="relative mt-2 font-mono text-[5px] uppercase tracking-[0.2em]" style={{ color: c.muted }}>
            Delivered to B1—G3 / 20:00—06:00
          </p>
        </div>
      ) : null}

      {theme.id === "arcade" ? (
        <div className={cn("relative overflow-hidden", large ? "p-5" : "p-3.5")}>
          <div className="flex items-center justify-between">
            <p className="font-mono text-[6px] uppercase tracking-[0.18em]" style={{ color: c.accent }}>Player 1 · ready</p>
            <p className="font-mono text-[6px] uppercase tracking-[0.18em]" style={{ color: c.muted }}>Hi 048200</p>
          </div>
          <p className={cn("mt-2 font-mono font-black uppercase leading-[0.9]", large ? "text-[25px]" : "text-[17px]")} style={{ color: c.text }}>
            Night
            <br />
            market
          </p>
          <div className="mt-2 flex items-center gap-1.5">
            <span className="border-2 px-2 py-1 font-mono text-[6px] font-bold uppercase" style={{ borderColor: c.accent, color: c.accent, boxShadow: `2px 2px 0 ${c.accent}` }}>
              Insert coin
            </span>
            <span className="font-mono text-[6px] uppercase" style={{ color: c.muted }}>1 credit</span>
          </div>
          <div className="mt-2 grid grid-cols-3 gap-1.5">
            {["Snack", "Heal", "Care"].map((label, index) => (
              <div key={label} className="border-2 p-1.5" style={{ borderColor: index === 1 ? c.coral : c.line, background: c.surface, borderRadius: 0 }}>
                <span className="block h-3 w-full" style={{ background: index === 0 ? c.accent : index === 1 ? c.coral : c.mint }} />
                <p className="mt-1 font-mono text-[5px] uppercase" style={{ color: c.text }}>{label}</p>
              </div>
            ))}
          </div>
          <div className="pointer-events-none absolute inset-0 opacity-[0.12]" style={{ backgroundImage: `repeating-linear-gradient(0deg, ${c.text} 0 1px, transparent 1px 3px)` }} />
        </div>
      ) : null}
    </div>
  );

  return <div className={cn("relative w-full", large ? "aspect-[4/3] sm:aspect-[16/9]" : "aspect-[4/3]")}>{shell}</div>;
}

export function ThemesPage() {
  const { data, loading, error, reload } = useApi<{ settings: Settings }>("/api/admin/settings");
  const [selected, setSelected] = useState<ShopTheme | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const router = useRouter();

  useEffect(() => {
    if (!selected) return;
    const previous = document.body.style.overflow;
    const previousFocus = document.activeElement as HTMLElement | null;
    document.body.style.overflow = "hidden";
    const timer = window.setTimeout(() => panelRef.current?.focus(), 30);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (!busy) setSelected(null);
        return;
      }
      if (event.key !== "Tab" || !panelRef.current) return;
      const focusable = Array.from(
        panelRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((item) => item.offsetParent !== null);
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === panelRef.current)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(timer);
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", onKey);
      previousFocus?.focus?.();
    };
  }, [selected, busy]);

  if (loading && !data) return <Skeleton className="h-80 w-full" />;
  if (error) return <ErrorState body={error} onRetry={() => void reload()} />;
  if (!data) return null;

  const active = getTheme(data.settings.themeId);

  const apply = async () => {
    if (!selected) return;
    setBusy(true);
    setMessage(null);
    const result = await apiRequest("/api/admin/settings", "PATCH", { themeId: selected.id });
    setBusy(false);
    if (!result.ok) {
      setMessage({ tone: "error", text: result.message });
      return;
    }
    setMessage({
      tone: "ok",
      text: `${selected.label} is live for everyone. Every phone, laptop and installed app picks up the new experience on its next page load.`,
    });
    setSelected(null);
    void reload();
    router.refresh();
  };

  return (
    <div className="flex flex-col gap-3 sm:gap-5">
      {message ? (
        <div
          className={cn(
            "flex items-start gap-2 rounded-xl border px-3.5 py-3 text-sm",
            message.tone === "ok"
              ? "border-mint/35 bg-mint/10 text-mint"
              : "border-coral/35 bg-coral/10 text-coral",
          )}
          role="status"
        >
          {message.tone === "ok" ? <CheckIcon size={16} className="mt-0.5 shrink-0" /> : <CloseIcon size={16} className="mt-0.5 shrink-0" />}
          <span>{message.text}</span>
          <button type="button" onClick={() => setMessage(null)} className="ml-auto shrink-0 opacity-70 hover:opacity-100" aria-label="Dismiss">
            <CloseIcon size={14} />
          </button>
        </div>
      ) : null}

      <section className="relative overflow-hidden rounded-2xl border border-line bg-surface p-3.5 sm:p-6">
        <div className="relative flex flex-wrap items-end justify-between gap-2.5 sm:gap-4">
          <div>
            <p className="flex items-center gap-1.5 text-[9px] font-semibold uppercase tracking-[0.22em] text-muted sm:text-[10px]">
              <PaletteIcon size={12} /> Theme studio
            </p>
            <h2 className="mt-1.5 max-w-xl font-display text-xl font-bold tracking-tight sm:mt-2 sm:text-3xl">
              Eight storefronts. <span className="text-accent">One shop.</span>
            </h2>
            <p className="mt-1 max-w-lg text-[11px] leading-relaxed text-muted sm:mt-1.5 sm:text-sm">
              Each theme changes colours and headline type. Pick one and the
              whole website changes for every visitor.
            </p>
          </div>
          <div className="flex items-center gap-2 rounded-xl border border-line bg-surface2 px-2.5 py-1.5 sm:px-3 sm:py-2">
            <ThemeSwatches theme={active} />
            <div>
              <p className="text-[9px] uppercase tracking-[0.18em] text-muted sm:text-[10px]">Live now</p>
              <p className="text-[13px] font-semibold sm:text-sm">{active.label}</p>
            </div>
            <Badge tone="mint" className="ml-1">Live</Badge>
          </div>
        </div>
      </section>

      <div className="grid gap-3 sm:gap-4 md:grid-cols-2">
        {THEMES.map((theme) => {
          const isActive = theme.id === active.id;
          return (
            <article
              key={theme.id}
              className={cn(
                "group flex flex-col overflow-hidden rounded-2xl border bg-surface p-2.5 transition duration-300",
                isActive
                  ? "border-accent shadow-[0_0_0_1px_var(--accent),0_18px_50px_-24px_var(--accent)]"
                  : "border-line hover:-translate-y-1 hover:border-accent/40 hover:shadow-[var(--shadow)]",
              )}
            >
              <div className="relative">
                <ThemePreview theme={theme} large />
                {isActive ? (
                  <span className="absolute right-2 top-2 flex items-center gap-1 rounded-full bg-accent px-2 py-0.5 text-[9px] font-bold uppercase tracking-wide text-accent-text shadow-lg">
                    <CheckIcon size={9} /> Live
                  </span>
                ) : null}
              </div>
              <div className="flex flex-1 flex-col px-1 pb-1 pt-3">
                <div className="flex items-center gap-1.5">
                  <ThemeSwatches theme={theme} />
                  <h3 className="font-display text-sm font-semibold">{theme.label}</h3>
                  <span className="ml-auto rounded-full border border-line bg-surface2 px-1.5 py-px text-[9px] font-medium uppercase tracking-wide text-muted">
                    {theme.mode}
                  </span>
                </div>
                <p className="mt-1 text-[11px] leading-snug text-muted">{theme.blurb}</p>
                <Button
                  size="sm"
                  variant={isActive ? "outline" : "accent"}
                  className="mt-3 w-full"
                  onClick={() => setSelected(theme)}
                >
                  {isActive ? "Preview live experience" : "Use this experience"}
                </Button>
              </div>
            </article>
          );
        })}
      </div>

      <div className="rounded-xl border border-line bg-surface2/60 px-3 py-2.5 text-[11px] leading-relaxed text-muted sm:px-4 sm:py-3 sm:text-xs">
        <strong className="text-text">How it works:</strong> the active experience is stored with the shop
        settings, so the server renders it on every request. Installed PWAs update as soon as they
        reconnect and load a page. Visitors can still choose a personal dark/light preference from
        the shop header.
      </div>

      {selected ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center p-0 sm:items-center sm:p-6" role="dialog" aria-modal="true" aria-labelledby="apply-theme-title">
          <button
            type="button"
            aria-label="Cancel theme change"
            onClick={() => { if (!busy) setSelected(null); }}
            className="absolute inset-0 bg-black/75 backdrop-blur-md admin-fade-in"
          />
          <div
            ref={panelRef}
            tabIndex={-1}
            className="admin-pop-in relative w-full max-w-2xl overflow-hidden rounded-t-2xl border border-line bg-surface shadow-2xl outline-none sm:rounded-2xl"
          >
            <div className="flex items-start gap-2.5 border-b border-line p-3 sm:gap-3 sm:p-4">
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-violet/30 bg-violet/10 text-violet sm:h-10 sm:w-10 sm:rounded-xl">
                <SparkIcon size={18} className="h-4 w-4 sm:h-[18px] sm:w-[18px]" />
              </span>
              <div>
                <p className="text-[8px] font-bold uppercase tracking-[0.2em] text-muted sm:text-[9px]">Aesthetic confirmation</p>
                <h2 id="apply-theme-title" className="font-display text-base font-bold sm:text-lg">
                  Apply {selected.label}?
                </h2>
                <p className="mt-0.5 text-[11px] text-muted sm:text-xs">
                  This instantly changes the storefront experience for every visitor, on every device.
                </p>
              </div>
              <button
                type="button"
                onClick={() => { if (!busy) setSelected(null); }}
                aria-label="Close"
                className="ml-auto grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-line bg-surface2 text-muted hover:text-text"
              >
                <CloseIcon size={15} />
              </button>
            </div>
            <div className="max-h-[55vh] overflow-y-auto p-3 sm:p-4">
              <ThemePreview theme={selected} large />
              <div className="mt-3 grid grid-cols-2 gap-2 text-[11px]">
                <div className="rounded-lg border border-line bg-surface2 p-2.5">
                  <p className="text-muted">Mode</p>
                  <p className="mt-0.5 font-semibold capitalize">{selected.mode}</p>
                </div>
                <div className="rounded-lg border border-line bg-surface2 p-2.5">
                  <p className="text-muted">Mood</p>
                  <p className="mt-0.5 font-semibold">{selected.blurb}</p>
                </div>
              </div>
              <div className="mt-2 flex items-start gap-2 rounded-lg border border-line bg-surface2 px-3 py-2 text-[11px] text-muted">
                <SparkIcon size={13} className="mt-0.5 shrink-0" />
                <span>This is a global change. The shop owner&apos;s choice is the default for everyone; per-device appearance toggles still work.</span>
              </div>
            </div>
            <div className="flex items-center justify-between gap-2 border-t border-line bg-surface2/50 px-3 py-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom))] sm:px-4 sm:py-3">
              <p className="hidden text-[11px] text-muted sm:block">Changes all devices on next load.</p>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" disabled={busy} onClick={() => setSelected(null)}>
                  Cancel
                </Button>
                <Button size="sm" disabled={busy || selected.id === active.id} onClick={() => void apply()}>
                  {busy ? "Applying…" : selected.id === active.id ? "Already live" : "Apply for everyone"}
                </Button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
