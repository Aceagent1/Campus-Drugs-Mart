"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  ArrowRightIcon,
  BoxIcon,
  ChartIcon,
  ClipboardIcon,
  CloseIcon,
  GiftIcon,
  GridIcon,
  GuardIcon,
  HomeIcon,
  LockIcon,
  MegaphoneIcon,
  MenuIcon,
  PaletteIcon,
  PillIcon,
  PinIcon,
  ReceiptIcon,
  ShieldIcon,
  SlidersIcon,
  UsersIcon,
} from "@/components/ui/icons";
import { ThemeToggle } from "@/components/shop/theme-toggle";
import { cn } from "@/lib/cn";

export type AdminTab =
  | "overview"
  | "products"
  | "categories"
  | "orders"
  | "prescriptions"
  | "employees"
  | "hostels"
  | "settings"
  | "themes"
  | "reports"
  | "blocked"
  | "referrals"
  | "push"
  | "audit"
  | "account"
  | "security";

export const ADMIN_TAB_META: Record<
  AdminTab,
  { label: string; hint: string; icon: typeof HomeIcon; group: string }
> = {
  overview: {
    label: "Overview",
    hint: "Everything happening in the shop, at a glance.",
    icon: HomeIcon,
    group: "Pulse",
  },
  reports: {
    label: "Reports",
    hint: "Revenue, order flow and your best sellers.",
    icon: ChartIcon,
    group: "Pulse",
  },
  products: {
    label: "Products",
    hint: "Prices, MRP, stock and product photos.",
    icon: BoxIcon,
    group: "Store",
  },
  categories: {
    label: "Categories",
    hint: "The shelves customers browse in the shop.",
    icon: GridIcon,
    group: "Store",
  },
  orders: {
    label: "Orders",
    hint: "Accept, track and resolve every delivery.",
    icon: ReceiptIcon,
    group: "Fulfilment",
  },
  prescriptions: {
    label: "Prescriptions",
    hint: "Review prescription uploads before dispatch.",
    icon: PillIcon,
    group: "Fulfilment",
  },
  hostels: {
    label: "Hostels",
    hint: "Add hostels and set their handoff rules.",
    icon: PinIcon,
    group: "Fulfilment",
  },
  employees: {
    label: "Staff",
    hint: "Delivery partner accounts and access PINs.",
    icon: UsersIcon,
    group: "Fulfilment",
  },
  settings: {
    label: "Settings",
    hint: "Shop details, delivery window and payments.",
    icon: SlidersIcon,
    group: "System",
  },
  themes: {
    label: "Themes",
    hint: "Choose the storefront experience every visitor sees.",
    icon: PaletteIcon,
    group: "System",
  },
  referrals: {
    label: "Referrals",
    hint: "Codes, credit and completed referrals.",
    icon: GiftIcon,
    group: "Growth",
  },
  push: {
    label: "Push notifications",
    hint: "Send an update to every subscribed device.",
    icon: MegaphoneIcon,
    group: "Growth",
  },
  blocked: {
    label: "Blocked numbers",
    hint: "Numbers that cannot place new orders.",
    icon: LockIcon,
    group: "Growth",
  },
  audit: {
    label: "Audit log",
    hint: "The last 200 staff and admin actions.",
    icon: ClipboardIcon,
    group: "System",
  },
  account: {
    label: "My account",
    hint: "Change your login phone, password or recovery codes.",
    icon: GuardIcon,
    group: "System",
  },
  security: {
    label: "Security",
    hint: "Signed-in devices, idle timeout and recovery codes.",
    icon: ShieldIcon,
    group: "System",
  },
};

const GROUPS: { label: string; dot: string; tabs: AdminTab[] }[] = [
  { label: "Pulse", dot: "bg-mint", tabs: ["overview", "reports"] },
  { label: "Store", dot: "bg-violet", tabs: ["products", "categories"] },
  { label: "Fulfilment", dot: "bg-sky", tabs: ["orders", "prescriptions", "hostels", "employees"] },
  { label: "Growth", dot: "bg-violet", tabs: ["referrals", "push", "blocked"] },
  { label: "System", dot: "bg-muted", tabs: ["settings", "themes", "audit", "account", "security"] },
];

export function AdminShell({
  name,
  tab,
  onTab,
  children,
}: {
  name: string;
  tab: AdminTab;
  onTab: (tab: AdminTab) => void;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const [drawer, setDrawer] = useState(false);
  const meta = ADMIN_TAB_META[tab];

  useEffect(() => {
    setDrawer(false);
  }, [tab]);

  useEffect(() => {
    if (!drawer) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDrawer(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", onKey);
    };
  }, [drawer]);

  const signOut = async () => {
    await fetch("/api/admin/logout", { method: "POST" });
    router.push("/hub/admin/login");
    router.refresh();
  };

  const renderSidebar = (mobile: boolean) => (
    <div className="flex h-full flex-col bg-surface text-text">
      <div
        className={cn(
          "flex shrink-0 items-center border-b border-line/80",
          mobile ? "h-14 gap-2.5 px-3" : "h-16 gap-3 px-4",
        )}
      >
        <Image
          src="/brand/v4/logo-master.png"
          alt="Campus Drugs Mart"
          width={40}
          height={40}
          sizes="40px"
          className={cn("shrink-0 rounded-md object-contain", mobile ? "h-9 w-9" : "h-10 w-10")}
        />
        <div className="min-w-0 flex-1 leading-tight">
          <p
            className={cn(
              "truncate font-display font-bold tracking-tight text-text",
              mobile ? "text-[12px]" : "text-[13px]",
            )}
          >
            Campus Drugs Mart
          </p>
          <p
            className={cn(
              "font-bold uppercase tracking-[0.22em] text-muted",
              mobile ? "text-[8px]" : "text-[9px]",
            )}
          >
            Admin studio
          </p>
        </div>
        {mobile ? (
          <button
            type="button"
            onClick={() => setDrawer(false)}
            aria-label="Close admin menu"
            className="grid h-8 w-8 place-items-center rounded-lg border border-line bg-surface2 text-muted transition hover:border-accent/40 hover:text-text"
          >
            <CloseIcon size={14} />
          </button>
        ) : (
          <Link
            href="/"
            aria-label="View shop"
            title="View shop"
            className="grid h-9 w-9 place-items-center rounded-xl border border-line bg-surface2 text-muted transition hover:border-accent/40 hover:text-text"
          >
            <ArrowRightIcon size={14} />
          </Link>
        )}
      </div>

      <nav
        aria-label="Admin sections"
        className={cn(
          "flex-1 overflow-y-auto overscroll-contain",
          mobile ? "px-2 py-2.5" : "px-2.5 py-3",
        )}
        data-lenis-prevent
      >
        {GROUPS.map((group) => (
          <div key={group.label} className={cn("last:mb-0", mobile ? "mb-2" : "mb-2.5")}>
            <div
              className={cn(
                "flex items-center gap-2",
                mobile ? "px-2 pb-1 pt-0.5" : "px-2.5 pb-1.5 pt-0.5",
              )}
            >
              <span className={cn("h-1.5 w-1.5 rounded-full", group.dot)} />
              <p
                className={cn(
                  "font-bold uppercase tracking-[0.2em] text-muted",
                  mobile ? "text-[8px]" : "text-[9px]",
                )}
              >
                {group.label}
              </p>
              <span className="ml-auto font-mono text-[9px] tabular-nums text-muted">
                {String(group.tabs.length).padStart(2, "0")}
              </span>
            </div>
            <div className="space-y-0.5">
              {group.tabs.map((id) => {
                const item = ADMIN_TAB_META[id];
                const Icon = item.icon;
                const active = tab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => onTab(id)}
                    aria-current={active ? "page" : undefined}
                    title={item.hint}
                    className={cn(
                      "group flex w-full items-center text-left transition-colors",
                      mobile
                        ? "h-9 gap-2 rounded-lg px-2 text-[12px]"
                        : "h-9 gap-2.5 rounded-xl px-2.5 text-[13px]",
                      active
                        ? "bg-accent font-semibold text-accent-text shadow-[0_8px_20px_-14px_var(--accent)]"
                        : "text-muted hover:bg-surface2 hover:text-text",
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        "grid shrink-0 place-items-center border transition-colors",
                        mobile ? "h-5 w-5 rounded" : "h-6 w-6 rounded-md",
                        active
                          ? "border-accent-text/20 bg-accent-text/10 text-accent-text"
                          : "border-line bg-surface text-muted group-hover:border-accent/30 group-hover:text-text",
                      )}
                    >
                      <Icon size={mobile ? 11 : 13} />
                    </span>
                    <span className="truncate">{item.label}</span>
                    {id === "themes" ? (
                      <span
                        className={cn(
                          "ml-auto rounded-full border px-1.5 py-px text-[8px] font-bold uppercase tracking-wide",
                          active
                            ? "border-accent-text/20 bg-accent-text/10 text-accent-text"
                            : "border-accent/30 bg-accent/10 text-accent",
                        )}
                      >
                        New
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {mobile ? (
        <div className="shrink-0 border-t border-line/80 p-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom))]">
          <div className="mb-2 flex items-center gap-2 rounded-lg border border-line bg-surface2/60 p-2">
            <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-surface text-muted">
              <GuardIcon size={13} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[11px] font-semibold text-text">{name}</p>
              <p className="text-[9px] text-muted">Signed in as admin</p>
            </div>
            <Link
              href="/"
              className="rounded-md border border-line bg-surface px-1.5 py-0.5 text-[9px] font-semibold text-muted transition hover:border-accent/40 hover:text-text"
            >
              Shop
            </Link>
          </div>
          <button
            type="button"
            onClick={() => void signOut()}
            className="flex h-10 w-full items-center justify-center rounded-lg border border-line bg-surface text-[11px] font-semibold text-muted transition hover:border-coral/40 hover:bg-coral/10 hover:text-coral"
          >
            Sign out
          </button>
        </div>
      ) : null}
    </div>
  );

  return (
    <div className="admin-shell min-h-dvh bg-bg text-text">
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-[17rem] border-r border-line/80 bg-surface shadow-[1px_0_0_var(--line)] lg:block">
        {renderSidebar(false)}
      </aside>

      {drawer ? (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button
            type="button"
            aria-label="Close admin menu"
            onClick={() => setDrawer(false)}
            className="absolute inset-0 bg-black/60 backdrop-blur-sm"
          />
          <aside
            role="dialog"
            aria-modal="true"
            aria-label="Admin menu"
            data-lenis-prevent
            className="absolute inset-y-0 left-0 w-[280px] max-w-[86vw] overflow-hidden border-r border-line bg-surface pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)] shadow-[var(--shadow)]"
          >
            {renderSidebar(true)}
          </aside>
        </div>
      ) : null}

      <div className="lg:pl-[17rem]">
        <header className="sticky top-0 z-30 border-b border-line/80 bg-surface/90 pt-[env(safe-area-inset-top)] backdrop-blur-xl">
          <div className="flex h-12 items-center gap-1.5 px-2.5 sm:h-16 sm:gap-2 sm:px-5">
            <button
              type="button"
              aria-label="Open admin menu"
              aria-expanded={drawer}
              onClick={() => setDrawer(true)}
              className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-line bg-surface2 text-text transition hover:border-accent/40 sm:h-11 sm:w-11 sm:rounded-xl lg:hidden"
            >
              <MenuIcon size={18} className="h-4 w-4 sm:h-[18px] sm:w-[18px]" />
            </button>

            <div className="flex min-w-0 flex-1 items-center gap-1.5 text-[10px] text-muted sm:text-[11px]">
              <span className="hidden font-semibold uppercase tracking-[0.18em] sm:inline">Admin</span>
              <span className="hidden text-muted/50 sm:inline">/</span>
              <span className="hidden font-medium sm:inline">{meta.group}</span>
              <span className="hidden text-muted/50 sm:inline">/</span>
              <span className="truncate font-semibold text-text">{meta.label}</span>
            </div>

            <div className="flex shrink-0 items-center gap-1 sm:gap-2">
              <ThemeToggle />
              <span className="hidden items-center gap-1.5 rounded-full border border-mint/30 bg-mint/10 px-2.5 py-1 text-[10px] font-semibold text-mint sm:flex">
                <span className="h-1.5 w-1.5 rounded-full bg-mint live-dot" /> Live shop
              </span>
              <Link
                href="/"
                className="hidden items-center gap-1 rounded-lg border border-line bg-surface2 px-2.5 py-1.5 text-[11px] font-semibold text-muted transition hover:border-accent/40 hover:text-text sm:flex"
              >
                View shop <ArrowRightIcon size={11} />
              </Link>
              <span className="hidden max-w-[10rem] items-center gap-1.5 rounded-full border border-line bg-surface2 px-2.5 py-1 text-[10px] font-medium text-muted md:flex">
                <GuardIcon size={11} /> <span className="truncate">{name}</span>
              </span>
              <button
                type="button"
                onClick={() => void signOut()}
                className="h-8 rounded-lg px-2 text-[10px] font-semibold text-muted transition hover:bg-coral/10 hover:text-coral sm:h-10 sm:rounded-xl sm:px-2.5 sm:text-[11px]"
              >
                Sign out
              </button>
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-6xl px-3 pb-16 pt-3.5 sm:px-6 sm:pb-16 sm:pt-8">
          <div className="mb-3.5 flex flex-wrap items-end justify-between gap-2 sm:mb-6 sm:gap-3">
            <div className="min-w-0">
              <p className="mb-1 flex items-center gap-1.5 text-[8px] font-bold uppercase tracking-[0.22em] text-muted sm:mb-1.5 sm:text-[9px]">
                <span
                  className={cn(
                    "h-1.5 w-1.5 rounded-full",
                    GROUPS.find((group) => group.label === meta.group)?.dot ?? "bg-muted",
                  )}
                />
                {meta.group}
              </p>
              <h1 className="font-display text-xl font-bold tracking-tight text-text sm:text-3xl">
                {meta.label}
              </h1>
              <p className="mt-0.5 line-clamp-1 max-w-xl text-[11px] leading-snug text-muted sm:mt-1 sm:line-clamp-none sm:text-sm">
                {meta.hint}
              </p>
            </div>
            <span className="hidden items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1 text-[10px] font-semibold text-muted sm:flex">
              <span className="h-1.5 w-1.5 rounded-full bg-mint live-dot" /> Live shop
            </span>
          </div>
          {children}
        </main>
      </div>
    </div>
  );
}
