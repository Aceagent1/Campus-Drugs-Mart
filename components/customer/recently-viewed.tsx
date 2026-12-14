"use client";

import { ProductCard } from "./product-card";
import { ProductGrid } from "./product-grid";
import { useShop } from "./store";
import type { Product } from "@/types";

const MAX_ITEMS = 6;

/**
 * Personalized shelf from this device's history. Until the user views
 * anything, it shows a curated set of popular products so the home page is
 * never empty. Six items fill exactly one row of the six-column grid.
 *
 * `scroll` renders a horizontal snap row with no heading of its own, for
 * embedding inside a section card (My account). `products` overrides the
 * store-derived list when the caller has already resolved the source
 * (recent history, or the recommended fallback before hydration).
 */
export function RecentlyViewed({
  fallback = [],
  title = "Recently viewed",
  products: productsProp,
  scroll = false,
}: {
  fallback?: Product[];
  title?: string;
  products?: Product[];
  scroll?: boolean;
}) {
  const { recent, hydrated, cart } = useShop();
  const excluded = /thermometer/i;
  const source = productsProp ?? (hydrated && recent.length > 0 ? recent : fallback);
  const list = source.filter((product) => !excluded.test(product.name));

  if (list.length === 0) return null;

  const items = list.slice(0, MAX_ITEMS);

  if (scroll) {
    const quantities = new Map(cart.map((line) => [line.productId, line.qty]));
    return (
      <div
        role="region"
        aria-label={title}
        className="no-scrollbar flex snap-x gap-3 overflow-x-auto pb-1"
      >
        {items.map((product) => (
          <div key={product.id} className="w-[9.25rem] shrink-0 snap-start sm:w-[10.5rem]">
            <ProductCard product={product} inCart={quantities.get(product.id) ?? 0} />
          </div>
        ))}
      </div>
    );
  }

  return (
    <section className="flex flex-col gap-2 sm:gap-3">
      <div className="flex items-end justify-between gap-2">
        <h2 className="min-w-0 truncate font-display text-base font-semibold leading-tight tracking-tight sm:text-lg">
          {title}
        </h2>
        <span className="shrink-0 text-xs text-muted">Picked up where you left off</span>
      </div>
      <ProductGrid
        products={items}
        className="gap-x-2 gap-y-3 sm:gap-x-3 sm:gap-y-4"
      />
    </section>
  );
}
