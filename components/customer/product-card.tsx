"use client";

import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { CartIcon, CheckIcon, PlusIcon } from "@/components/ui/icons";
import { FavoriteButton } from "@/components/ui/favorite-button";
import { ProductImage } from "@/components/ui/product-image";
import { flyToCart } from "@/lib/cart-flight";
import { cn } from "@/lib/cn";
import { discountPercent, formatPaise } from "@/lib/money";
import type { Product } from "@/types";
import { useShop } from "./store";

/**
 * Deliberately not a motion component: 139 spring-animated cards on a phone
 * cost ~130ms of main-thread work during hydration. CSS hover + native image
 * lazy-loading gives the same feel with a fraction of the JS.
 *
 * Every card is the same size: the image frame is always square, the title
 * reserves two lines, the unit stays on one line, and the price/action row is
 * pushed to the bottom. A long name, a missing MRP, an Rx badge, an
 * out-of-stock overlay or an "in cart" pill can never change a card's height.
 *
 * Mobile is the dense quick-commerce layout (three across); the sm: rules
 * restore the roomier desktop card.
 */
export function ProductCard({
  product,
  inCart = 0,
}: {
  product: Product;
  inCart?: number;
}) {
  const { addItem } = useShop();
  const off = discountPercent(product.price, product.mrp);
  const disabled = !product.inStock || product.stockQty <= 0;

  return (
    <article className="group relative flex h-full flex-col overflow-hidden rounded-xl border border-line/60 bg-surface transition duration-200 hover:-translate-y-0.5 hover:shadow-[var(--shadow)] active:scale-[0.99]">
      <div className="absolute right-1.5 top-1.5 z-10 sm:right-2 sm:top-2">
        <FavoriteButton
          productId={product.id}
          productName={product.name}
          className="h-8 w-8 sm:h-9 sm:w-9"
        />
      </div>
      <Link href={`/product/${product.slug}`} className="relative block shrink-0" aria-label={`View ${product.name}`}>
        <ProductImage product={product} className="transition group-hover:brightness-105" />
        <div className="absolute left-1.5 top-1.5 flex flex-col items-start gap-1 sm:left-2 sm:top-2">
          {off > 0 ? <Badge tone="coral">{off}% OFF</Badge> : null}
          {product.rxRequired ? <Badge tone="pine">Rx</Badge> : null}
        </div>
        {disabled ? (
          <div className="absolute inset-0 grid place-items-center bg-black/60">
            <span className="rounded-md bg-white px-2 py-1 text-[10px] font-semibold text-black sm:text-[11px]">
              Out of stock
            </span>
          </div>
        ) : null}
      </Link>

      <div className="flex flex-1 flex-col gap-0.5 p-1.5 sm:gap-1 sm:p-2">
        <Link href={`/product/${product.slug}`} className="text-left transition hover:text-accent">
          <h3 className="line-clamp-2 min-h-[2.5em] font-display text-[11px] font-semibold leading-[1.25] sm:min-h-[2.75em] sm:text-xs sm:leading-snug">
            {product.name}
          </h3>
        </Link>
        <span className="block w-fit max-w-full truncate rounded-md bg-surface2 px-1 py-px text-[9px] font-medium leading-tight text-muted sm:px-1.5 sm:py-0.5 sm:text-[10px]">
          {product.unit}
        </span>

        <div className="mt-auto flex items-end justify-between gap-1 pt-1 sm:gap-1.5">
          <div className="min-w-0">
            <div className="truncate font-mono text-[11px] font-bold sm:text-xs">{formatPaise(product.price)}</div>
            <div
              aria-hidden={product.mrp > product.price ? undefined : true}
              className={cn(
                "truncate font-mono text-[9px] sm:text-[10px]",
                product.mrp > product.price ? "text-muted line-through" : "invisible",
              )}
            >
              {product.mrp > product.price ? formatPaise(product.mrp) : "\u00a0"}
            </div>
          </div>
          {disabled ? (
            <span className="grid h-9 min-w-9 shrink-0 place-items-center rounded-lg bg-surface2 px-2 text-[10px] text-muted sm:h-8 sm:min-w-8">
              NA
            </span>
          ) : inCart > 0 ? (
            <Link
              href="/cart"
              aria-label={`${inCart} in cart`}
              className="grid h-9 min-w-9 shrink-0 place-items-center rounded-lg bg-mint px-1.5 text-mint-ink transition hover:brightness-105 active:scale-95 sm:h-8 sm:min-w-8"
            >
              <span className="inline-flex items-center gap-1 sm:hidden">
                <CartIcon size={13} />
                <span className="font-mono text-[10px] font-bold">{inCart}</span>
              </span>
              <span className="hidden font-mono text-[10px] font-bold sm:inline">{inCart} in cart</span>
            </Link>
          ) : (
            <button
              type="button"
              disabled={disabled}
              onClick={(event) => {
                addItem(product.id, 1);
                flyToCart(event.currentTarget);
              }}
              className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-accent text-accent-text shadow-sm transition hover:brightness-110 active:scale-90 sm:h-8 sm:w-8"
              aria-label={`Add ${product.name} to cart`}
            >
              <PlusIcon size={16} />
            </button>
          )}
        </div>
      </div>
    </article>
  );
}

/**
 * Horizontally scrollable snap row of cards on mobile, settling into the
 * catalogue grid density on desktop. Mirrors ProductGrid's cart-quantity
 * wiring so a related item already in the cart shows its count here too.
 */
export function ProductCardRail({ products }: { products: Product[] }) {
  const { cart } = useShop();
  const quantities = new Map(cart.map((line) => [line.productId, line.qty]));

  if (products.length === 0) return null;

  return (
    <div className="no-scrollbar flex snap-x snap-mandatory gap-2 overflow-x-auto pb-1 sm:grid sm:snap-none sm:grid-cols-4 sm:gap-3 sm:overflow-visible sm:pb-0 lg:grid-cols-5 xl:grid-cols-6">
      {products.map((product) => (
        <div
          key={product.id}
          className="w-32 min-w-0 shrink-0 snap-start min-[360px]:w-36 sm:w-auto sm:shrink"
        >
          <ProductCard product={product} inCart={quantities.get(product.id) ?? 0} />
        </div>
      ))}
    </div>
  );
}

export function AddedIndicator() {
  return <CheckIcon size={12} />;
}
