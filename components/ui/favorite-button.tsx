"use client";

import { HeartIcon } from "./icons";
import { toggleFavorite, useFavorites } from "@/components/customer/favorites-store";
import { cn } from "@/lib/cn";

/** Saved-items toggle. Stored on the device, works without an account. */
export function FavoriteButton({
  productId,
  productName,
  className,
  size = 17,
}: {
  productId: string;
  productName?: string;
  className?: string;
  size?: number;
}) {
  const favorites = useFavorites();
  const active = favorites.includes(productId);

  return (
    <button
      type="button"
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        toggleFavorite(productId);
      }}
      aria-pressed={active}
      aria-label={active ? `Remove ${productName ?? "item"} from saved` : `Save ${productName ?? "item"}`}
      className={cn(
        "grid h-9 w-9 place-items-center rounded-full border border-line bg-bg/90 shadow-sm transition active:scale-90",
        active ? "border-accent/40 text-accent" : "text-muted hover:text-text",
        className,
      )}
    >
      <HeartIcon size={size} filled={active} />
    </button>
  );
}
