import Image from "next/image";
import Link from "next/link";
import { getRepositories } from "@/lib/adapters";
import { HeroShowcase } from "@/components/shop/hero-showcase";
import { ProductGrid } from "@/components/customer/product-grid";
import { RecentlyViewed } from "@/components/customer/recently-viewed";
import { Reveal } from "@/components/motion/reveal";
import {
  ArrowRightIcon,
  CATEGORY_GLYPHS,
  CheckIcon,
  PhoneIcon,
  PinIcon,
  ShieldIcon,
  SparkIcon,
  TruckIcon,
} from "@/components/ui/icons";
import { deliveryWindowLabel, resolveDeliveryWindow } from "@/lib/domain/delivery-window";
import { whatsappHref } from "@/lib/domain/legal";
import { resolveStorefrontCopy } from "@/lib/domain/storefront-copy";
import { discountPercent, formatPaise } from "@/lib/money";

export const dynamic = "force-dynamic";

/** Student-first aisle order. Unknown categories keep their original order at the end. */
const CATEGORY_ORDER = [
  "snacks-drinks",
  "skincare",
  "personal-care",
  "daily-needs",
  "health-wellness",
  "medicines-otc",
] as const;

const CATEGORY_RANK = new Map<string, number>(
  CATEGORY_ORDER.map((slug, index): [string, number] => [slug, index]),
);

/** Single-line mobile rail labels; desktop keeps the full category name. */
const SHORT_CATEGORY_LABELS: Record<string, string> = {
  "snacks-drinks": "Snacks",
  "daily-needs": "Daily",
  skincare: "Skin",
  "medicines-otc": "Meds",
  "health-wellness": "Health",
  "personal-care": "Care",
};

function WhatsAppIcon({ size = 18, className }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <path d="M12 3.5a8.5 8.5 0 0 0-7.4 12.8L3.5 20.5l4.3-1.1A8.5 8.5 0 1 0 12 3.5Z" />
      <path d="M9 8.6c.2-.4.4-.4.6-.4h.5c.2 0 .3.1.4.3l.7 1.7c.1.2 0 .4-.1.5l-.4.5a6 6 0 0 0 1.8 1.8l.5-.4c.1-.1.3-.2.5-.1l1.7.7c.2.1.3.2.3.4v.5c0 .2-.1.4-.4.6-2.6 1-6.9-3.3-5.9-5.9Z" />
    </svg>
  );
}

export default async function HomePage() {
  const repos = getRepositories();
  const [products, settings, categories, hostels] = await Promise.all([
    repos.listProducts(),
    repos.getSettings(),
    repos.listCategories(),
    repos.listHostels(),
  ]);

  const inStock = products.filter((product) => product.inStock && product.stockQty > 0);
  const bestsellers = inStock
    .filter((product) => product.isBestseller)
    .sort((a, b) => (b.salesCount ?? 0) - (a.salesCount ?? 0))
    .slice(0, 12);
  const offers = [...inStock]
    .filter((product) => discountPercent(product.price, product.mrp) > 0)
    .sort((a, b) => discountPercent(b.price, b.mrp) - discountPercent(a.price, a.mrp))
    .slice(0, 12);
  const heroProductIds = Array.isArray(settings.heroProductIds) ? settings.heroProductIds : [];
  const curatedHero =
    heroProductIds.length >= 16 && heroProductIds.length <= 20
      ? heroProductIds.flatMap((id) => {
          const product = products.find((item) => item.id === id);
          return product && !product.archived ? [product] : [];
        })
      : [];
  // The hero is a 2x2 grid. If archiving or deleting products shrank the
  // curated pool below four, fall back instead of rendering a half-empty grid.
  const showcase =
    curatedHero.length >= 4 ? curatedHero : offers.length >= 4 ? offers : inStock.slice(0, 8);
  const recentFallback = inStock.slice(0, 6);
  const windowLabel = deliveryWindowLabel(resolveDeliveryWindow(settings));
  const copy = resolveStorefrontCopy(settings);
  const paused = !settings.orderingOpen || settings.maintenanceMode;
  const shopLabel = settings.shopName?.trim() || "Campus Drugs Mart";
  const homeWhatsAppHref = whatsappHref(
    settings.whatsapp?.trim() || settings.phone?.trim() || "",
    "Hello Campus Drugs Mart, I need help with an order.",
  );
  const orderedCategories = [...categories].sort(
    (a, b) =>
      (CATEGORY_RANK.get(a.slug) ?? CATEGORY_ORDER.length) -
      (CATEGORY_RANK.get(b.slug) ?? CATEGORY_ORDER.length),
  );

  return (
    <div className="flex flex-col gap-4 pb-4">
      {/* Compact top block: search/options live in the header, then hero + trust strip. */}
      <section aria-label="Welcome" className="flex flex-col gap-2.5 sm:gap-3">
        <Reveal className="relative overflow-hidden rounded-2xl bg-surface sm:rounded-3xl">
          <div className="flex items-stretch gap-2 p-2.5 sm:flex-row sm:items-center sm:gap-0 sm:p-5 lg:gap-0 lg:p-6">
            <div className="flex min-w-0 flex-1 flex-col justify-center">
              <div className="flex flex-wrap items-center gap-1 sm:gap-2">
                <span className="inline-flex items-center gap-1 sm:gap-1.5">
                  <span className="grid h-6 w-6 shrink-0 place-items-center sm:h-7 sm:w-7">
                    <Image
                      src="/brand/v4/logo-master.png"
                      alt=""
                      width={40}
                      height={40}
                      sizes="24px"
                      className="h-full w-full object-contain"
                    />
                  </span>
                  <span className="hidden rounded-full bg-bg px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.16em] text-muted sm:inline-flex">
                    Sandip University
                  </span>
                </span>
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 font-mono text-[8px] uppercase tracking-[0.06em] sm:gap-1.5 sm:px-2.5 sm:py-1 sm:text-[10px] sm:tracking-[0.12em] ${
                    paused ? "bg-amber/10 text-amber" : "bg-mint/10 text-mint"
                  }`}
                >
                  <span
                    className={`h-1 w-1 rounded-full sm:h-1.5 sm:w-1.5 ${paused ? "bg-amber" : "bg-mint"}`}
                  />
                  {paused ? "Paused" : windowLabel}
                </span>
              </div>
              <h1 className="mt-1 max-w-lg text-balance font-display text-[19px] font-bold leading-[1.02] tracking-[-0.03em] sm:mt-2 sm:text-4xl sm:leading-[0.98] sm:tracking-[-0.04em] lg:text-5xl">
                {copy.heroTitle} <span className="text-accent">{copy.heroAccent}</span>
              </h1>
              <p className="mt-0.5 line-clamp-2 max-w-md text-[10px] leading-snug text-muted sm:mt-2.5 sm:line-clamp-none sm:text-base sm:leading-relaxed">
                {copy.heroSubtitle}
              </p>
              <div className="mt-1.5 flex items-center gap-1.5 sm:mt-4 sm:gap-2">
                <Link
                  href="/shop"
                  className="inline-flex h-9 min-w-0 flex-[1.4] items-center justify-center gap-1 rounded-lg bg-accent px-1.5 text-[10px] font-semibold text-accent-text shadow-md shadow-accent/20 transition hover:-translate-y-0.5 hover:brightness-110 active:scale-[0.98] sm:h-12 sm:flex-none sm:gap-2 sm:rounded-2xl sm:px-6 sm:text-base sm:shadow-lg"
                >
                  <span className="truncate">{copy.heroPrimaryCta}</span>
                  <ArrowRightIcon
                    size={18}
                    className="h-3 w-3 shrink-0 max-[380px]:hidden sm:h-[18px] sm:w-[18px]"
                  />
                </Link>
                <a
                  href={`tel:${settings.phone}`}
                  className="inline-flex h-9 min-w-0 flex-1 items-center justify-center gap-1 rounded-lg border border-line bg-bg px-1.5 text-[10px] font-semibold text-text transition hover:-translate-y-0.5 hover:bg-surface2 active:scale-[0.98] sm:h-12 sm:flex-none sm:gap-2 sm:rounded-2xl sm:px-5 sm:text-base"
                >
                  <PhoneIcon
                    size={18}
                    className="h-3 w-3 shrink-0 max-[380px]:hidden sm:h-[18px] sm:w-[18px]"
                  />
                  <span className="truncate">{copy.heroSecondaryCta}</span>
                </a>
              </div>
              <p className="mt-1.5 flex flex-wrap items-center gap-1 text-[9px] font-medium text-muted sm:mt-3 sm:gap-1.5 sm:text-xs">
                <span className="inline-flex items-center gap-0.5 rounded-full bg-bg px-1 py-0.5 sm:gap-1 sm:px-2.5 sm:py-1">
                  <PinIcon size={13} className="h-2.5 w-2.5 sm:h-[13px] sm:w-[13px]" />{" "}
                  {hostels.length} hostel{hostels.length === 1 ? "" : "s"}
                </span>
                <span className="inline-flex items-center gap-0.5 rounded-full bg-bg px-1 py-0.5 sm:gap-1 sm:px-2.5 sm:py-1">
                  <TruckIcon size={13} className="h-2.5 w-2.5 sm:h-[13px] sm:w-[13px]" />{" "}
                  {formatPaise(settings.deliveryFee)} flat
                </span>
                {homeWhatsAppHref ? (
                  <a
                    href={homeWhatsAppHref}
                    target="_blank"
                    rel="noreferrer"
                    aria-label={`Message ${shopLabel} on WhatsApp`}
                    className="inline-flex min-h-6 items-center gap-0.5 rounded-full bg-bg px-2 py-0.5 font-semibold text-text transition hover:bg-surface2 active:scale-[0.98] sm:gap-1 sm:px-2.5 sm:py-1"
                  >
                    <WhatsAppIcon size={13} className="h-3 w-3 sm:h-[13px] sm:w-[13px]" />
                    WhatsApp us
                  </a>
                ) : null}
              </p>
            </div>
            <div className="w-[38%] max-w-[140px] shrink-0 self-stretch sm:h-[320px] sm:w-[320px] sm:max-w-none sm:self-center lg:h-[420px] lg:w-[420px]">
              <HeroShowcase products={showcase} />
            </div>
          </div>
        </Reveal>
      </section>

      {/* Categories */}
      <Reveal className="flex flex-col gap-2 sm:gap-3">
        <div className="flex items-end justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-display text-base font-bold leading-tight tracking-tight sm:text-xl">
              {copy.categoriesTitle}
            </h2>
            <p className="text-[11px] text-muted sm:text-xs">{copy.categoriesSubtitle}</p>
          </div>
          <Link
            href="/shop"
            className="group inline-flex shrink-0 items-center gap-1 pb-0.5 text-[11px] font-semibold text-accent transition active:scale-95 sm:text-xs"
          >
            See all
            <ArrowRightIcon size={13} className="h-3 w-3 transition group-hover:translate-x-0.5 sm:h-[13px] sm:w-[13px]" />
          </Link>
        </div>
        <div className="-mx-3 flex snap-x snap-mandatory gap-2 overflow-x-auto px-3 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:mx-0 sm:grid sm:grid-cols-3 sm:gap-2.5 sm:overflow-visible sm:px-0 sm:pb-0 sm:[scroll-snap-type:none]">
          {orderedCategories.map((category) => {
            const Icon = CATEGORY_GLYPHS[category.slug] ?? SparkIcon;
            const count = products.filter((p) => p.categoryId === category.id).length;
            const shortLabel =
              SHORT_CATEGORY_LABELS[category.slug] ??
              category.name.trim().split(/\s+/)[0] ??
              category.name;
            return (
              <Link
                key={category.id}
                href={`/category/${category.slug}`}
                className="group relative flex h-[6.75rem] min-w-[4.75rem] max-w-[4.75rem] shrink-0 snap-start flex-col items-center gap-1.5 overflow-hidden rounded-2xl bg-surface px-2 py-3 text-center transition duration-200 hover:bg-surface2/60 active:scale-[0.98] sm:h-auto sm:min-h-[7rem] sm:min-w-0 sm:max-w-none sm:[scroll-snap-align:none] sm:items-stretch sm:justify-between sm:gap-0 sm:p-4 sm:text-left"
              >
                <span className="relative grid h-10 w-10 shrink-0 place-items-center rounded-full bg-accent/10 text-accent sm:h-10 sm:w-10 sm:rounded-xl">
                  <Icon size={19} className="h-[19px] w-[19px]" />
                </span>
                <span className="relative flex w-full min-w-0 flex-1 flex-col items-center sm:mt-3 sm:block">
                  <span className="block w-full truncate text-[11px] font-semibold leading-tight sm:hidden">
                    {shortLabel}
                  </span>
                  <span className="hidden line-clamp-2 font-display text-[11px] font-semibold leading-tight sm:block sm:min-h-0 sm:text-sm sm:leading-snug">
                    {category.name}
                  </span>
                  <span className="mt-0.5 hidden truncate text-[11px] text-muted sm:block">{category.blurb}</span>
                  <span className="mt-auto block w-full text-[9px] font-semibold uppercase tracking-[0.1em] text-muted sm:mt-1 sm:text-[10px] sm:tracking-[0.14em]">
                    {count > 0 ? `${count} ${count === 1 ? "product" : "products"}` : "Coming soon"}
                  </span>
                </span>
              </Link>
            );
          })}
        </div>
      </Reveal>

      <RecentlyViewed fallback={recentFallback} title={copy.recentlyViewedTitle} />

      {/* Deals */}
      {offers.length > 0 ? (
        <Reveal className="flex flex-col gap-2 sm:gap-3">
          <div className="flex items-end justify-between gap-2">
            <div className="min-w-0">
              <h2 className="font-display text-base font-bold leading-tight tracking-tight sm:text-xl">
                {copy.dealsTitle}
              </h2>
              <p className="text-[11px] text-muted sm:text-xs">Good prices, while stock lasts</p>
            </div>
            <Link
              href="/offers"
              className="group inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-accent transition active:scale-95 sm:text-xs"
            >
              See all
              <ArrowRightIcon
                size={13}
                className="h-3 w-3 transition group-hover:translate-x-0.5 sm:h-[13px] sm:w-[13px]"
              />
            </Link>
          </div>
          <ProductGrid products={offers} className="gap-x-2 gap-y-3 sm:gap-x-3 sm:gap-y-4" />
        </Reveal>
      ) : null}

      {/* Bestsellers */}
      {bestsellers.length > 0 ? (
        <Reveal className="flex flex-col gap-2 sm:gap-3">
          <div className="flex items-end justify-between gap-2">
            <div className="min-w-0">
              <h2 className="font-display text-base font-bold leading-tight tracking-tight sm:text-xl">
                {copy.bestsellersTitle}
              </h2>
              <p className="text-[11px] text-muted sm:text-xs">What the hostels order most</p>
            </div>
            <Link
              href="/bestsellers"
              className="group inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-accent transition active:scale-95 sm:text-xs"
            >
              See all
              <ArrowRightIcon
                size={13}
                className="h-3 w-3 transition group-hover:translate-x-0.5 sm:h-[13px] sm:w-[13px]"
              />
            </Link>
          </div>
          <ProductGrid products={bestsellers} className="gap-x-2 gap-y-3 sm:gap-x-3 sm:gap-y-4" />
        </Reveal>
      ) : null}

      {/* How it works + support */}
      <Reveal className="grid gap-2 sm:grid-cols-2 sm:gap-3">
        <div className="rounded-2xl bg-surface p-3 sm:p-5">
          <h2 className="font-display text-sm font-bold tracking-tight sm:text-lg">How does delivery work</h2>
          <ol className="mt-2 flex flex-col gap-1.5 sm:mt-3 sm:gap-2.5">
            {[
              "Pick your hostel and add what you need.",
              "Our employee packs it and sets your ETA.",
              "Pay in the app, share your 4-digit code, done.",
            ].map((step, index) => (
              <li
                key={step}
                className="flex items-start gap-2 text-[11px] leading-snug text-muted sm:gap-2.5 sm:text-sm"
              >
                <span className="grid h-5 w-5 shrink-0 place-items-center rounded bg-surface2 font-mono text-[9px] font-bold text-accent sm:h-6 sm:w-6 sm:rounded-md sm:text-[11px]">
                  0{index + 1}
                </span>
                {step}
              </li>
            ))}
          </ol>
        </div>
        <div className="rounded-2xl bg-accent/10 p-3 sm:p-5">
          <span className="inline-flex items-center gap-1 rounded-full bg-bg/60 px-2 py-0.5 font-mono text-[9px] uppercase tracking-[0.1em] text-accent sm:gap-1.5 sm:px-2.5 sm:py-1 sm:text-[10px] sm:tracking-[0.14em]">
            <ShieldIcon size={12} className="h-2.5 w-2.5 sm:h-3 sm:w-3" /> Free for students
          </span>
          <h2 className="mt-2 font-display text-sm font-bold tracking-tight sm:mt-3 sm:text-lg">
            {copy.supportTitle}
          </h2>
          <p className="mt-0.5 text-[11px] leading-snug text-muted sm:mt-1 sm:text-sm">{copy.supportSubtitle}</p>
          <div className="mt-2 flex flex-wrap items-center gap-2 sm:mt-4">
            <a
              href={`tel:${settings.pharmacistPhone || settings.phone}`}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-3 text-[11px] font-semibold text-accent-text transition hover:brightness-105 active:scale-95 sm:h-11 sm:gap-2 sm:rounded-xl sm:px-4 sm:text-sm"
            >
              <PhoneIcon size={15} className="h-3 w-3 sm:h-[15px] sm:w-[15px]" />{" "}
              {settings.pharmacistPhone || settings.phone}
            </a>
          </div>
          <p className="mt-2 flex items-center gap-1 text-[10px] text-muted sm:mt-3 sm:gap-1.5 sm:text-[11px]">
            <CheckIcon size={13} className="h-2.5 w-2.5 shrink-0 sm:h-[13px] sm:w-[13px]" /> {settings.supportNote}
          </p>
        </div>
      </Reveal>

      <div className="grid grid-cols-2 gap-2 sm:gap-3">
        <div className="flex items-start gap-2 rounded-xl bg-surface p-2.5 sm:gap-3 sm:p-4">
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-accent/10 text-accent sm:h-9 sm:w-9 sm:rounded-lg">
            <TruckIcon size={17} className="h-3.5 w-3.5 sm:h-[17px] sm:w-[17px]" />
          </span>
          <div className="min-w-0">
            <h3 className="font-display text-[11px] font-bold leading-tight sm:text-sm">
              Delivered through the night
            </h3>
            <p className="mt-0.5 flex items-center gap-1 text-[10px] font-semibold leading-tight sm:text-xs">
              <span className="grid h-4 w-4 shrink-0 place-items-center">
                <Image
                  src="/brand/v4/logo-master.png"
                  alt=""
                  width={16}
                  height={16}
                  sizes="16px"
                  className="h-full w-full object-contain"
                />
              </span>
              {settings.shopName}
            </p>
            <p className="mt-0.5 text-[10px] leading-snug text-muted sm:text-xs">
              Order through the night. We deliver 8 PM–6 AM.
            </p>
          </div>
        </div>
        <div className="flex items-start gap-2 rounded-xl bg-surface p-2.5 sm:gap-3 sm:p-4">
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-accent/10 text-accent sm:h-9 sm:w-9 sm:rounded-lg">
            <PinIcon size={17} className="h-3.5 w-3.5 sm:h-[17px] sm:w-[17px]" />
          </span>
          <div className="min-w-0">
            <h3 className="font-display text-[11px] font-bold leading-tight sm:text-sm">Campus outlet</h3>
            <p className="mt-0.5 text-[10px] leading-snug text-muted sm:text-xs">{settings.address}</p>
          </div>
        </div>
      </div>

    </div>
  );
}
