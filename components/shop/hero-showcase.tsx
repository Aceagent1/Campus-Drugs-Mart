"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { ProductImage } from "@/components/ui/product-image";
import type { Product } from "@/types";

/**
 * One tile is roughly half of the showcase box: the box is 38vw (capped at
 * 140px) on phones, 320px from sm and 420px from lg.
 */
const TILE_SIZES = "(min-width: 1024px) 208px, (min-width: 640px) 158px, 19vw";

/**
 * Rotating hero showcase. The curated pool comes from the admin selection and
 * is shuffled on mount, then the window rotates one position every 6 seconds
 * through the whole pool. Exactly four tiles are always rendered in a 2x2
 * grid, cycling through the pool if it is shorter than four.
 */
export function HeroShowcase({ products }: { products: Product[] }) {
  const [pool, setPool] = useState<Product[]>(products);
  const [offset, setOffset] = useState(0);

  useEffect(() => {
    const shuffled = [...products];
    for (let i = shuffled.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    setPool(shuffled);
    setOffset(0);
  }, [products]);

  useEffect(() => {
    if (pool.length <= 4) return;
    const timer = window.setInterval(() => {
      setOffset((current) => (current + 1) % pool.length);
    }, 6000);
    return () => window.clearInterval(timer);
  }, [pool.length]);

  const visible = useMemo(
    () =>
      pool.length === 0
        ? []
        : Array.from({ length: 4 }, (_, index) => pool[(offset + index) % pool.length]),
    [pool, offset],
  );

  if (visible.length === 0) return null;

  return (
    <div className="rise grid h-full min-h-0 grid-cols-2 grid-rows-2 gap-1 sm:gap-2">
      {visible.map((product, index) => (
        <Link
          key={`${product.id}-${offset}-${index}`}
          href={`/product/${product.slug}`}
          className="group relative min-h-0 overflow-hidden rounded-lg sm:rounded-xl"
          aria-label={product.name}
        >
          <ProductImage
            product={product}
            eager={index === 0}
            sizes={TILE_SIZES}
            className="h-full w-full transition-transform duration-300 group-hover:scale-[1.03]"
          />
        </Link>
      ))}
    </div>
  );
}
