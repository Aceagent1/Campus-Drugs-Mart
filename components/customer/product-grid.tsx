"use client";

import { cn } from "@/lib/cn";
import type { Product } from "@/types";
import { ProductCard } from "./product-card";
import { useShop } from "./store";

/**
 * Row-major product grid. More columns as the viewport grows, and every cell
 * stretches to the tallest card in its row so all product items share one
 * outer size. Column-major CSS masonry would pack tighter but would scramble
 * bestseller/discount order, so keep reading order intact.
 *
 * Mobile keeps three dense columns (the quick-commerce convention) and the
 * sm:/lg:/xl: rules restore the desktop density exactly as before.
 */
export function ProductGrid({
  products,
  className,
}: {
  products: Product[];
  className?: string;
}) {
  const { cart } = useShop();
  const quantities = new Map(cart.map((line) => [line.productId, line.qty]));

  return (
    <div
      className={cn(
        "grid grid-cols-2 items-stretch gap-x-2 gap-y-3 min-[360px]:grid-cols-3 sm:grid-cols-4 sm:gap-x-3 sm:gap-y-4 lg:grid-cols-5 xl:grid-cols-6",
        className,
      )}
    >
      {products.map((product) => (
        <ProductCard key={product.id} product={product} inCart={quantities.get(product.id) ?? 0} />
      ))}
    </div>
  );
}
