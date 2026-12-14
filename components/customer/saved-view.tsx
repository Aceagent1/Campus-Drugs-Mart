"use client";

import { useEffect, useState } from "react";
import { ButtonLink } from "@/components/ui/button";
import { EmptyState, Skeleton } from "@/components/ui/states";
import { HeartIcon } from "@/components/ui/icons";
import type { Product } from "@/types";
import { ProductGrid } from "./product-grid";
import { useFavorites } from "./favorites-store";

export function SavedView({ products }: { products: Product[] }) {
  const favorites = useFavorites();
  const [mounted, setMounted] = useState(false);

  useEffect(() => setMounted(true), []);

  if (!mounted) {
    return (
      <div className="grid grid-cols-2 gap-x-2 gap-y-3 min-[360px]:grid-cols-3 sm:grid-cols-4 sm:gap-x-3 sm:gap-y-4 lg:grid-cols-5 xl:grid-cols-6">
        {Array.from({ length: 6 }).map((_, index) => (
          <Skeleton key={index} className="aspect-[3/4] w-full rounded-xl" />
        ))}
      </div>
    );
  }

  const saved = products.filter((product) => favorites.includes(product.id));

  if (saved.length === 0) {
    return (
      <EmptyState
        icon={<HeartIcon size={26} />}
        title="Nothing saved yet"
        body="Tap the heart on any product to keep it here for later. Saved items stay on this device."
        action={<ButtonLink href="/shop" size="sm">Browse products</ButtonLink>}
      />
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-[11px] text-muted sm:text-xs">
        {saved.length} saved {saved.length === 1 ? "item" : "items"} · kept on this device
      </p>
      <ProductGrid products={saved} />
    </div>
  );
}
