"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  BasketIcon,
  BoxIcon,
  CartIcon,
  ChartIcon,
  GridIcon,
  LockIcon,
  ReceiptIcon,
  SearchIcon,
  ShieldIcon,
  SlidersIcon,
  TruckIcon,
} from "@/components/ui/icons";
import { CommandPalette, useCommandPaletteShortcut } from "./CommandPalette";
import { HubLogin } from "./HubLogin";
import {
  destinationsForRole,
  greetingForDate,
  hubRedirectForRole,
  primaryDestinationsForRole,
  type HubDestination,
  type HubIcon,
} from "./destinations";
import { useHubSession } from "./useHubSession";

const TILE_ICONS: Record<HubIcon, typeof CartIcon> = {
  admin: ShieldIcon,
  counter: CartIcon,
  products: GridIcon,
  inventory: BoxIcon,
  reports: ChartIcon,
  website: BasketIcon,
  delivery: TruckIcon,
  settings: SlidersIcon,
  holds: ReceiptIcon,
};

/** Website preview marker (D-024): plain href "/?via=hub" plus this flag. */
function markViaHub() {
  try {
    sessionStorage.setItem("cdm-via-hub", "1");
  } catch {
    // sessionStorage unavailable (private mode/blocked) — navigation still works.
  }
}

/** IST date + time line under the greeting, e.g. "Tuesday · 9:41 AM". */
function istDateLabel(date: Date): string {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    weekday: "long",
    day: "numeric",
    month: "long",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(date);
}

/**
 * The calm staff start page. Role comes from useHubSession (hub session
 * first, then real admin, counter and staff probes); a cashier never sees
 * these tiles — they are redirected straight to /counter. Signed-out
 * visitors get the hub sign-in gate instead of tiles. When the counter is
 * disabled on this deployment the signed-in hub collapses to a quiet
 * notice + shop link.
 */
export function HubHome({
  counterEnabled,
  medicineModule,
}: {
  counterEnabled: boolean;
  medicineModule: boolean;
}) {
  const router = useRouter();
  const { loading, role, name, adminVerified, staffVerified, hubGatePassed, setupRequired, refresh } =
    useHubSession();
  const [paletteOpen, setPaletteOpen] = useState(false);

  useCommandPaletteShortcut(() => setPaletteOpen(true));

  const redirect = counterEnabled ? hubRedirectForRole(role) : null;
  useEffect(() => {
    if (!loading && redirect) router.replace(redirect);
  }, [loading, redirect, router]);

  // Hub gate: once the probes settle (client-side only — the server render
  // is the loading state), visitors without a hub/admin/staff session sign
  // in here with phone + password. A counter session alone (incl. the
  // development auto-login) never passes this gate. A successful sign-in
  // re-probes the session and this page swaps to the tiles. When no hub
  // owner credential exists yet (`setupRequired`), the same gate branch
  // shows the one-time setup form instead of the login form (D-019).
  // Cashiers belong at the counter: never flash the hub login/setup gate at
  // them first (F2-B3) — a counter-only cashier session does not pass the
  // hub gate, so the redirect must win over the gate branch below.
  if (!loading && redirect) {
    return (
      <main className="flex min-h-dvh items-center justify-center text-sm text-muted">
        Opening the counter…
      </main>
    );
  }

  if (!loading && !hubGatePassed && typeof window !== "undefined") {
    return <HubLogin setupRequired={setupRequired} onLoggedIn={() => void refresh()} />;
  }

  if (!counterEnabled) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-4 px-6 text-center">
        <Image
          src="/brand/v4/logo-master.png"
          alt="Campus Drugs Mart"
          width={44}
          height={44}
          sizes="44px"
          className="h-11 w-11 object-contain"
        />
        <h1 className="font-display text-2xl font-extrabold text-text">Counter is disabled</h1>
        <p className="text-sm leading-relaxed text-muted">
          The staff hub is part of the counter system, which is turned off on this deployment. The shop keeps
          working as usual.
        </p>
        <Link
          href="/"
          className="inline-flex min-h-11 items-center rounded-xl border border-line bg-surface px-5 text-sm font-semibold text-text"
        >
          Back to the shop
        </Link>
      </main>
    );
  }

  if (loading || redirect) {
    return (
      <main className="flex min-h-dvh items-center justify-center text-sm text-muted">
        {redirect ? "Opening the counter…" : "Loading your hub…"}
      </main>
    );
  }

  // Step-up hints: a hub sign-in alone never opens Admin (TOTP required) or
  // the delivery board (staff session required), so those tiles point at
  // their own sign-in pages until the matching session exists.
  // Home tiles are the D-027 primary subset (owner 6 / manager 5 / staff 3);
  // the Ctrl+K palette keeps the full role-filtered list, so Inventory etc.
  // remain findable there even when they are not primary tiles.
  const withStepUpHint = (destination: HubDestination): HubDestination => {
    if (destination.id === "admin" && !adminVerified) {
      return { ...destination, href: "/hub/admin/login", hint: "Admin sign-in required" };
    }
    if (destination.id === "delivery" && !staffVerified) {
      return { ...destination, href: "/hub/delivery/login", hint: "Delivery sign-in required" };
    }
    return destination;
  };
  const destinations = primaryDestinationsForRole(role, { medicineModule }).map(withStepUpHint);
  const paletteDestinations = destinationsForRole(role, { medicineModule }).map(withStepUpHint);
  const firstName = name?.trim().split(/\s+/)[0];
  const now = new Date();

  return (
    <div
      className="min-h-dvh"
      style={{
        backgroundImage:
          "radial-gradient(44rem 22rem at 18% -8%, color-mix(in srgb, var(--accent) 12%, transparent), transparent), radial-gradient(36rem 20rem at 88% 0%, color-mix(in srgb, var(--mint) 8%, transparent), transparent)",
      }}
    >
      <main className="mx-auto flex w-full max-w-4xl flex-col gap-10 px-5 py-10 sm:py-16">
        <header className="flex items-center gap-3">
          <Image
            src="/brand/v4/logo-master.png"
            alt="Campus Drugs Mart"
            width={48}
            height={48}
            sizes="48px"
            className="h-12 w-12 shrink-0 object-contain"
          />
          <div className="min-w-0 leading-tight">
            <p className="truncate font-display text-base font-bold tracking-tight text-text">
              Campus Drugs Mart
            </p>
            <p className="text-xs text-muted">Staff hub</p>
          </div>
        </header>

        <section className="space-y-2">
          <h1 className="font-display text-4xl font-extrabold tracking-tight text-text sm:text-5xl">
            {greetingForDate(now)}
            {firstName ? <span>, {firstName}</span> : null}
          </h1>
          <p className="text-base text-muted">{istDateLabel(now)}</p>
        </section>

        <button
          type="button"
          onClick={() => setPaletteOpen(true)}
          aria-label="Jump to a screen (Ctrl K)"
          className="flex min-h-12 w-full items-center gap-3 rounded-2xl border border-line bg-surface px-4 text-left text-sm text-muted transition-opacity hover:text-text"
        >
          <SearchIcon size={18} className="shrink-0" />
          <span className="min-w-0 flex-1 truncate">Jump to a screen…</span>
          <kbd className="hidden shrink-0 rounded-md border border-line px-1.5 py-0.5 font-mono text-[10px] sm:inline">
            Ctrl K
          </kbd>
        </button>

        <nav aria-label="Hub screens" className="grid auto-rows-fr grid-cols-2 gap-3 sm:grid-cols-3">
          {destinations.map((destination) => {
            const Icon = TILE_ICONS[destination.icon];
            const needsStepUp =
              (destination.id === "admin" && !adminVerified) ||
              (destination.id === "delivery" && !staffVerified);
            const isWebsite = destination.id === "website";
            return (
              <Link
                key={destination.id}
                href={destination.href}
                onClick={isWebsite ? markViaHub : undefined}
                className={`flex h-full min-h-28 flex-col gap-3 rounded-3xl border p-5 shadow-sm transition-opacity hover:opacity-90 motion-safe:transition-transform motion-safe:hover:-translate-y-0.5 ${
                  isWebsite ? "border-accent/40 bg-accent/10" : "border-line bg-surface"
                }`}
              >
                <span
                  className={`w-fit rounded-2xl p-2.5 ${
                    isWebsite ? "bg-accent text-accent-text" : "bg-mint/15 text-pine dark:text-mint"
                  }`}
                >
                  <Icon size={22} />
                </span>
                <span>
                  <span className="flex items-center gap-2 font-display text-lg font-bold text-text">
                    {destination.label}
                    {needsStepUp ? (
                      <LockIcon size={16} className="shrink-0 text-muted" />
                    ) : null}
                  </span>
                  <span className="mt-1 block text-sm leading-snug text-muted">
                    {destination.hint}
                  </span>
                </span>
              </Link>
            );
          })}
        </nav>

        {paletteOpen ? (
          <CommandPalette destinations={paletteDestinations} onClose={() => setPaletteOpen(false)} />
        ) : null}
      </main>
    </div>
  );
}
