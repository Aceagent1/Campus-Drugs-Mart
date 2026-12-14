"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  BasketIcon,
  BoxIcon,
  CartIcon,
  ChartIcon,
  GridIcon,
  HomeIcon,
  ReceiptIcon,
  ShieldIcon,
  SlidersIcon,
  SparkIcon,
  TruckIcon,
} from "@/components/ui/icons";
import {
  activeNavDestinationId,
  navDestinationsForRole,
  type HubNavDestination,
  type HubNavIcon,
} from "./destinations";
import { useHubSession } from "./useHubSession";

const NAV_ICONS: Record<HubNavIcon, typeof CartIcon> = {
  hub: HomeIcon,
  admin: ShieldIcon,
  counter: CartIcon,
  holds: ReceiptIcon,
  products: GridIcon,
  inventory: BoxIcon,
  reports: ChartIcon,
  delivery: TruckIcon,
  website: BasketIcon,
  settings: SlidersIcon,
  help: SparkIcon,
};

/** Website preview marker (D-024): plain href "/?via=hub" plus this flag. */
function markViaHub() {
  try {
    sessionStorage.setItem("cdm-via-hub", "1");
  } catch {
    // sessionStorage unavailable (private mode/blocked) — navigation still works.
  }
}

/**
 * Persistent hub navigation: a slim collapsible rail on md+ screens and a
 * fixed bottom bar on phones. Rendered by the inventory/counter layouts
 * (inner pages only — the hub home at /hub stays a calm tile page, D-014).
 * Destinations come from navDestinationsForRole, so cashiers see only
 * Counter + Holds and managers never see Settings. Colours use the existing
 * theme tokens from app/globals.css (bg-surface, text-text, border-line,
 * bg-accent …) — the active shop theme (data-theme) applies unchanged; the
 * theme itself is chosen in Settings (/team -> admin themes), not forked
 * here. No keyframe animation; reduced-motion is handled globally.
 */
export function HubNav({ medicineModule }: { medicineModule: boolean }) {
  const pathname = usePathname() ?? "";
  const { loading, role } = useHubSession();
  const [collapsed, setCollapsed] = useState(false);
  const [search, setSearch] = useState("");
  const [hash, setHash] = useState("");

  useEffect(() => {
    // Deferred a tick: setState in an effect body trips the lint rule here
    // (same pattern as HubTopBar's ?tab= read).
    const id = window.setTimeout(() => {
      setSearch(window.location.search);
      setHash(window.location.hash);
    }, 0);
    const onHashChange = () => setHash(window.location.hash);
    window.addEventListener("hashchange", onHashChange);
    return () => {
      window.clearTimeout(id);
      window.removeEventListener("hashchange", onHashChange);
    };
  }, [pathname]);

  // While the session probe is in flight, render the fixed-size shells with
  // no links: no flash of another role's screens, no layout shift.
  const destinations = loading ? [] : navDestinationsForRole(role, { medicineModule });
  const activeId = activeNavDestinationId(destinations, { pathname, search, hash });

  const railLink = (destination: HubNavDestination) => {
    const Icon = NAV_ICONS[destination.icon];
    const active = destination.id === activeId;
    const isWebsite = destination.id === "website";
    return (
      <Link
        key={destination.id}
        href={destination.href}
        onClick={isWebsite ? markViaHub : undefined}
        title={collapsed ? destination.label : undefined}
        aria-current={active ? "page" : undefined}
        className={`flex min-h-11 items-center gap-3 rounded-xl px-3 py-2 text-sm transition-opacity ${
          active
            ? "bg-accent font-semibold text-accent-text"
            : isWebsite
              ? "bg-accent/10 font-semibold text-text hover:bg-accent/20"
              : "text-text hover:bg-surface2"
        }`}
      >
        <Icon size={20} className="shrink-0" />
        <span className={collapsed ? "sr-only" : "min-w-0 flex-1 truncate"}>{destination.label}</span>
      </Link>
    );
  };

  return (
    <>
      {/* Desktop rail: fixed width per state (w-60 expanded, 4.5rem icons-only). */}
      <aside
        data-hub-nav="rail"
        aria-busy={loading || undefined}
        className={`sticky top-0 hidden h-dvh shrink-0 flex-col border-r border-line bg-surface md:flex ${
          collapsed ? "w-[4.5rem]" : "w-60"
        }`}
      >
        <div className="flex h-12 shrink-0 items-center gap-1 border-b border-line px-2">
          {collapsed ? null : (
            <span className="min-w-0 flex-1 truncate px-2 font-display text-sm font-bold text-text">Hub</span>
          )}
          <button
            type="button"
            onClick={() => setCollapsed((value) => !value)}
            aria-expanded={!collapsed}
            aria-label={collapsed ? "Expand navigation" : "Collapse navigation"}
            className="ml-auto inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-xl text-text hover:bg-surface2"
          >
            {collapsed ? <ArrowRightIcon size={16} /> : <ArrowLeftIcon size={16} />}
          </button>
        </div>
        <nav aria-label="Business sections" className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto p-2">
          {destinations.map(railLink)}
          {loading ? <span className="sr-only">Loading navigation…</span> : null}
        </nav>
        {collapsed ? null : (
          <p className="shrink-0 px-4 py-3 text-[11px] leading-snug text-muted">
            Jump anywhere with <kbd className="font-mono">Ctrl K</kbd>
          </p>
        )}
      </aside>

      {/* Phone bottom bar: fixed height, horizontally scrollable so every
          role-visible destination stays reachable without a second sheet. */}
      <nav
        aria-label="Business sections"
        aria-busy={loading || undefined}
        data-hub-nav="bottom"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] md:hidden"
      >
        <div className="no-scrollbar flex h-16 items-stretch gap-1 overflow-x-auto px-2 py-1.5">
          {destinations.map((destination) => {
            const Icon = NAV_ICONS[destination.icon];
            const active = destination.id === activeId;
            const isWebsite = destination.id === "website";
            return (
              <Link
                key={destination.id}
                href={destination.href}
                onClick={isWebsite ? markViaHub : undefined}
                aria-current={active ? "page" : undefined}
                className={`flex min-h-11 min-w-[4.25rem] flex-col items-center justify-center gap-0.5 rounded-xl px-2 text-[11px] transition-opacity ${
                  active
                    ? "bg-accent font-semibold text-accent-text"
                    : isWebsite
                      ? "bg-accent/10 font-semibold text-text hover:bg-accent/20"
                      : "text-text hover:bg-surface2"
                }`}
              >
                <Icon size={20} className="shrink-0" />
                <span className="max-w-full truncate">{destination.label}</span>
              </Link>
            );
          })}
          {loading ? <span className="sr-only">Loading navigation…</span> : null}
        </div>
      </nav>
    </>
  );
}
