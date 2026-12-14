"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useShop } from "@/components/customer/store";
import { useFavorites } from "@/components/customer/favorites-store";
import {
  BoxIcon,
  CartIcon,
  CloseIcon,
  DownloadIcon,
  FlameIcon,
  GiftIcon,
  GridIcon,
  HeartIcon,
  HomeIcon,
  MegaphoneIcon,
  MenuIcon,
  PhoneIcon,
  SlidersIcon,
  UserIcon,
} from "@/components/ui/icons";
import { SearchSuggest } from "./search-suggest";
import { ThemeToggle } from "./theme-toggle";
import { InstallPopup } from "@/components/pwa/install-popup";
import { cn } from "@/lib/cn";
import { deliveryWindowLabel, resolveDeliveryWindow } from "@/lib/domain/delivery-window";
import { formatPaise } from "@/lib/money";
import type { Settings } from "@/types";

type ShopSettings = Pick<
  Settings,
  | "shopName"
  | "tagline"
  | "address"
  | "announcement"
  | "announcementStartAt"
  | "announcementEndAt"
  | "hoursLabel"
  | "deliveryStartHour"
  | "deliveryEndHour"
  | "phone"
  | "orderingOpen"
  | "maintenanceMode"
  | "deliveryFee"
  | "codEnabled"
>;

/**
 * The dismissal key includes a fingerprint of the announcement text, so a new
 * or edited announcement appears again in the same browser session.
 */
function announcementStorageKey(text: string): string {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `cdm-announcement-dismissed:${(hash >>> 0).toString(36)}`;
}

export function ShopShell({
  settings,
  children,
}: {
  settings: ShopSettings;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const { cartCount, hydrated, rememberSearch } = useShop();
  const favorites = useFavorites();
  const [drawer, setDrawer] = useState(false);
  const [query, setQuery] = useState("");
  const announcement = settings.announcement?.trim() ?? "";
  // Footer hours come from the owner's hours label when it is a real label;
  // a blank or legacy around-the-clock label is replaced with the label
  // derived from the real delivery window, in every adapter (mock/Postgres).
  const rawHoursLabel = settings.hoursLabel?.trim() ?? "";
  const footerHoursLabel =
    !rawHoursLabel || /^open\s+24\s*\/\s*7$/i.test(rawHoursLabel)
      ? `Delivery ${deliveryWindowLabel(resolveDeliveryWindow(settings))}`
      : rawHoursLabel;
  const [announcementDismissed, setAnnouncementDismissed] = useState(false);

  useEffect(() => setDrawer(false), [pathname]);

  useEffect(() => {
    if (!announcement) {
      setAnnouncementDismissed(false);
      return;
    }
    try {
      setAnnouncementDismissed(
        window.sessionStorage.getItem(announcementStorageKey(announcement)) === "1",
      );
    } catch {
      setAnnouncementDismissed(false);
    }
  }, [announcement]);

  const dismissAnnouncement = () => {
    setAnnouncementDismissed(true);
    try {
      window.sessionStorage.setItem(announcementStorageKey(announcement), "1");
    } catch {
      // Storage can be unavailable; the banner still hides for this view.
    }
  };

  const announcementStart = settings.announcementStartAt?.trim() ?? "";
  const announcementEnd = settings.announcementEndAt?.trim() ?? "";
  const [withinAnnouncementWindow, setWithinAnnouncementWindow] = useState(false);

  useEffect(() => {
    const nowMs = Date.now();
    const startMs = announcementStart ? Date.parse(announcementStart) : NaN;
    const endMs = announcementEnd ? Date.parse(announcementEnd) : NaN;
    setWithinAnnouncementWindow(
      (Number.isNaN(startMs) || nowMs >= startMs) && (Number.isNaN(endMs) || nowMs <= endMs),
    );
  }, [announcementStart, announcementEnd]);

  const showAnnouncement =
    announcement.length > 0 && !announcementDismissed && withinAnnouncementWindow;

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

  const nav = [
    { href: "/", label: "Home", icon: HomeIcon },
    { href: "/shop", label: "All products", icon: GridIcon },
    { href: "/bestsellers", label: "Bestsellers", icon: FlameIcon },
    { href: "/cart", label: "Cart", icon: CartIcon },
    { href: "/orders", label: "My orders", icon: BoxIcon },
    { href: "/account", label: "My account", icon: UserIcon },
    { href: "/saved", label: "Saved items", icon: HeartIcon },
    { href: "/refer", label: "Refer & earn", icon: GiftIcon },
    // Browser only: pointless inside the installed app.
    { href: "/download", label: "Download app", icon: DownloadIcon, browserOnly: true },
    // Settings & privacy sits last, right below Download app, as the quiet
    // end-of-menu hub (its page also carries the discreet Team access links).
    { href: "/settings/privacy", label: "Settings & privacy", icon: SlidersIcon },
  ];

  const iconTileClass = (active: boolean): string =>
    active ? "bg-accent/10 text-accent" : "bg-surface2 text-muted";

  const isActive = (href: string) => {
    if (href === "/") return pathname === "/";
    // Category pages still belong to the "All products" section.
    if (href === "/shop") return pathname === "/shop" || pathname.startsWith("/category/");
    return pathname.startsWith(href);
  };

  const submitSearch = (term: string) => {
    const clean = term.trim();
    if (!clean) return;
    rememberSearch(clean);
    router.push(`/shop?q=${encodeURIComponent(clean)}`);
  };

  const sidebar = (
    <div data-lenis-prevent className="flex h-full flex-col overflow-y-auto overscroll-contain">
      <div className="flex items-center gap-2 px-4 py-4">
        <Link href="/" className="flex min-w-0 flex-1 items-center gap-2.5">
          <Image
            src="/brand/v4/logo-master.png"
            alt={settings.shopName}
            width={44}
            height={44}
            sizes="44px"
            className="h-11 w-11 shrink-0 object-contain"
          />
          <span className="min-w-0 leading-tight">
            <span className="block truncate font-display text-sm font-bold tracking-tight">
              {settings.shopName}
            </span>
            <span
              className="block line-clamp-2 break-words text-[10px] text-muted"
              title={settings.tagline || undefined}
            >
              {settings.tagline || "Sandip University"}
            </span>
          </span>
        </Link>
        <button
          type="button"
          onClick={() => setDrawer(false)}
          aria-label="Close menu"
          className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-muted transition hover:bg-surface2 hover:text-text active:scale-95"
        >
          <CloseIcon size={16} />
        </button>
      </div>

      <nav aria-label="Shop" className="flex flex-col gap-1 p-3">
        <p className="px-3 py-2 text-[10px] font-semibold uppercase tracking-[0.18em] text-muted">Shop</p>
        {nav.map((item) => (
          <Link
            key={item.href}
            href={item.href}
            aria-current={isActive(item.href) ? "page" : undefined}
            className={cn(
              "flex min-h-11 items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition",
              isActive(item.href)
                ? "bg-surface2 font-semibold text-text"
                : "text-muted hover:bg-surface2 hover:text-text",
              item.browserOnly && "browser-only",
            )}
          >
            <span
              aria-hidden="true"
              className={cn(
                "grid h-8 w-8 shrink-0 place-items-center rounded-xl transition",
                iconTileClass(isActive(item.href)),
              )}
            >
              <item.icon size={17} />
            </span>
            {item.label}
            {item.href === "/cart" && hydrated && cartCount > 0 ? (
              <span className="ml-auto rounded-full bg-accent px-2 py-0.5 font-mono text-[10px] text-accent-text">
                {cartCount}
              </span>
            ) : null}
            {item.href === "/saved" && hydrated && favorites.length > 0 ? (
              <span className="ml-auto rounded-full bg-surface2 px-2 py-0.5 font-mono text-[10px] text-muted">
                {favorites.length}
              </span>
            ) : null}
          </Link>
        ))}
      </nav>

      <div className="mt-auto border-t border-line/60 px-4 pt-3 pb-4 text-[11px] leading-relaxed text-muted">
        <p className="flex min-w-0 items-baseline gap-1.5">
          <span className="truncate font-medium text-text">{settings.shopName}</span>
          <span className="truncate">· {footerHoursLabel}</span>
        </p>
        {settings.phone ? (
          <a
            href={`tel:${settings.phone}`}
            className="mt-0.5 inline-flex min-h-9 items-center gap-1.5 rounded-lg text-muted transition hover:text-text active:scale-95"
          >
            <PhoneIcon size={12} /> {settings.phone}
          </a>
        ) : null}
        <p className="mt-0.5">
          {!settings.orderingOpen
            ? "Ordering paused"
            : `${formatPaise(settings.deliveryFee)} flat delivery to every hostel.`}
        </p>
        <nav aria-label="Legal" className="mt-1 flex flex-wrap items-center gap-x-3">
          {[
            { href: "/privacy", label: "Privacy" },
            { href: "/terms", label: "Terms" },
            { href: "/refund-cancellation", label: "No refund & cancellation" },
          ].map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="inline-flex min-h-11 items-center text-[11px] text-muted transition hover:text-text active:scale-95"
            >
              {item.label}
            </Link>
          ))}
        </nav>
      </div>
    </div>
  );

  return (
    <div className="min-h-dvh bg-bg">
      {/* Drawer — opened from the menu button on every screen size. */}
      {drawer ? (
        <div
          id="shop-menu"
          className="fixed inset-0 z-50"
          role="dialog"
          aria-modal="true"
          aria-label="Shop menu"
        >
          <button
            type="button"
            aria-label="Close menu"
            onClick={() => setDrawer(false)}
            className="absolute inset-0 bg-black/70 backdrop-blur-[2px]"
          />
          <aside
            data-lenis-prevent
            className="absolute inset-y-0 left-0 w-[280px] max-w-[85vw] overflow-y-auto rounded-r-2xl bg-surface/90 pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)] shadow-2xl backdrop-blur-2xl"
          >
            {sidebar}
          </aside>
        </div>
      ) : null}

      <div>
        <header className="sticky top-0 z-30 border-b border-line/60 bg-bg/80 pt-[env(safe-area-inset-top)] backdrop-blur-xl sm:border-0 sm:shadow-[0_8px_24px_-18px_rgba(0,0,0,0.45)]">
          <div className="mx-auto flex h-13 max-w-6xl items-center gap-1.5 px-2.5 sm:h-14 sm:gap-2 sm:px-5">
            <button
              type="button"
              id="options-button"
              onClick={() => setDrawer(true)}
              aria-label="Open menu"
              aria-expanded={drawer}
              aria-controls="shop-menu"
              className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-surface2 text-text transition hover:brightness-110 active:scale-95 sm:rounded-xl"
            >
              <MenuIcon size={18} />
            </button>

            <SearchSuggest
              value={query}
              onChange={setQuery}
              onSubmit={submitSearch}
              onSelect={() => {
                if (query.trim()) rememberSearch(query.trim());
              }}
              placeholder="Search snacks, skincare…"
              ariaLabel="Search products"
              className="min-w-0 flex-1"
              formClassName="transition focus-within:border-accent/50"
            />

            <button
              type="button"
              id="cart-button"
              onClick={() => router.push("/cart")}
              className="relative grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-accent text-accent-text transition hover:brightness-110 active:scale-95 sm:flex sm:w-auto sm:gap-1.5 sm:rounded-xl sm:px-3"
              aria-label={`Open cart, ${hydrated ? cartCount : 0} items`}
            >
              <CartIcon size={17} />
              <span className="hidden font-mono text-xs sm:inline">{hydrated ? cartCount : 0}</span>
              {hydrated && cartCount > 0 ? (
                <span className="absolute -right-1 -top-1 grid h-4 min-w-4 place-items-center rounded-full bg-text px-1 font-mono text-[9px] font-bold text-bg sm:hidden">
                  {cartCount}
                </span>
              ) : null}
            </button>

            <ThemeToggle compact />
          </div>
        </header>

        {showAnnouncement ? (
          <aside aria-label="Shop announcement" className="border-b border-line/60 bg-accent/10">
            <div className="mx-auto flex max-w-6xl items-start gap-2 px-3 py-1.5 sm:items-center sm:px-5 sm:py-2">
              <MegaphoneIcon
                size={14}
                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent sm:mt-0"
              />
              <p
                className="line-clamp-2 min-w-0 flex-1 break-words text-[11px] font-medium leading-snug text-text sm:text-xs"
                title={announcement}
              >
                {announcement}
              </p>
              <button
                type="button"
                onClick={dismissAnnouncement}
                aria-label="Dismiss announcement"
                title="Dismiss announcement"
                className="-my-1 grid h-8 w-8 shrink-0 place-items-center rounded-lg text-muted transition hover:bg-surface2 hover:text-text active:scale-95"
              >
                <CloseIcon size={14} />
              </button>
            </div>
          </aside>
        ) : null}

        {!settings.orderingOpen || settings.maintenanceMode ? (
          <div className="bg-accent/10 px-4 py-2 text-center text-xs">
            Ordering is paused right now. You can still browse.
          </div>
        ) : null}

        <main
          id="main"
          className="mx-auto w-full max-w-6xl px-3 pt-3 pb-[calc(var(--bottom-nav-h)_+_1.5rem)] sm:px-5 sm:pt-4 lg:pb-12"
        >
          {children}
        </main>

        <nav
          aria-label="Primary"
          className="fixed inset-x-0 bottom-0 z-30 border-t border-line/70 bg-surface/85 pb-[env(safe-area-inset-bottom)] shadow-[0_-8px_24px_-18px_rgba(0,0,0,0.5)] backdrop-blur-xl lg:hidden"
        >
          <div className="mx-auto flex h-16 max-w-lg items-stretch px-1">
            {[
              { href: "/", label: "Home", icon: HomeIcon },
              { href: "/shop", label: "Shop", icon: GridIcon },
              { href: "/cart", label: "Cart", icon: CartIcon },
              { href: "/orders", label: "Orders", icon: BoxIcon },
              { href: "/account", label: "Account", icon: UserIcon },
            ].map((item) => {
              const active = isActive(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className="relative flex flex-1 flex-col items-center justify-center gap-1 transition active:scale-95"
                >
                  <span
                    className={cn(
                      "relative grid h-7 w-12 place-items-center rounded-full transition-colors",
                      active ? "bg-accent/12 text-accent" : "text-muted",
                    )}
                  >
                    {item.href === "/" ? (
                      <Image
                        src="/brand/v4/logo-master.png"
                        alt=""
                        width={20}
                        height={20}
                        sizes="20px"
                        className="h-5 w-5 object-contain"
                      />
                    ) : (
                      <item.icon size={18} />
                    )}
                    {item.href === "/cart" && hydrated && cartCount > 0 ? (
                      <span className="absolute -right-0.5 -top-1 grid h-4 min-w-4 place-items-center rounded-full bg-accent px-1 font-mono text-[9px] font-bold text-accent-text">
                        {cartCount > 9 ? "9+" : cartCount}
                      </span>
                    ) : null}
                  </span>
                  <span
                    className={cn(
                      "text-[10px] leading-none",
                      active ? "font-semibold text-accent" : "font-medium text-muted",
                    )}
                  >
                    {item.label}
                  </span>
                </Link>
              );
            })}
          </div>
        </nav>
      </div>

      <InstallPopup deliveryFeePaise={settings.deliveryFee} />
    </div>
  );
}
