"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  ArrowRightIcon,
  BoxIcon,
  CheckIcon,
  ClockIcon,
  DownloadIcon,
  GiftIcon,
  HeartIcon,
  PhoneIcon,
  SearchIcon,
  ShieldIcon,
  UserIcon,
} from "@/components/ui/icons";
import { cn } from "@/lib/cn";
import { formatPaise } from "@/lib/money";
import type { OrderStatus, Product } from "@/types";
import { CampusCoinsCard } from "./campus-coins-card";
import { useFavorites } from "./favorites-store";
import { RecentlyViewed } from "./recently-viewed";
import { useShop, type CustomerProfile, type SavedOrder } from "./store";

const PHONE = /^[6-9]\d{9}$/;
const TRENDING = ["chips", "chocolate", "cold", "pain relief", "energy drink"];

const STATUS_COPY: Record<OrderStatus, string> = {
  payment_pending: "Awaiting payment",
  prescription_review: "Prescription review",
  placed: "Placed",
  accepted: "Accepted",
  packing: "Packing",
  out_for_delivery: "On the way",
  arrived: "Arrived",
  delivered: "Delivered",
  cancelled: "Cancelled",
  rejected: "Rejected",
};

const STATUS_TONE: Record<OrderStatus, string> = {
  payment_pending: "bg-coral/10 text-coral",
  prescription_review: "bg-amber/10 text-amber",
  placed: "bg-sky/10 text-sky",
  accepted: "bg-mint/10 text-mint",
  packing: "bg-mint/10 text-mint",
  out_for_delivery: "bg-mint/10 text-mint",
  arrived: "bg-mint/10 text-mint",
  delivered: "bg-mint/10 text-mint",
  cancelled: "bg-coral/10 text-coral",
  rejected: "bg-coral/10 text-coral",
};

function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? "";
}

function initials(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

function prettyPhone(phone: string): string {
  return phone.length === 10 ? `${phone.slice(0, 5)} ${phone.slice(5)}` : phone;
}

function prettyDate(iso: string): string {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return "—";
  return date.toLocaleDateString("en-IN", { day: "2-digit", month: "short" });
}

function itemCount(order: SavedOrder): number {
  return order.items.reduce((sum, item) => sum + item.qty, 0);
}

/** The one surface treatment for every account section. */
function AccountCard({
  id,
  className,
  children,
}: {
  id?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <section
      id={id}
      className={cn(
        "rounded-2xl border border-line bg-surface p-4 shadow-none sm:p-5",
        className,
      )}
    >
      {children}
    </section>
  );
}

/** The one heading style for every account section. */
function SectionHeader({
  title,
  hint,
  action,
}: {
  title: string;
  hint?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <h2 className="font-display text-base font-semibold tracking-tight sm:text-lg">
          {title}
        </h2>
        {hint ? <p className="mt-0.5 text-xs text-muted">{hint}</p> : null}
      </div>
      {action}
    </div>
  );
}

export function AccountView({
  supportPhone,
  hoursLabel,
  deliveryFee,
  recommendedProducts = [],
}: {
  supportPhone: string;
  hoursLabel: string;
  deliveryFee: number;
  recommendedProducts?: Product[];
}) {
  const {
    customer,
    orders,
    recent,
    recentSearches,
    hydrated,
    saveCustomer,
    rememberSearch,
    clearSearches,
  } = useShop();
  const favorites = useFavorites();
  const [mounted, setMounted] = useState(false);

  useEffect(() => setMounted(true), []);

  const name = hydrated ? customer?.name ?? "" : "";
  const phone = hydrated ? customer?.phone ?? "" : "";
  const orderCount = hydrated ? orders.length : 0;
  const savedCount = mounted ? favorites.length : 0;
  const searchCount = hydrated ? recentSearches.length : 0;
  const recentSource = hydrated && recent.length > 0 ? recent : recommendedProducts;
  const visibleRecent = recentSource
    .filter((product) => !/thermometer/i.test(product.name))
    .slice(0, 6);

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 sm:gap-5">
      <header>
        <div className="flex items-center justify-end gap-3">
          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.1em] text-muted">
            <ShieldIcon size={11} />
            <span className="sm:hidden">On device</span>
            <span className="hidden sm:inline">Private to you</span>
          </span>
        </div>
        <p className="mt-4 text-[10px] font-semibold uppercase tracking-[0.18em] text-muted">
          Personal space
        </p>
        <h1 className="mt-1 font-display text-3xl font-bold leading-none tracking-[-0.03em] sm:text-4xl">
          My account
        </h1>
        <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted">
          Your details, orders and Campus Coins in one quiet place. No customer login, no password.
        </p>
      </header>

      <ProfileCard
        name={name}
        phone={phone}
        orderCount={orderCount}
        savedCount={savedCount}
        searchCount={searchCount}
        customer={customer}
        hydrated={hydrated}
        onSave={saveCustomer}
      />

      <RewardsCard phone={phone} />

      {hydrated && visibleRecent.length > 0 ? (
        <AccountCard>
          <SectionHeader
            title="Recently viewed"
            hint="Picked up where you left off."
            action={
              <Link
                href="/shop"
                className="group inline-flex h-9 shrink-0 items-center gap-1 text-xs font-semibold text-accent"
              >
                Shop
                <ArrowRightIcon
                  size={12}
                  className="transition group-hover:translate-x-0.5"
                />
              </Link>
            }
          />
          <div className="mt-3 sm:mt-4">
            <RecentlyViewed products={visibleRecent} scroll />
          </div>
        </AccountCard>
      ) : null}

      <RecentOrdersCard orders={orders} hydrated={hydrated} />

      <RecentSearchesCard
        hydrated={hydrated}
        recentSearches={recentSearches}
        onRemember={rememberSearch}
        onClear={clearSearches}
      />

      <QuickActionsCard
        savedCount={savedCount}
        supportPhone={supportPhone}
        hoursLabel={hoursLabel}
        deliveryFee={deliveryFee}
      />
    </div>
  );
}

function ProfileCard({
  name,
  phone,
  orderCount,
  savedCount,
  searchCount,
  customer,
  hydrated,
  onSave,
}: {
  name: string;
  phone: string;
  orderCount: number;
  savedCount: number;
  searchCount: number;
  customer: CustomerProfile | null;
  hydrated: boolean;
  onSave: (profile: CustomerProfile) => void;
}) {
  const shortName = firstName(name);
  const monogram = initials(name);

  return (
    <AccountCard>
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-accent/10 text-accent">
            {monogram ? (
              <span className="font-display text-sm font-semibold tracking-tight">
                {monogram}
              </span>
            ) : (
              <UserIcon size={18} />
            )}
          </span>
          <div className="min-w-0">
            <h2 className="truncate font-display text-lg font-semibold leading-tight tracking-tight">
              {shortName ? `Hi, ${shortName}.` : "Make yourself at home."}
            </h2>
            <p className="mt-0.5 truncate text-xs text-muted sm:text-sm">
              {phone ? `+91 ${prettyPhone(phone)}` : "Add your details for a faster checkout."}
            </p>
          </div>
        </div>

        <a
          href="#profile-editor"
          className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-line bg-surface2 px-3 text-xs font-semibold text-text transition hover:border-accent/50 active:scale-95"
        >
          {phone ? "Edit" : "Add"}
          <ArrowRightIcon size={12} />
        </a>
      </div>

      <div className="mt-4 grid grid-cols-3 divide-x divide-line border-t border-line pt-3">
        <HeroStat value={orderCount} label="Orders" />
        <HeroStat value={savedCount} label="Saved" />
        <HeroStat value={searchCount} label="Searches" />
      </div>

      <ProfileEditor customer={customer} hydrated={hydrated} onSave={onSave} />
    </AccountCard>
  );
}

function HeroStat({ value, label }: { value: number; label: string }) {
  return (
    <div className="min-w-0 px-3 first:pl-0">
      <p className="font-mono text-base font-semibold leading-none">{value}</p>
      <p className="mt-1 truncate text-[10px] font-medium uppercase tracking-[0.12em] text-muted">
        {label}
      </p>
    </div>
  );
}

function ProfileEditor({
  customer,
  hydrated,
  onSave,
}: {
  customer: CustomerProfile | null;
  hydrated: boolean;
  onSave: (profile: CustomerProfile) => void;
}) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [errors, setErrors] = useState<{ name?: string; phone?: string }>({});
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!hydrated) return;
    setName(customer?.name ?? "");
    setPhone(customer?.phone ?? "");
  }, [customer, hydrated]);

  useEffect(() => {
    if (!saved) return;
    const timer = window.setTimeout(() => setSaved(false), 2600);
    return () => window.clearTimeout(timer);
  }, [saved]);

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const nextErrors: { name?: string; phone?: string } = {};
    if (name.trim().length < 2) nextErrors.name = "Enter your full name.";
    if (!PHONE.test(phone.trim())) nextErrors.phone = "Enter a valid 10-digit mobile number.";
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;

    onSave({ name: name.trim(), phone: phone.trim() });
    setSaved(true);
  };

  return (
    <div
      id="profile-editor"
      className="mt-5 scroll-mt-24 border-t border-line pt-4"
      style={{ scrollMarginTop: "calc(6rem + env(safe-area-inset-top))" }}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-display text-sm font-semibold tracking-tight">
            Checkout details
          </h3>
          <p className="mt-0.5 text-xs leading-relaxed text-muted">
            Used only to prefill your next order. It stays in this browser.
          </p>
        </div>
        <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-line bg-surface2 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.1em] text-muted">
          <ShieldIcon size={10} /> On device
        </span>
      </div>

      <form
        className="mt-3 grid gap-3 min-[420px]:grid-cols-2"
        onSubmit={submit}
        noValidate
      >
        <label className="flex flex-col gap-1.5">
          <span className="text-xs font-semibold text-muted">Your name</span>
          <input
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              if (errors.name) setErrors((current) => ({ ...current, name: undefined }));
            }}
            autoComplete="name"
            maxLength={60}
            placeholder="e.g. Raj"
            aria-invalid={Boolean(errors.name)}
            aria-describedby={errors.name ? "account-name-error" : undefined}
            className={cn(
              "h-10 rounded-lg border border-line bg-surface2 px-3 text-sm text-text outline-none transition placeholder:text-muted/60 focus:border-accent/70",
              errors.name && "border-coral/60",
            )}
          />
          {errors.name ? (
            <span id="account-name-error" className="text-[11px] text-coral">
              {errors.name}
            </span>
          ) : null}
        </label>

        <label className="flex flex-col gap-1.5">
          <span className="text-xs font-semibold text-muted">Mobile number</span>
          <div
            className={cn(
              "flex h-10 items-center rounded-lg border border-line bg-surface2 px-3 transition focus-within:border-accent/70",
              errors.phone && "border-coral/60",
            )}
          >
            <span className="mr-1.5 font-mono text-[11px] text-muted">+91</span>
            <input
              value={phone}
              onChange={(event) => {
                setPhone(event.target.value.replace(/\D/g, "").slice(0, 10));
                if (errors.phone) setErrors((current) => ({ ...current, phone: undefined }));
              }}
              inputMode="numeric"
              autoComplete="tel-national"
              maxLength={10}
              placeholder="10-digit number"
              aria-invalid={Boolean(errors.phone)}
              aria-describedby={errors.phone ? "account-phone-error" : undefined}
              className="min-w-0 flex-1 bg-transparent text-sm text-text outline-none placeholder:text-muted/60"
            />
          </div>
          {errors.phone ? (
            <span id="account-phone-error" className="text-[11px] text-coral">
              {errors.phone}
            </span>
          ) : null}
        </label>

        <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
          <Button type="submit" size="sm" disabled={!hydrated}>
            {customer ? "Update details" : "Save details"}
            <CheckIcon size={14} />
          </Button>
          <p className="text-[11px] text-muted">
            No sign-in. No password. Clear browser data to remove.
          </p>
        </div>

        {saved ? (
          <p role="status" className="flex items-center gap-1.5 text-xs text-mint sm:col-span-2">
            <CheckIcon size={13} /> Saved on this device.
            Checkout will remember you.
          </p>
        ) : null}
      </form>
    </div>
  );
}

function RewardsCard({ phone }: { phone: string }) {
  return (
    <AccountCard>
      <SectionHeader title="Rewards" />
      <div className="mt-3 sm:mt-4">
        <CampusCoinsCard phone={phone} />
      </div>
      <Link
        href="/refer"
        className="group mt-4 flex min-h-11 items-center gap-3 border-t border-line pt-3"
      >
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-surface2 text-accent">
          <GiftIcon size={16} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold">Refer &amp; earn</span>
          <span className="block truncate text-xs text-muted">₹20 per friend</span>
        </span>
        <ArrowRightIcon
          size={14}
          className="shrink-0 text-muted transition group-hover:translate-x-0.5 group-hover:text-text"
        />
      </Link>
    </AccountCard>
  );
}

function RecentOrdersCard({ orders, hydrated }: { orders: SavedOrder[]; hydrated: boolean }) {
  const [liveStatus, setLiveStatus] = useState<Record<string, OrderStatus>>({});

  useEffect(() => {
    if (!hydrated || orders.length === 0) return;
    let cancelled = false;

    const refresh = async () => {
      const entries = await Promise.all(
        orders.slice(0, 2).map(async (order) => {
          try {
            const response = await fetch(`/api/orders/${order.token}`, { cache: "no-store" });
            const payload = (await response.json()) as
              | { ok: true; data: { status: OrderStatus } }
              | { ok: false };
            return payload.ok ? ([order.ref, payload.data.status] as const) : null;
          } catch {
            return null;
          }
        }),
      );
      if (cancelled) return;
      setLiveStatus((current) => {
        const next = { ...current };
        entries.forEach((entry) => {
          if (entry) next[entry[0]] = entry[1];
        });
        return next;
      });
    };

    void refresh();
    const timer = window.setInterval(() => void refresh(), 20_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [hydrated, orders]);

  const latest = orders.slice(0, 2);

  return (
    <AccountCard>
      <SectionHeader
        title="Recent orders"
        hint={
          hydrated && orders.length > 0
            ? "Your latest activity, right here."
            : "Track a delivery in one tap."
        }
        action={
          <Link
            href="/orders"
            className="group inline-flex h-9 shrink-0 items-center gap-1 text-xs font-semibold text-accent"
          >
            View all
            <ArrowRightIcon size={12} className="transition group-hover:translate-x-0.5" />
          </Link>
        }
      />

      {latest.length === 0 ? (
        <div className="mt-4 flex items-center gap-3 rounded-xl border border-dashed border-line p-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-surface2 text-accent">
            <BoxIcon size={18} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">No orders yet</p>
            <p className="mt-0.5 truncate text-xs text-muted">
              Live tracking shows up here.
            </p>
          </div>
          <Link
            href="/shop"
            className="inline-flex h-9 shrink-0 items-center gap-1 rounded-full bg-accent px-3 text-[11px] font-semibold text-accent-text transition hover:brightness-105 active:scale-95"
          >
            Shop <ArrowRightIcon size={11} />
          </Link>
        </div>
      ) : (
        <ul className="mt-2 divide-y divide-line">
          {latest.map((order) => {
            const status = liveStatus[order.ref] ?? (order.status as OrderStatus);
            return (
              <li key={order.ref} className="flex items-start gap-3 py-3">
                <span className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-surface2 text-accent">
                  <BoxIcon size={16} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <p className="truncate font-mono text-sm font-semibold">{order.ref}</p>
                    <span
                      className={cn(
                        "max-w-[48%] shrink-0 truncate rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.08em]",
                        STATUS_TONE[status] ?? "bg-surface2 text-muted",
                      )}
                    >
                      {STATUS_COPY[status] ?? status}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center justify-between gap-2">
                    <p className="flex min-w-0 items-center gap-1 truncate text-xs text-muted">
                      <ClockIcon size={11} className="shrink-0" />
                      <span className="truncate">
                        {prettyDate(order.createdAt)} · {itemCount(order)}{" "}
                        {itemCount(order) === 1 ? "item" : "items"}
                      </span>
                    </p>
                    <span className="flex shrink-0 items-center gap-3">
                      <span className="font-mono text-sm font-semibold">
                        {formatPaise(order.total)}
                      </span>
                      <Link
                        href={`/track/${order.token}`}
                        className="inline-flex h-9 items-center gap-1 text-xs font-semibold text-accent"
                      >
                        Track <ArrowRightIcon size={11} />
                      </Link>
                    </span>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </AccountCard>
  );
}

function RecentSearchesCard({
  hydrated,
  recentSearches,
  onRemember,
  onClear,
}: {
  hydrated: boolean;
  recentSearches: string[];
  onRemember: (term: string) => void;
  onClear: () => void;
}) {
  const hasRecent = hydrated && recentSearches.length > 0;
  const terms = hasRecent ? recentSearches : TRENDING;

  return (
    <AccountCard>
      <SectionHeader
        title={hasRecent ? "Recent searches" : "Try a search"}
        hint={hasRecent ? "Pick up where you left off." : "A few popular corners of the shop."}
        action={
          hasRecent ? (
            <button
              type="button"
              onClick={onClear}
              className="-mr-1 inline-flex h-9 shrink-0 items-center rounded-lg px-2 text-[11px] font-semibold text-muted transition hover:bg-surface2 hover:text-text"
            >
              Clear
            </button>
          ) : (
            <Link
              href="/shop"
              className="group inline-flex h-9 shrink-0 items-center gap-1 text-xs font-semibold text-accent"
            >
              Browse
              <ArrowRightIcon size={12} className="transition group-hover:translate-x-0.5" />
            </Link>
          )
        }
      />

      <div className="mt-3 flex flex-wrap gap-2 sm:mt-4">
        {terms.slice(0, 8).map((term) => (
          <Link
            key={term}
            href={`/shop?q=${encodeURIComponent(term)}`}
            onClick={() => onRemember(term)}
            className="inline-flex h-9 max-w-full items-center gap-1.5 rounded-full border border-line bg-surface2 px-3 text-xs text-muted transition hover:border-accent/50 hover:text-text active:scale-95"
          >
            <SearchIcon size={12} className="shrink-0" />
            <span className="truncate">{term}</span>
          </Link>
        ))}
      </div>
    </AccountCard>
  );
}

function QuickActionsCard({
  savedCount,
  supportPhone,
  hoursLabel,
  deliveryFee,
}: {
  savedCount: number;
  supportPhone: string;
  hoursLabel: string;
  deliveryFee: number;
}) {
  const actions = [
    {
      href: "/saved",
      label: "Saved items",
      hint: `${savedCount} saved`,
      icon: HeartIcon,
    },
    {
      href: "/refer",
      label: "Refer & earn",
      hint: "₹20 per friend",
      icon: GiftIcon,
    },
    {
      href: "/settings/privacy",
      label: "Settings and privacy",
      hint: null,
      icon: ShieldIcon,
    },
    {
      href: "/download",
      label: "Download app",
      hint: "Add to home screen",
      icon: DownloadIcon,
      browserOnly: true,
    },
    ...(supportPhone
      ? [
          {
            href: `tel:${supportPhone}`,
            label: "Pharmacist",
            hint: null,
            icon: PhoneIcon,
            external: true,
          },
        ]
      : []),
  ] as const;

  return (
    <AccountCard>
      <SectionHeader title="Quick actions" />
      <ul className="mt-2 divide-y divide-line">
        {actions.map((action) => {
          const Icon = action.icon;
          const rowClassName = cn(
            "group flex min-h-11 items-center gap-3 py-3",
            "browserOnly" in action && action.browserOnly && "browser-only",
          );
          const rowContent = (
            <>
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-surface2 text-accent">
                <Icon size={16} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold">{action.label}</span>
                {action.hint ? (
                  <span className="block truncate text-xs text-muted">{action.hint}</span>
                ) : null}
              </span>
              <ArrowRightIcon
                size={14}
                className="shrink-0 text-muted transition group-hover:translate-x-0.5 group-hover:text-text"
              />
            </>
          );
          return (
            <li key={action.href}>
              {"external" in action && action.external ? (
                <a href={action.href} className={rowClassName}>
                  {rowContent}
                </a>
              ) : (
                <Link href={action.href} className={rowClassName}>
                  {rowContent}
                </Link>
              )}
            </li>
          );
        })}
      </ul>

      <div className="mt-2 border-t border-line pt-3">
        <p className="flex items-center gap-1.5 text-xs font-semibold">
          <ShieldIcon size={13} className="text-accent" /> Yours, only on this device
        </p>
        <p className="mt-1 text-xs leading-relaxed text-muted">
          Name, number, saved items and order history stay in this browser. There is no customer
          account, sign-in or password. Clear your browser data to remove them.
        </p>
        <p className="mt-1.5 text-[11px] text-muted">
          {formatPaise(deliveryFee)} flat delivery · {hoursLabel}
        </p>
      </div>
    </AccountCard>
  );
}
