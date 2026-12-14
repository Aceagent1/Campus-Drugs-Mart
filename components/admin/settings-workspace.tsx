"use client";

import { useEffect, useState } from "react";
import { HeroShowcasePicker } from "./hero-showcase-picker";
import { useApi, apiRequest } from "@/hooks/useApi";
import { invalidateCatalog } from "@/hooks/useCatalog";
import { Button } from "@/components/ui/button";
import { ErrorState, Skeleton } from "@/components/ui/states";
import {
  AlertIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  CameraIcon,
  CheckIcon,
  ClockIcon,
  GridIcon,
  HomeIcon,
  LockIcon,
  MegaphoneIcon,
  PaletteIcon,
  PhoneIcon,
  ReceiptIcon,
  ShieldIcon,
  SlidersIcon,
  SparkIcon,
  TagIcon,
  TruckIcon,
} from "@/components/ui/icons";
import { cn } from "@/lib/cn";
import { getTheme, normalizeThemeId } from "@/lib/domain/themes";
import { DEFAULT_STOREFRONT_COPY, resolveStorefrontCopy } from "@/lib/domain/storefront-copy";
import { legalCompletenessIssues } from "@/lib/legal-completeness";
import { settingsPatchSchema } from "@/lib/validation/admin";
import type { Settings, StorefrontCopy } from "@/types";

// ---------------------------------------------------------------- primitives ---

const inputClass =
  "h-10 w-full min-w-0 rounded-lg border border-line bg-surface2 px-3 text-sm text-text outline-none transition placeholder:text-muted/60 focus:border-accent focus:bg-surface sm:h-11 sm:rounded-xl";

const textareaClass =
  "min-h-16 w-full min-w-0 resize-y rounded-lg border border-line bg-surface2 px-3 py-2 text-sm text-text outline-none transition placeholder:text-muted/60 focus:border-accent focus:bg-surface sm:min-h-20 sm:rounded-xl sm:py-2.5";

const HOUR_OPTIONS = Array.from({ length: 24 }, (_, hour) => hour);

function formatHour(hour: number): string {
  const normalised = ((Math.round(hour) % 24) + 24) % 24;
  const suffix = normalised >= 12 ? "PM" : "AM";
  const display = normalised % 12 === 0 ? 12 : normalised % 12;
  return `${display}:00 ${suffix}`;
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/** Stored ISO string -> value for <input type="datetime-local"> (local time). */
function toDatetimeLocalValue(iso: string | undefined): string {
  if (!iso?.trim()) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}T${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

/** <input type="datetime-local"> value -> stored ISO string; "" clears the bound. */
function fromDatetimeLocalValue(value: string): string {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

const SHOP_DETAIL_FIELDS: { key: "shopName" | "address" | "phone" | "whatsapp" | "pharmacistPhone"; label: string }[] = [
  { key: "shopName", label: "Shop name" },
  { key: "address", label: "Address" },
  { key: "phone", label: "Phone" },
  { key: "whatsapp", label: "WhatsApp" },
  { key: "pharmacistPhone", label: "Pharmacist phone" },
];

function missingShopDetailLabels(settings: Settings): string[] {
  return SHOP_DETAIL_FIELDS.filter((field) => !(settings[field.key] ?? "").trim()).map(
    (field) => field.label,
  );
}

function ShopDetailsCompletenessBanner({ value }: { value: Settings }) {
  const missing = missingShopDetailLabels(value);
  if (missing.length === 0) return null;
  return (
    <p
      role="status"
      className="flex items-start gap-1.5 rounded-xl border border-amber/40 bg-amber/10 px-2.5 py-2 text-[10px] leading-relaxed text-text sm:rounded-2xl sm:px-3 sm:py-2.5 sm:text-[11px]"
    >
      <AlertIcon size={13} className="mt-0.5 shrink-0 text-amber" />
      <span>
        <span className="font-semibold">
          {`${missing.length} shop details missing — customers can't reach you`}
        </span>
        {": "}
        {missing.join(", ")}
      </span>
    </p>
  );
}

const LEGAL_SETTING_FIELDS: {
  key:
    | "legalName"
    | "pharmacistName"
    | "pharmacistRegistrationNumber"
    | "pharmacistContact"
    | "drugLicenceNumber"
    | "drugLicenceNumber2"
    | "fssaiNumber"
    | "gstin"
    | "shopsEstablishmentNumber"
    | "grievanceOfficer"
    | "grievancePhone"
    | "grievanceEmail"
    | "retentionPeriodLabel";
  label: string;
  hint: string;
  max: number;
  inputMode?: "tel" | "email";
}[] = [
  { key: "legalName", label: "Legal name", hint: "Proprietor or business name shown on the policy pages.", max: 120 },
  { key: "pharmacistName", label: "Pharmacist name", hint: "Registered pharmacist responsible for medicines.", max: 80 },
  { key: "pharmacistRegistrationNumber", label: "Pharmacist registration number", hint: "Shown as “To be updated” until filled in.", max: 40 },
  { key: "pharmacistContact", label: "Pharmacist contact", hint: "Direct number; falls back to the pharmacist phone above.", max: 30, inputMode: "tel" },
  { key: "drugLicenceNumber", label: "Drug licence number", hint: "Shown as “To be updated” until filled in.", max: 40 },
  { key: "drugLicenceNumber2", label: "Drug licence number (2)", hint: "Only if the shop holds a second licence.", max: 40 },
  { key: "fssaiNumber", label: "FSSAI number", hint: "Only if food items are sold.", max: 30 },
  { key: "gstin", label: "GSTIN", hint: "Shown as “To be updated” until filled in.", max: 20 },
  { key: "shopsEstablishmentNumber", label: "Shops & Establishment number", hint: "Shop registration number, if issued.", max: 40 },
  { key: "grievanceOfficer", label: "Grievance officer", hint: "Named person for privacy and service grievances.", max: 80 },
  { key: "grievancePhone", label: "Grievance phone", hint: "Monitored number for grievances.", max: 30, inputMode: "tel" },
  { key: "grievanceEmail", label: "Grievance email", hint: "Monitored email for grievances.", max: 120, inputMode: "email" },
  { key: "retentionPeriodLabel", label: "Retention period", hint: "e.g. “up to 8 years” — must match the real clean-up period.", max: 80 },
];

function LegalCompletenessBanner({ value }: { value: Settings }) {
  const missing = legalCompletenessIssues(value, {});
  if (missing.length === 0) return null;
  return (
    <p
      role="status"
      className="flex items-start gap-1.5 rounded-xl border border-amber/40 bg-amber/10 px-2.5 py-2 text-[10px] leading-relaxed text-text sm:rounded-2xl sm:px-3 sm:py-2.5 sm:text-[11px]"
    >
      <AlertIcon size={13} className="mt-0.5 shrink-0 text-amber" />
      <span>
        <span className="font-semibold">Launch checklist — still blank:</span>{" "}
        {missing.map((issue) => issue.label).join(", ")}
      </span>
    </p>
  );
}

type ChipTone = "mint" | "coral" | "neutral" | "accent";
type Chip = { label: string; tone: ChipTone };

function chip(label: string, tone: ChipTone = "neutral"): Chip {
  return { label, tone };
}

function StatusChip({ label, tone = "neutral" }: { label: string; tone?: ChipTone }) {
  return (
    <span
      className={cn(
        "inline-flex max-w-full items-center gap-1 rounded-full border px-1.5 py-0.5 text-[8.5px] font-semibold leading-none sm:gap-1.5 sm:px-2 sm:py-1 sm:text-[9.5px]",
        tone === "mint" && "border-mint/30 bg-mint/10 text-mint",
        tone === "coral" && "border-coral/30 bg-coral/10 text-coral",
        tone === "accent" && "border-accent/30 bg-accent/10 text-accent",
        tone === "neutral" && "border-line bg-surface2/70 text-muted",
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "h-1 w-1 shrink-0 rounded-full",
          tone === "mint" && "bg-mint",
          tone === "coral" && "bg-coral",
          tone === "accent" && "bg-accent",
          tone === "neutral" && "bg-muted/60",
        )}
      />
      <span className="truncate">{label}</span>
    </span>
  );
}

function CharCount({ value, max }: { value: string; max: number }) {
  const over = value.length > max;
  const near = value.length >= max * 0.9;
  return (
    <span
      className={cn(
        "font-mono text-[10px] tabular-nums",
        over ? "text-coral" : near ? "text-amber" : "text-muted",
      )}
    >
      {value.length}/{max}
    </span>
  );
}

function Field({
  label,
  hint,
  counter,
  action,
  className,
  children,
}: {
  label: string;
  hint?: string;
  counter?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <span className="text-[11px] font-medium text-text sm:text-xs">{label}</span>
        {action}
        {counter ? <span className="ml-auto">{counter}</span> : null}
      </div>
      <label className="min-w-0">{children}</label>
      {hint ? <p className="text-[10px] leading-snug text-muted sm:text-[10.5px]">{hint}</p> : null}
    </div>
  );
}

function PageSection({
  icon: Icon,
  eyebrow,
  title,
  hint,
  action,
  children,
}: {
  icon: typeof HomeIcon;
  eyebrow: string;
  title: string;
  hint?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="relative overflow-hidden rounded-2xl border border-line bg-surface sm:rounded-3xl">
      <span
        aria-hidden="true"
        className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-accent/60 to-transparent"
      />
      <div className="flex items-start gap-2.5 border-b border-line/70 px-3 py-3 sm:gap-3 sm:px-5 sm:py-4">
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-accent/25 bg-accent/10 text-accent sm:h-9 sm:w-9 sm:rounded-xl">
          <Icon size={15} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[8px] font-bold uppercase tracking-[0.2em] text-muted sm:text-[9px]">{eyebrow}</p>
          <h3 className="mt-0.5 font-display text-sm font-semibold tracking-tight text-text sm:text-[15px]">
            {title}
          </h3>
          {hint ? <p className="mt-0.5 text-[10px] leading-relaxed text-muted sm:text-[11px]">{hint}</p> : null}
        </div>
        {action ? <div className="shrink-0">{action}</div> : null}
      </div>
      <div className="p-3 sm:p-5">{children}</div>
    </section>
  );
}

function SettingsToggle({
  checked,
  onChange,
  title,
  description,
  badge,
  icon: Icon,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  title: string;
  description: string;
  badge?: React.ReactNode;
  icon: typeof HomeIcon;
}) {
  return (
    <label
      className={cn(
        "group flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 transition focus-within:border-accent/60 focus-within:ring-2 focus-within:ring-accent/20 active:scale-[0.995] sm:gap-3 sm:rounded-2xl sm:p-4",
        checked
          ? "border-accent/40 bg-accent/5"
          : "border-line bg-surface2/30 hover:border-accent/30 hover:bg-surface2/60",
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg border transition-colors sm:h-9 sm:w-9 sm:rounded-xl",
          checked ? "border-accent/30 bg-accent/10 text-accent" : "border-line bg-surface text-muted",
        )}
      >
        <Icon size={16} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-1.5 text-[13px] font-semibold text-text sm:text-sm">
          {title}
          {badge}
        </span>
        <span className="mt-0.5 block text-[10px] leading-relaxed text-muted sm:mt-1 sm:text-[11px]">{description}</span>
      </span>
      <span
        aria-hidden="true"
        className={cn(
          "relative mt-1 inline-flex h-6 w-10 shrink-0 items-center rounded-full border transition-colors sm:h-7 sm:w-12",
          checked ? "border-accent bg-accent" : "border-line bg-surface2",
        )}
      >
        <span
          className={cn(
            "absolute left-0.5 h-4 w-4 rounded-full bg-bg shadow-sm transition-transform duration-200 sm:h-5 sm:w-5",
            checked ? "translate-x-4 sm:translate-x-5" : "translate-x-0",
          )}
        />
      </span>
      <input
        type="checkbox"
        className="sr-only"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
    </label>
  );
}

function Callout({
  tone = "warn",
  children,
}: {
  tone?: "warn" | "info" | "good";
  children: React.ReactNode;
}) {
  return (
    <p
      className={cn(
        "flex items-start gap-1.5 rounded-lg border px-2.5 py-1.5 text-[10px] leading-relaxed sm:gap-2 sm:rounded-xl sm:px-3 sm:py-2 sm:text-[11px]",
        tone === "warn" && "border-coral/30 bg-coral/10 text-coral",
        tone === "info" && "border-line bg-surface2 text-muted",
        tone === "good" && "border-mint/30 bg-mint/10 text-mint",
      )}
    >
      {tone === "good" ? (
        <CheckIcon size={13} className="mt-0.5 shrink-0" />
      ) : (
        <AlertIcon size={13} className="mt-0.5 shrink-0" />
      )}
      <span>{children}</span>
    </p>
  );
}

// --------------------------------------------------------------- page model ---

type DetailPageId =
  | "identity"
  | "contact"
  | "copy"
  | "hero"
  | "delivery"
  | "ordering"
  | "payments"
  | "appearance";

type PageId = "overview" | DetailPageId;

type PageMeta = {
  title: string;
  eyebrow: string;
  description: string;
  icon: typeof HomeIcon;
};

const PAGES: Record<DetailPageId, PageMeta> = {
  identity: {
    title: "Shop identity",
    eyebrow: "Brand",
    description: "Name, tagline and the address printed on receipts and support replies.",
    icon: HomeIcon,
  },
  contact: {
    title: "Contact & support",
    eyebrow: "Reachability",
    description: "The phone lines, WhatsApp number and hours customers rely on.",
    icon: PhoneIcon,
  },
  copy: {
    title: "Storefront copy",
    eyebrow: "Voice",
    description: "Every headline, label and footer line on the customer storefront.",
    icon: TagIcon,
  },
  hero: {
    title: "Hero showcase",
    eyebrow: "Merchandising",
    description: "Curate the 16–20 products rotating through the home hero.",
    icon: CameraIcon,
  },
  delivery: {
    title: "Delivery & ETA",
    eyebrow: "Fulfilment",
    description: "Order window, flat fee, ETA promises and delivery handoff rules.",
    icon: TruckIcon,
  },
  ordering: {
    title: "Ordering & availability",
    eyebrow: "Operations",
    description: "Pause checkout, run maintenance mode or post a storefront banner.",
    icon: SlidersIcon,
  },
  payments: {
    title: "Payments",
    eyebrow: "Checkout",
    description: "Cash on delivery and the short note customers see at checkout.",
    icon: ReceiptIcon,
  },
  appearance: {
    title: "Appearance",
    eyebrow: "Look",
    description: "The active theme plus a live preview of your storefront voice.",
    icon: PaletteIcon,
  },
};

const PAGE_ORDER: DetailPageId[] = [
  "identity",
  "contact",
  "copy",
  "hero",
  "delivery",
  "ordering",
  "payments",
  "appearance",
];

type Feedback = { tone: "success" | "error"; text: string };

const TOTAL_COPY_FIELDS = Object.keys(DEFAULT_STOREFRONT_COPY).length;

function customCopyCount(settings: Settings): number {
  const raw = settings.storefrontCopy ?? {};
  return (Object.keys(DEFAULT_STOREFRONT_COPY) as (keyof StorefrontCopy)[]).filter(
    (key) => (raw[key] ?? DEFAULT_STOREFRONT_COPY[key]) !== DEFAULT_STOREFRONT_COPY[key],
  ).length;
}

/**
 * The exact shape `settingsPatchSchema` accepts. Keeping this required (instead
 * of `Partial<Settings>`) means TypeScript fails if a newly added Settings field
 * is not wired into the save path.
 */
type SettingsPatch = Omit<Settings, "deliveryFeePercent"> & {
  storefrontCopy: StorefrontCopy;
  themeId: string;
  heroProductIds: string[];
};

/**
 * Build a complete PATCH body from the current draft. Display-only and legacy
 * fields (`deliveryFeePercent`) are deliberately excluded.
 * The nested storefront copy is always all 19 keys, even when the stored value
 * is a partial override object.
 */
function buildSettingsPatch(settings: Settings): SettingsPatch {
  return {
    shopName: settings.shopName,
    tagline: settings.tagline,
    address: settings.address,
    hoursLabel: settings.hoursLabel,
    storefrontCopy: resolveStorefrontCopy(settings),
    themeId: normalizeThemeId(settings.themeId),
    heroProductIds: [...(settings.heroProductIds ?? [])],
    deliveryStartHour: settings.deliveryStartHour,
    deliveryEndHour: settings.deliveryEndHour,
    phone: settings.phone,
    whatsapp: settings.whatsapp,
    pharmacistPhone: settings.pharmacistPhone,
    legalName: settings.legalName ?? "",
    pharmacistName: settings.pharmacistName ?? "",
    pharmacistRegistrationNumber: settings.pharmacistRegistrationNumber ?? "",
    pharmacistContact: settings.pharmacistContact ?? "",
    drugLicenceNumber: settings.drugLicenceNumber ?? "",
    drugLicenceNumber2: settings.drugLicenceNumber2 ?? "",
    fssaiNumber: settings.fssaiNumber ?? "",
    gstin: settings.gstin ?? "",
    shopsEstablishmentNumber: settings.shopsEstablishmentNumber ?? "",
    grievanceOfficer: settings.grievanceOfficer ?? "",
    grievancePhone: settings.grievancePhone ?? "",
    grievanceEmail: settings.grievanceEmail ?? "",
    retentionPeriodLabel: settings.retentionPeriodLabel ?? "",
    retentionPeriod: settings.retentionPeriod ?? "",
    supportNote: settings.supportNote,
    deliveryFee: settings.deliveryFee,
    codEnabled: settings.codEnabled,
    requireDeliveryOtp: settings.requireDeliveryOtp,
    requireDeliveryAcceptance: settings.requireDeliveryAcceptance,
    // D-038: absent means ON (blocked), so persist the effective value.
    blockTaxUnverifiedSales: settings.blockTaxUnverifiedSales !== false,
    paymentNote: settings.paymentNote,
    orderingOpen: settings.orderingOpen,
    maintenanceMode: settings.maintenanceMode,
    announcement: settings.announcement,
    announcementStartAt: settings.announcementStartAt ?? "",
    announcementEndAt: settings.announcementEndAt ?? "",
    minEtaMinutes: settings.minEtaMinutes,
    etaOptions: [...settings.etaOptions],
    prescriptionSlaMinutes: settings.prescriptionSlaMinutes,
  };
}

function cardStats(
  id: DetailPageId,
  value: Settings,
): { count: string; unit: string; footer: string; chips: Chip[] } {
  switch (id) {
    case "identity":
      return {
        count: pad2(3),
        unit: "fields",
        footer: `Shop settings · ${pad2(3)} fields`,
        chips: [
          chip(value.shopName || "No shop name", value.shopName ? "accent" : "coral"),
          chip(value.address ? "Address set" : "Add address", value.address ? "neutral" : "coral"),
        ],
      };
    case "contact":
      return {
        count: pad2(5),
        unit: "fields",
        footer: `Shop settings · ${pad2(5)} fields`,
        chips: [
          chip(value.phone ? "Shop phone" : "No phone", value.phone ? "mint" : "coral"),
          chip(value.whatsapp ? "WhatsApp" : "No WhatsApp", value.whatsapp ? "neutral" : "coral"),
          chip(value.hoursLabel || "No hours", value.hoursLabel ? "neutral" : "coral"),
        ],
      };
    case "copy": {
      const custom = customCopyCount(value);
      return {
        count: pad2(TOTAL_COPY_FIELDS),
        unit: "texts",
        footer: `Storefront wording · ${pad2(TOTAL_COPY_FIELDS)} texts`,
        chips: [
          chip(`${custom} changed by you`, custom > 0 ? "accent" : "neutral"),
          chip(`${TOTAL_COPY_FIELDS - custom} usual wording`, "neutral"),
        ],
      };
    }
    case "hero": {
      const picked = (value.heroProductIds ?? []).length;
      const ready = picked >= 16 && picked <= 20;
      return {
        count: pad2(picked),
        unit: "picked photos",
        footer: `Home showcase · ${pad2(picked)} picked photos`,
        chips: [
          chip(ready ? "Home showcase ready" : "Needs 16–20", ready ? "mint" : "coral"),
          chip("Shows 4 at a time", "neutral"),
        ],
      };
    }
    case "delivery":
      return {
        count: pad2(7),
        unit: "settings",
        footer: `Delivery · ${pad2(7)} settings`,
        chips: [
          chip(
            `${formatHour(value.deliveryStartHour)} – ${formatHour(value.deliveryEndHour)}`,
            "neutral",
          ),
          chip(`₹${Math.round(value.deliveryFee / 100)} flat`, "accent"),
          chip(`${value.etaOptions.length} delivery times`, "neutral"),
        ],
      };
    case "ordering":
      return {
        count: pad2(3),
        unit: "settings",
        footer: `Ordering · ${pad2(3)} settings`,
        chips: [
          value.maintenanceMode
            ? chip("Maintenance", "coral")
            : value.orderingOpen
              ? chip("Ordering live", "mint")
              : chip("Checkout paused", "coral"),
          chip(value.announcement ? "Notice showing" : "No notice", "neutral"),
        ],
      };
    case "payments":
      return {
        count: pad2(1),
        unit: "payment method",
        footer: `Payments · ${pad2(1)} payment method`,
        chips: [
          chip(value.codEnabled ? "Cash on delivery on" : "Cash on delivery off", value.codEnabled ? "accent" : "neutral"),
          ...(value.codEnabled ? [] : [chip("No payment method on", "coral")]),
        ],
      };
    case "appearance": {
      const theme = getTheme(value.themeId);
      return {
        count: pad2(1),
        unit: "look",
        footer: `Appearance · ${pad2(1)} look`,
        chips: [
          chip(theme.label, "accent"),
          chip(theme.mode === "dark" ? "Dark" : "Light", "neutral"),
        ],
      };
    }
  }
}

// ------------------------------------------------------------------- hub page ---

function HubCard({
  id,
  value,
  onOpen,
}: {
  id: DetailPageId;
  value: Settings;
  onOpen: () => void;
}) {
  const meta = PAGES[id];
  const Icon = meta.icon;
  const stats = cardStats(id, value);
  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={`Open ${meta.title} settings`}
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onOpen();
        }
      }}
      className="group relative flex min-h-0 cursor-pointer flex-col overflow-hidden rounded-2xl border border-line bg-surface p-2.5 text-left transition duration-200 hover:-translate-y-0.5 hover:border-accent/40 hover:bg-surface2/20 hover:shadow-[0_18px_40px_-30px_var(--accent)] focus-visible:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/20 sm:min-h-[11.5rem] sm:rounded-3xl sm:p-5"
    >
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-accent/50 to-transparent opacity-70 transition group-hover:opacity-100"
      />
      <div className="flex items-start gap-1.5 sm:gap-3">
        <span className="grid h-8 w-8 place-items-center rounded-lg border border-accent/25 bg-accent/10 text-accent transition group-hover:bg-accent/15 sm:h-11 sm:w-11 sm:rounded-2xl">
          <Icon size={18} className="h-4 w-4 sm:h-[18px] sm:w-[18px]" />
        </span>
      </div>
      <div className="mt-2.5 flex items-center justify-between gap-2 sm:mt-4">
        <h3 className="font-display text-[12px] font-semibold leading-tight tracking-tight text-text sm:text-[15px]">
          {meta.title}
        </h3>
        <ArrowRightIcon
          size={13}
          className="hidden shrink-0 text-muted opacity-0 transition group-hover:translate-x-0.5 group-hover:opacity-100 sm:block"
        />
      </div>
      <p className="mt-0.5 line-clamp-1 text-[9px] leading-snug text-muted sm:mt-1 sm:line-clamp-2 sm:text-[11px] sm:leading-relaxed">{meta.description}</p>
      <div className="mt-auto pt-2 sm:pt-4">
        <p className="text-[9px] leading-snug text-muted sm:text-[10px]">{stats.footer}</p>
        <div className="mt-1 flex flex-wrap items-center gap-1 sm:mt-1.5 sm:gap-1.5">
          {stats.chips.slice(0, 3).map((item, index) => (
            <StatusChip key={`${id}-${item.label}-${index}`} label={item.label} tone={item.tone} />
          ))}
        </div>
      </div>
    </div>
  );
}

function HubPage({
  value,
  dirty,
  feedback,
  savedAt,
  onOpen,
}: {
  value: Settings;
  dirty: boolean;
  feedback: Feedback | null;
  savedAt: number | null;
  onOpen: (page: DetailPageId) => void;
}) {
  return (
    <div className="flex flex-col gap-2.5 sm:gap-4">
      <section className="relative overflow-hidden rounded-2xl border border-line bg-surface p-3 sm:rounded-3xl sm:p-6">
        <span
          aria-hidden="true"
          className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-accent/70 to-transparent"
        />
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between lg:gap-5">
          <div className="min-w-0 max-w-2xl">
            <p className="text-[8px] font-bold uppercase tracking-[0.22em] text-muted sm:text-[9px]">
              Settings workspace
            </p>
            <h2 className="mt-1 font-display text-base font-semibold tracking-tight text-text sm:mt-1.5 sm:text-2xl">
              Eight rooms, one control room.
            </h2>
            <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-muted sm:mt-1.5 sm:line-clamp-none sm:text-sm">
              Every setting group has its own page. Open one, make changes and save from its footer.
              Your draft follows you back to this hub.
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-1 sm:mt-3 sm:gap-1.5">
              {dirty ? (
                <StatusChip label="Unsaved changes" tone="coral" />
              ) : savedAt !== null ? (
                <StatusChip label="Saved just now" tone="mint" />
              ) : (
                <StatusChip label="All changes saved" tone="mint" />
              )}
              <StatusChip label="Changes go live on next page load" tone="neutral" />
            </div>
          </div>
          <div className="flex flex-wrap gap-1 sm:gap-1.5 lg:max-w-xs lg:justify-end">
            <StatusChip
              label={
                value.maintenanceMode
                  ? "Maintenance"
                  : value.orderingOpen
                    ? "Ordering live"
                    : "Checkout paused"
              }
              tone={value.maintenanceMode || !value.orderingOpen ? "coral" : "mint"}
            />
            <StatusChip
              label={value.codEnabled ? "COD on" : "COD off"}
              tone={value.codEnabled ? "accent" : "neutral"}
            />
            <StatusChip
              label={value.requireDeliveryOtp ? "Delivery code" : "No delivery code"}
              tone={value.requireDeliveryOtp ? "mint" : "neutral"}
            />
          </div>
        </div>
      </section>

      {feedback ? (
        <p
          role="status"
          aria-live="polite"
          className={cn(
            "flex items-start gap-2 rounded-xl border px-2.5 py-2 text-[10px] font-medium leading-relaxed sm:rounded-2xl sm:px-3 sm:py-2.5 sm:text-[11px]",
            feedback.tone === "success"
              ? "border-mint/30 bg-mint/10 text-mint"
              : "border-coral/30 bg-coral/10 text-coral",
          )}
        >
          {feedback.tone === "success" ? (
            <CheckIcon size={14} className="mt-0.5 shrink-0" />
          ) : (
            <AlertIcon size={14} className="mt-0.5 shrink-0" />
          )}
          {feedback.text}
        </p>
      ) : null}

      <div className="grid grid-cols-2 gap-2 sm:gap-3 xl:grid-cols-3">
        {PAGE_ORDER.map((id) => (
          <HubCard
            key={id}
            id={id}
            value={value}
            onOpen={() => onOpen(id)}
          />
        ))}
      </div>

      <p className="px-1 text-center text-[9px] text-muted sm:text-[10px]">
        Saved to the shared shop database · Reaches customers on their next page load
      </p>
    </div>
  );
}

// -------------------------------------------------------------- detail chrome ---

function DetailHeader({
  id,
  value,
  dirty,
  onBack,
}: {
  id: DetailPageId;
  value: Settings;
  dirty: boolean;
  onBack: () => void;
}) {
  const meta = PAGES[id];
  const Icon = meta.icon;
  const stats = cardStats(id, value);
  return (
    <section className="relative overflow-hidden rounded-2xl border border-line bg-surface sm:rounded-3xl">
      <span
        aria-hidden="true"
        className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-accent/70 to-transparent"
      />
      <div className="flex flex-wrap items-center gap-1 border-b border-line/70 bg-surface2/30 px-2.5 py-2 sm:gap-2 sm:px-5 sm:py-2.5">
        <button
          type="button"
          onClick={onBack}
          className="group inline-flex items-center gap-1 rounded-lg px-1 py-0.5 text-[10px] font-semibold text-muted transition hover:bg-surface hover:text-text sm:gap-1.5 sm:px-1.5 sm:py-1 sm:text-[11px]"
        >
          <ArrowLeftIcon size={12} className="transition group-hover:-translate-x-0.5" />
          Settings
        </button>
        <span className="text-[10px] text-muted/40 sm:text-[11px]">/</span>
        <span className="text-[10px] font-semibold text-text sm:text-[11px]">{meta.title}</span>
        {dirty ? (
          <span className="ml-auto inline-flex items-center gap-1 rounded-full border border-coral/30 bg-coral/10 px-1.5 py-0.5 text-[8px] font-bold uppercase tracking-wide text-coral sm:gap-1.5 sm:px-2 sm:text-[9px]">
            <span className="h-1 w-1 rounded-full bg-coral" />
            Unsaved changes
          </span>
        ) : null}
      </div>
      <div className="flex flex-col gap-2.5 p-3 sm:flex-row sm:items-start sm:gap-3 sm:p-5">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-accent/25 bg-accent/10 text-accent sm:h-12 sm:w-12 sm:rounded-2xl">
          <Icon size={20} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[8px] font-bold uppercase tracking-[0.2em] text-muted sm:text-[9px]">
            {meta.eyebrow}
          </p>
          <h2 className="mt-0.5 font-display text-base font-semibold tracking-tight text-text sm:text-xl">
            {meta.title}
          </h2>
          <p className="mt-0.5 max-w-2xl text-[10.5px] leading-relaxed text-muted sm:mt-1 sm:text-[11.5px]">
            {meta.description}
          </p>
          <div className="mt-2 flex flex-wrap gap-1 sm:mt-2.5 sm:gap-1.5">
            {stats.chips.map((item, index) => (
              <StatusChip key={`${id}-${item.label}-${index}`} label={item.label} tone={item.tone} />
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

function SaveBar({
  dirty,
  saving,
  feedback,
  savedAt,
  note,
  onDiscard,
  onSave,
}: {
  dirty: boolean;
  saving: boolean;
  feedback: Feedback | null;
  savedAt: number | null;
  note?: string;
  onDiscard: () => void;
  onSave: () => void;
}) {
  return (
    <div
      role="region"
      aria-label="Settings save bar"
      className={cn(
        "sticky bottom-0 z-30 mt-1 rounded-2xl border bg-surface/95 p-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom))] shadow-[var(--shadow)] backdrop-blur-xl sm:rounded-3xl sm:p-4 sm:pb-[calc(1rem+env(safe-area-inset-bottom))]",
        feedback?.tone === "error"
          ? "border-coral/40"
          : dirty
            ? "border-amber/50"
            : "border-line",
      )}
    >
      {feedback ? (
        <p
          role="status"
          aria-live="polite"
          className={cn(
            "mb-2 flex items-start gap-1.5 rounded-lg border px-2.5 py-1.5 text-[10px] font-medium leading-relaxed sm:mb-3 sm:gap-2 sm:rounded-2xl sm:px-3 sm:py-2.5 sm:text-[11px]",
            feedback.tone === "success"
              ? "border-mint/30 bg-mint/10 text-mint"
              : "border-coral/30 bg-coral/10 text-coral",
          )}
        >
          {feedback.tone === "success" ? (
            <CheckIcon size={14} className="mt-0.5 shrink-0" />
          ) : (
            <AlertIcon size={14} className="mt-0.5 shrink-0" />
          )}
          {feedback.text}
        </p>
      ) : null}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
        <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-2.5">
          <span
            className={cn(
              "grid h-7 w-7 shrink-0 place-items-center rounded-lg border sm:h-8 sm:w-8 sm:rounded-xl",
              dirty
                ? "border-amber/30 bg-amber/10 text-amber"
                : "border-mint/30 bg-mint/10 text-mint",
            )}
          >
            {dirty ? <AlertIcon size={13} /> : <CheckIcon size={13} />}
          </span>
          <div className="min-w-0">
            <p className="text-[11px] font-semibold text-text sm:text-xs">
              {dirty
                ? "Unsaved changes"
                : savedAt !== null
                  ? "Saved just now"
                  : "Settings are up to date"}
            </p>
            <p className="truncate text-[9px] text-muted sm:text-[10px]">
              {dirty
                ? "Save to publish them to the live storefront."
                : savedAt !== null
                  ? "These values are live on the storefront's next page load."
                  : note ?? "Every change is saved to the shared shop database."}
            </p>
          </div>
        </div>
        <div className="flex w-full items-center gap-2 sm:w-auto">
          <Button
            size="sm"
            variant="outline"
            disabled={!dirty || saving}
            onClick={onDiscard}
            className="h-9 flex-1 px-3 text-[12px] sm:flex-none sm:px-3 sm:text-sm"
          >
            Discard
          </Button>
          <Button
            size="md"
            disabled={!dirty || saving}
            onClick={onSave}
            className="h-9 flex-1 px-3 text-[12px] sm:h-11 sm:flex-none sm:px-5 sm:text-sm"
          >
            {saving ? "Saving…" : "Save settings"}
          </Button>
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------ identity page ---

function IdentityPage({
  value,
  set,
}: {
  value: Settings;
  set: (patch: Partial<Settings>) => void;
}) {
  return (
    <>
      <PageSection
        icon={HomeIcon}
        eyebrow="Storefront identity"
        title="How the shop introduces itself"
        hint="Used across the storefront, receipts, order updates and support screens."
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Shop name" hint="Keep it short; it appears in the header and receipts.">
            <input
              className={inputClass}
              value={value.shopName}
              maxLength={80}
              onChange={(event) => set({ shopName: event.target.value })}
            />
          </Field>
          <Field label="Tagline" hint="One line under the shop name.">
            <input
              className={inputClass}
              value={value.tagline}
              maxLength={120}
              onChange={(event) => set({ tagline: event.target.value })}
            />
          </Field>
          <Field
            label="Address"
            className="sm:col-span-2"
            hint="Printed on receipts and used in support replies."
          >
            <input
              className={inputClass}
              value={value.address}
              maxLength={200}
              onChange={(event) => set({ address: event.target.value })}
            />
          </Field>
        </div>
      </PageSection>

      <PageSection
        icon={ShieldIcon}
        eyebrow="Legal details"
        title="Licences, grievance and retention"
        hint="Shown on the policy pages exactly as filled in here. Blank numbers show as “To be updated” — never invented. A value set here wins over the server env fallback."
      >
        <LegalCompletenessBanner value={value} />
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {LEGAL_SETTING_FIELDS.map((field) => (
            <Field key={field.key} label={field.label} hint={field.hint}>
              <input
                className={inputClass}
                value={value[field.key] ?? ""}
                maxLength={field.max}
                inputMode={field.inputMode}
                onChange={(event) =>
                  set({ [field.key]: event.target.value } as Partial<Settings>)
                }
              />
            </Field>
          ))}
        </div>
      </PageSection>

      <PageSection
        icon={ReceiptIcon}
        eyebrow="Preview"
        title="Receipt header"
        hint="A quick read of what customers see on an order slip."
      >
        <div className="rounded-xl border border-line bg-surface2/30 p-3 sm:rounded-2xl sm:p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-dashed border-line pb-3">
            <div className="min-w-0">
              <p className="truncate font-display text-base font-semibold">
                {value.shopName || "Shop name"}
              </p>
              <p className="truncate text-[11px] text-muted">
                {value.tagline || "Your tagline appears here."}
              </p>
            </div>
            <StatusChip label={value.hoursLabel || "Hours not set"} tone="neutral" />
          </div>
          <p className="mt-3 text-[11px] text-muted">
            {value.address || "Address appears on receipts."}
          </p>
        </div>
      </PageSection>
    </>
  );
}

// ------------------------------------------------------------- contact page ---

function ContactPage({
  value,
  set,
}: {
  value: Settings;
  set: (patch: Partial<Settings>) => void;
}) {
  return (
    <>
      <PageSection
        icon={PhoneIcon}
        eyebrow="Direct lines"
        title="Who customers can reach"
        hint="These numbers appear on the storefront, order updates and support screens."
      >
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Shop phone" hint="Main storefront number.">
            <input
              className={inputClass}
              value={value.phone}
              inputMode="tel"
              maxLength={20}
              onChange={(event) => set({ phone: event.target.value })}
            />
          </Field>
          <Field label="WhatsApp number" hint="Used for delivery coordination.">
            <input
              className={inputClass}
              value={value.whatsapp}
              inputMode="tel"
              maxLength={20}
              onChange={(event) => set({ whatsapp: event.target.value })}
            />
          </Field>
          <Field label="Pharmacist phone" hint="For prescription questions.">
            <input
              className={inputClass}
              value={value.pharmacistPhone}
              inputMode="tel"
              maxLength={20}
              onChange={(event) => set({ pharmacistPhone: event.target.value })}
            />
          </Field>
        </div>
      </PageSection>

      <PageSection
        icon={ClockIcon}
        eyebrow="Support"
        title="Hours and reassurance"
        hint="Display copy only. The real order window lives on Delivery & ETA."
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Hours label" hint="Shown beside the shop name, e.g. 8 PM – 6 AM.">
            <input
              className={inputClass}
              value={value.hoursLabel}
              maxLength={60}
              onChange={(event) => set({ hoursLabel: event.target.value })}
            />
          </Field>
          <Field
            label="Support note"
            className="sm:col-span-2"
            hint="A short reassurance line for customers."
          >
            <input
              className={inputClass}
              value={value.supportNote}
              maxLength={200}
              onChange={(event) => set({ supportNote: event.target.value })}
            />
          </Field>
        </div>
        <div className="mt-3 flex items-start gap-2.5 rounded-2xl border border-line bg-surface2/30 p-3">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-surface text-accent">
            <PhoneIcon size={14} />
          </span>
          <div className="min-w-0">
            <p className="text-[11px] font-semibold text-text">
              {value.supportNote || "Your support note appears here."}
            </p>
            <p className="mt-0.5 text-[10px] text-muted">
              {value.hoursLabel || "Hours"} · {value.pharmacistPhone || "Pharmacist phone"}
            </p>
          </div>
        </div>
      </PageSection>
    </>
  );
}

// ---------------------------------------------------------------- copy page ---

type CopyField = {
  key: keyof StorefrontCopy;
  label: string;
  hint?: string;
  max: number;
  multiline?: boolean;
};

const COPY_GROUPS: {
  id: string;
  eyebrow: string;
  title: string;
  hint: string;
  icon: typeof HomeIcon;
  fields: CopyField[];
}[] = [
  {
    id: "hero",
    eyebrow: "Home hero",
    title: "The first words on the storefront",
    hint: "Two headline lines, a subtitle and the two hero buttons.",
    icon: SparkIcon,
    fields: [
      { key: "heroTitle", label: "Hero title", max: 80 },
      { key: "heroAccent", label: "Hero accent line", hint: "Rendered in the accent colour.", max: 80 },
      { key: "heroSubtitle", label: "Hero subtitle", max: 220, multiline: true },
      { key: "heroPrimaryCta", label: "Primary button", max: 32 },
      { key: "heroSecondaryCta", label: "Secondary button", max: 32 },
    ],
  },
  {
    id: "trust",
    eyebrow: "Trust strip",
    title: "Three compact promises",
    hint: "Short title and hint pairs under the hero.",
    icon: ShieldIcon,
    fields: [
      { key: "trustPaymentTitle", label: "Payment title", max: 40 },
      { key: "trustPaymentHint", label: "Payment hint", max: 40 },
      { key: "trustDeliveryTitle", label: "Delivery title", max: 40 },
      { key: "trustDeliveryHint", label: "Delivery hint", max: 40 },
      { key: "trustWindowTitle", label: "Window title", max: 40 },
      { key: "trustWindowHint", label: "Window hint", max: 40 },
    ],
  },
  {
    id: "sections",
    eyebrow: "Section titles",
    title: "Shelves and browse rails",
    hint: "The labels customers scan while shopping.",
    icon: GridIcon,
    fields: [
      { key: "categoriesTitle", label: "Categories title", max: 60 },
      { key: "categoriesSubtitle", label: "Categories subtitle", max: 120 },
      { key: "recentlyViewedTitle", label: "Recently viewed", max: 60 },
      { key: "dealsTitle", label: "Deals", max: 60 },
      { key: "bestsellersTitle", label: "Bestsellers", max: 60 },
    ],
  },
  {
    id: "support",
    eyebrow: "Support & footer",
    title: "The human moments and fine print",
    hint: "Support block copy and the footer note.",
    icon: PhoneIcon,
    fields: [
      { key: "supportTitle", label: "Support title", max: 80 },
      { key: "supportSubtitle", label: "Support subtitle", max: 220, multiline: true },
      { key: "footerNote", label: "Footer note", max: 220, multiline: true },
    ],
  },
];

function CopyPage({
  value,
  set,
}: {
  value: Settings;
  set: (patch: Partial<Settings>) => void;
}) {
  const resolved = resolveStorefrontCopy(value);
  const custom = customCopyCount(value);
  const setCopy = (key: keyof StorefrontCopy, text: string) =>
    set({ storefrontCopy: { ...(value.storefrontCopy ?? {}), [key]: text } });
  const resetCopy = (key: keyof StorefrontCopy) =>
    set({
      storefrontCopy: { ...(value.storefrontCopy ?? {}), [key]: DEFAULT_STOREFRONT_COPY[key] },
    });
  const resetAll = () => set({ storefrontCopy: { ...DEFAULT_STOREFRONT_COPY } });

  return (
    <>
      <div className="flex flex-col gap-2 rounded-xl border border-line bg-surface px-2.5 py-2 sm:flex-row sm:items-center sm:justify-between sm:rounded-2xl sm:px-3 sm:py-2.5">
        <p className="text-[11px] leading-relaxed text-muted">
          <span className="font-semibold text-text">{custom}</span> of {TOTAL_COPY_FIELDS} texts
          changed by you · the rest use the usual wording.
        </p>
        <Button
          size="sm"
          variant="outline"
          disabled={custom === 0}
          onClick={resetAll}
          className="w-full sm:w-auto"
        >
          Reset all texts
        </Button>
      </div>

      {COPY_GROUPS.map((group) => {
        const Icon = group.icon;
        return (
          <PageSection
            key={group.id}
            icon={Icon}
            eyebrow={group.eyebrow}
            title={group.title}
            hint={group.hint}
          >
            <div className="grid gap-3 sm:grid-cols-2">
              {group.fields.map((field) => {
                const text = resolved[field.key];
                const overridden = text !== DEFAULT_STOREFRONT_COPY[field.key];
                return (
                  <Field
                    key={field.key}
                    label={field.label}
                    hint={field.hint}
                    className={field.multiline ? "sm:col-span-2" : undefined}
                    counter={<CharCount value={text} max={field.max} />}
                    action={
                      overridden ? (
                        <button
                          type="button"
                          onClick={() => resetCopy(field.key)}
                          className="text-[10px] font-semibold text-accent hover:underline"
                        >
                          Reset
                        </button>
                      ) : null
                    }
                  >
                    {field.multiline ? (
                      <textarea
                        className={textareaClass}
                        rows={3}
                        maxLength={field.max}
                        value={text}
                        onChange={(event) => setCopy(field.key, event.target.value)}
                      />
                    ) : (
                      <input
                        className={inputClass}
                        maxLength={field.max}
                        value={text}
                        onChange={(event) => setCopy(field.key, event.target.value)}
                      />
                    )}
                  </Field>
                );
              })}
            </div>
          </PageSection>
        );
      })}
    </>
  );
}

// ---------------------------------------------------------------- hero page ---

function HeroPage({
  value,
  set,
}: {
  value: Settings;
  set: (patch: Partial<Settings>) => void;
}) {
  return (
    <PageSection
      icon={CameraIcon}
      eyebrow="Home hero"
      title="Curate the rotation"
      hint="Four tiles show at a time, and only the products selected here can appear in the hero."
    >
      <HeroShowcasePicker
        value={value.heroProductIds ?? []}
        onChange={(heroProductIds) => set({ heroProductIds })}
      />
    </PageSection>
  );
}

// ------------------------------------------------------------ delivery page ---

function DeliveryPage({
  value,
  set,
  customEta,
  setCustomEta,
}: {
  value: Settings;
  set: (patch: Partial<Settings>) => void;
  customEta: string;
  setCustomEta: (value: string) => void;
}) {
  const [etaNotice, setEtaNotice] = useState<string | null>(null);
  const etaPresets = Array.from(
    new Set([30, 45, 60, 90, value.minEtaMinutes, ...value.etaOptions]),
  )
    .filter((minutes) => Number.isFinite(minutes) && minutes >= value.minEtaMinutes)
    .sort((a, b) => a - b);

  const updateMinEta = (raw: string) => {
    const parsed = Number.parseInt(raw, 10);
    const minimum = Number.isFinite(parsed) ? Math.min(240, Math.max(1, parsed)) : 1;
    const etaOptions = value.etaOptions.filter((minutes) => minutes >= minimum);
    set({
      minEtaMinutes: minimum,
      etaOptions: etaOptions.length > 0 ? etaOptions : [minimum],
    });
  };

  const toggleEta = (minutes: number) => {
    setEtaNotice(null);
    if (value.etaOptions.includes(minutes)) {
      if (value.etaOptions.length === 1) {
        setEtaNotice("Keep at least one ETA option so customers can choose a delivery window.");
        return;
      }
      set({ etaOptions: value.etaOptions.filter((item) => item !== minutes) });
      return;
    }
    if (value.etaOptions.length >= 8) {
      setEtaNotice("You can offer up to 8 ETA options.");
      return;
    }
    set({ etaOptions: [...value.etaOptions, minutes].sort((a, b) => a - b) });
  };

  const addCustomEta = () => {
    const minutes = Number.parseInt(customEta, 10);
    if (!Number.isFinite(minutes) || minutes < value.minEtaMinutes || minutes > 240) {
      setEtaNotice(`Enter an ETA between ${value.minEtaMinutes} and 240 minutes.`);
      return;
    }
    if (value.etaOptions.includes(minutes)) {
      setEtaNotice(`${minutes} minutes is already an option.`);
      return;
    }
    if (value.etaOptions.length >= 8) {
      setEtaNotice("You can offer up to 8 ETA options.");
      return;
    }
    set({ etaOptions: [...value.etaOptions, minutes].sort((a, b) => a - b) });
    setCustomEta("");
    setEtaNotice(null);
  };

  return (
    <>
      <PageSection
        icon={ClockIcon}
        eyebrow="Order window"
        title="When checkout is open"
        hint="IST hours. Customers can browse any time, but orders are only accepted inside this window."
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Window opens" hint="The default is 8:00 PM.">
            <select
              className={inputClass}
              value={value.deliveryStartHour}
              onChange={(event) => set({ deliveryStartHour: Number(event.target.value) })}
            >
              {HOUR_OPTIONS.map((hour) => (
                <option key={hour} value={hour}>
                  {formatHour(hour)}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Window closes" hint="The default is 6:00 AM.">
            <select
              className={inputClass}
              value={value.deliveryEndHour}
              onChange={(event) => set({ deliveryEndHour: Number(event.target.value) })}
            >
              {HOUR_OPTIONS.map((hour) => (
                <option key={hour} value={hour}>
                  {formatHour(hour)}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface2/40 px-3 py-2.5">
          <p className="text-[11px] text-muted">
            Orders accepted{" "}
            <span className="font-semibold text-text">
              {formatHour(value.deliveryStartHour)} → {formatHour(value.deliveryEndHour)} IST
            </span>
          </p>
          <Button
            size="sm"
            variant="outline"
            onClick={() => set({ deliveryStartHour: 20, deliveryEndHour: 6 })}
          >
            Use 8 PM – 6 AM
          </Button>
        </div>
        <p className="mt-2 text-[10.5px] leading-relaxed text-muted">
          Checkout closes outside this window. There is no morning delivery.
        </p>
      </PageSection>

      <PageSection
        icon={TruckIcon}
        eyebrow="Fees & promises"
        title="What delivery costs and promises"
        hint="The flat fee is charged once per order. ETA options are the windows customers pick at checkout."
      >
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Flat delivery fee" hint="Stored in paise, shown in rupees.">
            <div className="relative">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm font-medium text-muted">
                ₹
              </span>
              <input
                className={cn(inputClass, "pl-8")}
                type="number"
                min={0}
                max={1000}
                step={1}
                inputMode="numeric"
                value={Math.round(value.deliveryFee / 100)}
                onChange={(event) =>
                  set({
                    deliveryFee: Math.max(
                      0,
                      Math.min(100_000, Math.round(Number(event.target.value) * 100)),
                    ),
                  })
                }
              />
            </div>
          </Field>
          <Field label="Minimum ETA" hint="The fastest promise shown at checkout.">
            <div className="relative">
              <input
                className={cn(inputClass, "pr-12")}
                type="number"
                min={1}
                max={240}
                step={1}
                inputMode="numeric"
                value={value.minEtaMinutes}
                onChange={(event) => updateMinEta(event.target.value)}
              />
              <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted">
                min
              </span>
            </div>
          </Field>
          <Field label="Prescription SLA" hint="Target review time for uploaded prescriptions.">
            <div className="relative">
              <input
                className={cn(inputClass, "pr-12")}
                type="number"
                min={1}
                max={240}
                inputMode="numeric"
                value={value.prescriptionSlaMinutes}
                onChange={(event) =>
                  set({
                    prescriptionSlaMinutes: Math.max(
                      1,
                      Math.min(240, Math.round(Number(event.target.value) || 1)),
                    ),
                  })
                }
              />
              <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted">
                min
              </span>
            </div>
          </Field>
        </div>

        <div className="mt-4 rounded-2xl border border-line bg-surface2/30 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-text">ETA choices</p>
              <p className="mt-0.5 text-[10.5px] text-muted">
                Tap to include or remove a delivery promise. At least one is required.
              </p>
            </div>
            <span className="rounded-full border border-line bg-surface px-2 py-0.5 font-mono text-[10px] text-muted">
              {value.etaOptions.length}/8
            </span>
          </div>
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {etaPresets.map((minutes) => {
              const active = value.etaOptions.includes(minutes);
              return (
                <button
                  key={minutes}
                  type="button"
                  aria-pressed={active}
                  onClick={() => toggleEta(minutes)}
                  className={cn(
                    "inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition",
                    active
                      ? "border-accent bg-accent text-accent-text"
                      : "border-line bg-surface text-muted hover:border-accent/40 hover:text-text",
                  )}
                >
                  {active ? <CheckIcon size={12} /> : null}
                  {minutes} min
                </button>
              );
            })}
          </div>
          {etaNotice ? (
            <p
              role="alert"
              className="mt-2 flex items-start gap-1.5 rounded-lg border border-coral/30 bg-coral/10 px-2.5 py-2 text-[10.5px] leading-relaxed text-coral"
            >
              <AlertIcon size={12} className="mt-0.5 shrink-0" />
              {etaNotice}
            </p>
          ) : null}
          <div className="mt-2.5 flex flex-wrap gap-2">
            <input
              className={cn(inputClass, "h-10 flex-1 sm:max-w-40")}
              type="number"
              min={value.minEtaMinutes}
              max={240}
              inputMode="numeric"
              placeholder="Custom minutes"
              value={customEta}
              onChange={(event) =>
                setCustomEta(event.target.value.replace(/\D/g, "").slice(0, 3))
              }
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  addCustomEta();
                }
              }}
            />
            <Button size="sm" variant="outline" disabled={!customEta} onClick={addCustomEta}>
              Add option
            </Button>
          </div>
        </div>
      </PageSection>

      <PageSection
        icon={TruckIcon}
        eyebrow="Confirmation"
        title="Who confirms a new order?"
        hint="Control whether a delivery partner must accept an order before it is confirmed."
      >
        <SettingsToggle
          icon={TruckIcon}
          title="Require delivery partner to accept"
          description="Off (default): a paid order is confirmed immediately and the ETA starts, so the customer never waits for someone to accept it. On: orders wait in the delivery queue until a partner accepts."
          checked={value.requireDeliveryAcceptance}
          onChange={(requireDeliveryAcceptance) => set({ requireDeliveryAcceptance })}
          badge={
            <StatusChip
              label={value.requireDeliveryAcceptance ? "Manual accept" : "Auto-confirm"}
              tone={value.requireDeliveryAcceptance ? "accent" : "mint"}
            />
          }
        />
      </PageSection>

      <PageSection
        icon={LockIcon}
        eyebrow="Handoff"
        title="Delivery verification"
        hint="Choose whether the delivery partner needs a code before completing an order."
      >
        <SettingsToggle
          icon={LockIcon}
          title="Require delivery code (OTP)"
          description="Customers share a 4-digit code with the delivery partner. Leave this off when customers pay online — the payment already confirms the order."
          checked={value.requireDeliveryOtp}
          onChange={(requireDeliveryOtp) => set({ requireDeliveryOtp })}
          badge={
            <StatusChip
              label={value.requireDeliveryOtp ? "Required" : "Off"}
              tone={value.requireDeliveryOtp ? "mint" : "neutral"}
            />
          }
        />
      </PageSection>

      <PageSection
        icon={ShieldIcon}
        eyebrow="Counter tax"
        title="GST verification"
        hint="Counter sales only. Website ordering is not affected."
      >
        <SettingsToggle
          icon={ShieldIcon}
          title="Block sales of items whose GST is unverified"
          description="Items imported from the website catalog stay blocked at the counter until you set their GST rate. Turn off only after CA approval."
          checked={value.blockTaxUnverifiedSales !== false}
          onChange={(blockTaxUnverifiedSales) => set({ blockTaxUnverifiedSales })}
        />
      </PageSection>
    </>
  );
}

// ------------------------------------------------------------ ordering page ---

function OrderingPage({
  value,
  set,
}: {
  value: Settings;
  set: (patch: Partial<Settings>) => void;
}) {
  return (
    <>
      <PageSection
        icon={SlidersIcon}
        eyebrow="Storefront state"
        title="Open, paused or maintenance"
        hint="These switches change what every visitor can do right now."
      >
        <div className="grid gap-2.5 sm:grid-cols-2">
          <SettingsToggle
            icon={CheckIcon}
            title="Accept new orders"
            description="Turn off to pause checkout while customers can still browse the shop."
            checked={value.orderingOpen}
            onChange={(orderingOpen) => set({ orderingOpen })}
            badge={
              <StatusChip
                label={value.orderingOpen ? "Live" : "Paused"}
                tone={value.orderingOpen ? "mint" : "coral"}
              />
            }
          />
          <SettingsToggle
            icon={ShieldIcon}
            title="Maintenance mode"
            description="Shows a maintenance notice across the storefront. Use for upgrades or emergencies."
            checked={value.maintenanceMode}
            onChange={(maintenanceMode) => set({ maintenanceMode })}
            badge={
              value.maintenanceMode ? <StatusChip label="On" tone="coral" /> : undefined
            }
          />
        </div>
        {value.maintenanceMode || !value.orderingOpen ? (
          <div className="mt-3">
            <Callout>
              {value.maintenanceMode
                ? "Customers will see the maintenance notice until this is turned off."
                : "Checkout is paused. Browsing still works, but customers cannot place new orders."}
            </Callout>
          </div>
        ) : (
          <div className="mt-3">
            <Callout tone="good">The storefront is accepting orders normally.</Callout>
          </div>
        )}
      </PageSection>

      <PageSection
        icon={MegaphoneIcon}
        eyebrow="Announcement"
        title="The banner above the shop"
        hint="Keep it short and useful. Leave it empty to hide the banner."
      >
        <Field label="Announcement banner" counter={<CharCount value={value.announcement} max={300} />}>
          <textarea
            className={textareaClass}
            value={value.announcement}
            maxLength={300}
            rows={3}
            onChange={(event) => set({ announcement: event.target.value })}
          />
        </Field>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <Field
            label="Show from"
            hint="Leave empty to show immediately."
            action={
              value.announcementStartAt ? (
                <button
                  type="button"
                  onClick={() => set({ announcementStartAt: "" })}
                  className="text-[10px] font-semibold text-accent hover:underline"
                >
                  Clear
                </button>
              ) : null
            }
          >
            <input
              className={inputClass}
              type="datetime-local"
              value={toDatetimeLocalValue(value.announcementStartAt)}
              onChange={(event) =>
                set({ announcementStartAt: fromDatetimeLocalValue(event.target.value) })
              }
            />
          </Field>
          <Field
            label="Show until"
            hint="Leave empty to show until the banner is removed."
            action={
              value.announcementEndAt ? (
                <button
                  type="button"
                  onClick={() => set({ announcementEndAt: "" })}
                  className="text-[10px] font-semibold text-accent hover:underline"
                >
                  Clear
                </button>
              ) : null
            }
          >
            <input
              className={inputClass}
              type="datetime-local"
              value={toDatetimeLocalValue(value.announcementEndAt)}
              onChange={(event) =>
                set({ announcementEndAt: fromDatetimeLocalValue(event.target.value) })
              }
            />
          </Field>
        </div>
        <div className="mt-3 overflow-hidden rounded-xl border border-line bg-surface2/40">
          <div className="flex items-center gap-2 px-3 py-2 text-[11px]">
            <span className="grid h-6 w-6 shrink-0 place-items-center rounded-lg bg-accent/10 text-accent">
              <MegaphoneIcon size={12} />
            </span>
            <p className="min-w-0 flex-1 truncate text-muted">
              {value.announcement || "No announcement. The banner stays hidden."}
            </p>
          </div>
        </div>
      </PageSection>
    </>
  );
}

// ------------------------------------------------------------ payments page ---

function PaymentsPage({
  value,
  set,
}: {
  value: Settings;
  set: (patch: Partial<Settings>) => void;
}) {
  return (
    <PageSection
      icon={ReceiptIcon}
      eyebrow="Cash on delivery"
      title="The shop's only payment method"
      hint="Customers pay the delivery partner in cash when the order arrives."
    >
      <SettingsToggle
        icon={ReceiptIcon}
        title="Cash on delivery"
        description="Turn this off to pause checkout. COD orders stay unpaid until the partner collects cash."
        checked={value.codEnabled}
        onChange={(codEnabled) => set({ codEnabled })}
        badge={
          <StatusChip
            label={value.codEnabled ? "Visible" : "Off"}
            tone={value.codEnabled ? "accent" : "neutral"}
          />
        }
      />
      {!value.codEnabled ? (
        <div className="mt-3">
          <Callout>Cash on delivery is off. Customers cannot check out until you turn it back on.</Callout>
        </div>
      ) : null}
      <div className="mt-4">
        <Field
          label="Payment note"
          hint="A short line at checkout, for example “Keep exact change ready.”"
          counter={<CharCount value={value.paymentNote} max={200} />}
        >
          <textarea
            className={textareaClass}
            value={value.paymentNote}
            maxLength={200}
            rows={2}
            onChange={(event) => set({ paymentNote: event.target.value })}
          />
        </Field>
      </div>
    </PageSection>
  );
}

// ----------------------------------------------------------- appearance page ---

function AppearancePage({
  value,
  onOpenThemes,
  onOpenCopy,
}: {
  value: Settings;
  onOpenThemes: () => void;
  onOpenCopy: () => void;
}) {
  const theme = getTheme(value.themeId);
  const copy = resolveStorefrontCopy(value);
  const swatches = [
    theme.colors.accent,
    theme.colors.mint,
    theme.colors.sky,
    theme.colors.violet,
    theme.colors.coral,
  ];
  const trust = [
    [copy.trustPaymentTitle, copy.trustPaymentHint],
    [copy.trustDeliveryTitle, copy.trustDeliveryHint],
    [copy.trustWindowTitle, copy.trustWindowHint],
  ];

  return (
    <>
      <PageSection
        icon={PaletteIcon}
        eyebrow="Theme"
        title="The room customers walk into"
        hint="Themes are shared by every visitor and applied on their next request."
      >
        <div className="flex flex-col gap-3 rounded-xl border border-line bg-surface2/30 p-3 sm:flex-row sm:items-center sm:gap-4 sm:rounded-2xl sm:p-4">
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl border border-line bg-surface sm:h-14 sm:w-14 sm:rounded-2xl">
            <span className="flex items-center gap-1" aria-hidden="true">
              <span className="h-2.5 w-2.5 rounded-full ring-1 ring-line/40" style={{ backgroundColor: theme.colors.accent }} />
              <span className="h-2.5 w-2.5 rounded-full ring-1 ring-line/40" style={{ backgroundColor: theme.colors.mint }} />
              <span className="h-2.5 w-2.5 rounded-full ring-1 ring-line/40" style={{ backgroundColor: theme.colors.surface2 }} />
            </span>
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <p className="font-display text-base font-semibold">{theme.label}</p>
              <StatusChip label={theme.mode === "dark" ? "Dark" : "Light"} />
              <StatusChip label="Active" tone="mint" />
            </div>
            <p className="mt-1 text-[11px] text-muted">{theme.blurb}</p>
            <div className="mt-2.5 flex gap-1.5">
              {swatches.map((color, index) => (
                <span
                  key={`${color}-${index}`}
                  className="h-5 w-5 rounded-full border border-line"
                  style={{ background: color }}
                />
              ))}
            </div>
          </div>
          <Button size="sm" variant="outline" onClick={onOpenThemes} className="sm:shrink-0">
            Open theme studio
            <ArrowRightIcon size={12} />
          </Button>
        </div>
      </PageSection>

      <PageSection
        icon={SparkIcon}
        eyebrow="Voice preview"
        title="The storefront in your words"
        hint="A live preview of the hero and trust strip using your current copy."
        action={
          <Button size="sm" variant="outline" onClick={onOpenCopy}>
            Edit copy
            <ArrowRightIcon size={12} />
          </Button>
        }
      >
        <div className="overflow-hidden rounded-2xl border border-line bg-surface2/20">
          <div className="border-b border-line/70 px-4 py-2 text-[9px] font-bold uppercase tracking-[0.18em] text-muted">
            Storefront preview
          </div>
          <div className="p-3 sm:p-4">
            <p className="font-display text-base font-semibold leading-tight sm:text-lg">
              {copy.heroTitle} <span className="text-accent">{copy.heroAccent}</span>
            </p>
            <p className="mt-1.5 max-w-md text-[11px] leading-relaxed text-muted">
              {copy.heroSubtitle}
            </p>
            <div className="mt-3 flex flex-wrap gap-1.5">
              <span className="rounded-full bg-accent px-3 py-1.5 text-[10px] font-semibold text-accent-text">
                {copy.heroPrimaryCta}
              </span>
              <span className="rounded-full border border-line bg-surface px-3 py-1.5 text-[10px] font-semibold">
                {copy.heroSecondaryCta}
              </span>
            </div>
            <div className="mt-4 grid grid-cols-1 gap-1.5 sm:grid-cols-3">
              {trust.map(([title, hint], index) => (
                <div
                  key={`${title}-${index}`}
                  className="rounded-xl border border-line bg-surface px-3 py-2"
                >
                  <p className="truncate text-[11px] font-semibold">{title}</p>
                  <p className="truncate text-[9px] text-muted">{hint}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </PageSection>
    </>
  );
}

// ------------------------------------------------------------------ workspace ---

export function SettingsWorkspace({ onOpenThemes }: { onOpenThemes: () => void }) {
  const { data, loading, error, reload, setData } = useApi<{ settings: Settings }>(
    "/api/admin/settings",
  );
  const [page, setPage] = useState<PageId>("overview");
  const [draft, setDraft] = useState<Settings | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [customEta, setCustomEta] = useState("");
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);

  const value = draft ?? data?.settings ?? null;
  const dirty =
    draft !== null && data !== null && JSON.stringify(draft) !== JSON.stringify(data.settings);

  // The admin tabs are component state, not routes, so this is the only leave
  // guard available without changing the parent console. It covers refresh,
  // tab close and hard navigation while preserving the in-workspace draft.
  useEffect(() => {
    if (!dirty) return;
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warnBeforeUnload);
    return () => window.removeEventListener("beforeunload", warnBeforeUnload);
  }, [dirty]);

  if (loading && !data) return <Skeleton className="h-64 w-full" />;
  if (error) return <ErrorState body={error} onRetry={() => void reload()} />;
  if (!value || !data) return null;

  const set = (patch: Partial<Settings>) => {
    setFeedback(null);
    setDraft({ ...value, ...patch });
  };

  const discard = () => {
    setDraft(null);
    setFeedback(null);
  };

  const save = async () => {
    // No silent blank->default coercion (F4-4): fee/ETA/SLA must be real
    // numbers in the draft, otherwise say so instead of clamping quietly.
    if (!Number.isFinite(Number(value.deliveryFee))) {
      setFeedback({ tone: "error", text: "Enter the delivery fee in rupees." });
      return;
    }
    if (!Number.isFinite(Number(value.minEtaMinutes)) || Number(value.minEtaMinutes) < 1) {
      setFeedback({ tone: "error", text: "Enter the minimum ETA in minutes (at least 1)." });
      return;
    }
    if (!Number.isFinite(Number(value.prescriptionSlaMinutes)) || Number(value.prescriptionSlaMinutes) < 1) {
      setFeedback({ tone: "error", text: "Enter the prescription review time in minutes (at least 1)." });
      return;
    }
    const minEtaMinutes = Math.min(240, Math.max(1, Math.round(Number(value.minEtaMinutes) || 1)));
    // Never silently drop ETA choices: the schema below rejects any option
    // below the minimum and surfaces the same message the API would return.
    const etaOptions = Array.from(new Set(value.etaOptions.map(Number))).sort((a, b) => a - b);
    const heroProductIds = [...(value.heroProductIds ?? [])];
    if (heroProductIds.length < 16 || heroProductIds.length > 20) {
      setFeedback({
        tone: "error",
        text: `Choose between 16 and 20 products for the home hero (currently ${heroProductIds.length}).`,
      });
      return;
    }

    const patch: SettingsPatch = {
      ...buildSettingsPatch(value),
      heroProductIds,
      minEtaMinutes,
      etaOptions,
      deliveryFee: Math.min(100_000, Math.max(0, Math.round(Number(value.deliveryFee) || 0))),
      prescriptionSlaMinutes: Math.max(
        1,
        Math.min(240, Math.round(Number(value.prescriptionSlaMinutes) || 1)),
      ),
    };

    // Use the API's own schema, so the full draft is validated locally with
    // the exact same rules and messages before the request is sent.
    const parsed = settingsPatchSchema.safeParse(patch);
    if (!parsed.success) {
      setFeedback({
        tone: "error",
        text: parsed.error.issues[0]?.message ?? "Check the settings and try again.",
      });
      return;
    }

    setSaving(true);
    setFeedback(null);
    const result = await apiRequest<{ settings: Settings }>(
      "/api/admin/settings",
      "PATCH",
      parsed.data,
    );
    setSaving(false);

    if (result.ok) {
      setDraft(null);
      // The storefront can be open in this same tab; drop its short-lived
      // catalogue cache so payment methods and prices update immediately.
      invalidateCatalog();
      // Clear dirty state from the cached workspace payload immediately. No
      // full reload is needed for subsequent settings pages to show the save.
      setData({ settings: result.data.settings });
      setSavedAt(Date.now());
      setFeedback({
        tone: "success",
        text: "Saved just now. The storefront will use these settings on its next page load.",
      });
    } else {
      setFeedback({ tone: "error", text: result.message });
    }
  };

  const saveBar = (
    <SaveBar
      dirty={dirty}
      saving={saving}
      feedback={feedback}
      savedAt={savedAt}
      onDiscard={discard}
      onSave={() => void save()}
    />
  );

  if (page === "overview") {
    return (
      <div key="overview" className="admin-fade-in flex flex-col gap-2.5 pb-2 sm:gap-4 sm:pb-0">
        <ShopDetailsCompletenessBanner value={value} />
        <LegalCompletenessBanner value={value} />
        <HubPage
          value={value}
          dirty={dirty}
          feedback={feedback}
          savedAt={savedAt}
          onOpen={(next) => setPage(next)}
        />
        {dirty ? saveBar : null}
      </div>
    );
  }

  return (
    <div key={page} className="admin-fade-in flex flex-col gap-2.5 pb-2 sm:gap-4 sm:pb-0">
      <ShopDetailsCompletenessBanner value={value} />
      <LegalCompletenessBanner value={value} />
      <DetailHeader
        id={page}
        value={value}
        dirty={dirty}
        onBack={() => setPage("overview")}
      />

      {page === "identity" ? <IdentityPage value={value} set={set} /> : null}
      {page === "contact" ? <ContactPage value={value} set={set} /> : null}
      {page === "copy" ? <CopyPage value={value} set={set} /> : null}
      {page === "hero" ? <HeroPage value={value} set={set} /> : null}
      {page === "delivery" ? (
        <DeliveryPage
          value={value}
          set={set}
          customEta={customEta}
          setCustomEta={setCustomEta}
        />
      ) : null}
      {page === "ordering" ? <OrderingPage value={value} set={set} /> : null}
      {page === "payments" ? <PaymentsPage value={value} set={set} /> : null}
      {page === "appearance" ? (
        <AppearancePage
          value={value}
          onOpenThemes={onOpenThemes}
          onOpenCopy={() => setPage("copy")}
        />
      ) : null}

      {saveBar}
    </div>
  );
}
