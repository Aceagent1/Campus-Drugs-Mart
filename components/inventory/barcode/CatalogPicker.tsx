"use client";

/**
 * Counter-without-scanner picker: search by name with 96px thumbnails,
 * category tiles, a favourites grid (localStorage star) and quantity
 * steppers. Purely presentational - the caller owns the counter API and
 * receives picks through `onAdd(item, quantity)`.
 */

import React, { useEffect, useMemo, useState } from "react";
import { thumbPathsFor } from "@/lib/inventory/catalog-sync";
import { SearchIndex } from "@/lib/search/index";
import { VirtualList } from "@/components/inventory/VirtualList";

export interface CatalogPickerItem {
  id: string;
  name: string;
  mrpPaise: number;
  categoryName?: string | null;
  sourceProductId?: string | null;
  /** caller-resolved 96px thumbnail; falls back to /catalog-thumbs/<source>-96.webp */
  imageThumb96?: string | null;
  imagePath?: string | null;
  barcodes?: string[];
}

export interface CatalogPickerProps {
  items: readonly CatalogPickerItem[];
  onAdd: (item: CatalogPickerItem, quantity: number) => void;
  /** optional heading for the host counter screen */
  title?: string;
}

const FAVOURITES_KEY = "cdm-catalog-picker-favourites";

function loadFavourites(): string[] {
  try {
    const raw = window.localStorage.getItem(FAVOURITES_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function thumbFor(item: CatalogPickerItem): string | null {
  if (item.imageThumb96) return item.imageThumb96;
  if (item.sourceProductId) return thumbPathsFor(item.sourceProductId).thumb96Path;
  return item.imagePath ?? null;
}

function inr(paise: number): string {
  return `₹${(paise / 100).toFixed(2)}`;
}

/** Above this many results the picker window-renders rows instead of all cards. */
const VIRTUAL_THRESHOLD = 40;
/** Fixed virtual row height for picker cards (image 96px + text/steppers, padded). */
const CARD_ROW_HEIGHT = 252;

/**
 * 96px generated thumbnail with explicit dimensions (no layout shift),
 * lazy/async decoding, and a one-step fallback to the item image when the
 * generated thumb is missing (svg/remote sources have none).
 */
function CatalogThumb({ item }: { item: CatalogPickerItem }) {
  const thumb = thumbFor(item);
  const fallback = item.imagePath ?? null;
  const [src, setSrc] = useState<string | null>(thumb);

  useEffect(() => {
    setSrc(thumb);
  }, [thumb]);

  if (!src) {
    return <span className="px-2 text-center text-[11px] text-text-muted">No image</span>;
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt=""
      width={96}
      height={96}
      decoding="async"
      loading="lazy"
      onError={() => setSrc(fallback && fallback !== src ? fallback : null)}
      className="h-full w-full object-contain"
    />
  );
}

export function CatalogPicker({ items, onAdd, title }: CatalogPickerProps) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<string>("All");
  const [favouritesOnly, setFavouritesOnly] = useState(false);
  const [favourites, setFavourites] = useState<string[]>([]);
  const [quantities, setQuantities] = useState<Record<string, number>>({});

  useEffect(() => {
    setFavourites(loadFavourites());
  }, []);

  const toggleFavourite = (id: string) => {
    setFavourites((prev) => {
      const next = prev.includes(id) ? prev.filter((f) => f !== id) : [...prev, id];
      try {
        window.localStorage.setItem(FAVOURITES_KEY, JSON.stringify(next));
      } catch {
        /* private mode: favourites just won't persist */
      }
      return next;
    });
  };

  const categories = useMemo(() => {
    const seen = new Set<string>();
    for (const item of items) {
      if (item.categoryName) seen.add(item.categoryName);
    }
    return [...seen].sort((a, b) => a.localeCompare(b));
  }, [items]);

  // Local in-memory index (built once per items change): typing filters
  // instantly with tokenised prefix+substring matching, no fetch per keystroke.
  const searchIndex = useMemo(
    () => new SearchIndex(items, { extraText: (item) => item.categoryName }),
    [items]
  );

  const visible = useMemo(() => {
    const hits = searchIndex.search(query, items.length);
    return hits.filter((item) => {
      if (favouritesOnly && !favourites.includes(item.id)) return false;
      if (category !== "All" && item.categoryName !== category) return false;
      return true;
    });
  }, [searchIndex, items.length, query, category, favouritesOnly, favourites]);

  const favouriteItems = useMemo(
    () => items.filter((i) => favourites.includes(i.id)),
    [items, favourites]
  );

  const step = (id: string, delta: number) => {
    setQuantities((prev) => ({
      ...prev,
      [id]: Math.max(1, Math.min(999, (prev[id] ?? 1) + delta)),
    }));
  };

  const renderCard = (item: CatalogPickerItem, fillHeight = false) => {
    const qty = quantities[item.id] ?? 1;
    const isFav = favourites.includes(item.id);
    return (
      <div
        key={item.id}
        className={`flex flex-col overflow-hidden rounded-2xl border border-border bg-surface-elevated ${
          fillHeight ? "h-full" : ""
        }`}
      >
        <div className="relative flex h-24 w-full shrink-0 items-center justify-center bg-surface-subtle">
          <CatalogThumb item={item} />
          <button
            type="button"
            onClick={() => toggleFavourite(item.id)}
            aria-pressed={isFav}
            aria-label={isFav ? `Remove ${item.name} from favourites` : `Add ${item.name} to favourites`}
            className={`absolute right-2 top-2 inline-flex h-9 w-9 items-center justify-center rounded-full border text-base ${
              isFav ? "border-pine bg-mint/40" : "border-border bg-surface-elevated"
            }`}
          >
            {isFav ? "★" : "☆"}
          </button>
        </div>
        <div className="flex flex-1 flex-col gap-1 p-3">
          <p className="line-clamp-2 text-sm font-semibold leading-tight">{item.name}</p>
          {item.categoryName ? <p className="text-[11px] text-text-muted">{item.categoryName}</p> : null}
          <p className="font-mono text-sm font-bold">{inr(item.mrpPaise)}</p>
          <div className="mt-auto flex items-center gap-1 pt-2">
            <button
              type="button"
              onClick={() => step(item.id, -1)}
              disabled={qty <= 1}
              aria-label={`Decrease quantity for ${item.name}`}
              className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-border text-base font-bold disabled:opacity-40"
            >
              −
            </button>
            <span className="min-w-8 text-center font-mono text-sm font-bold" aria-live="polite">
              {qty}
            </span>
            <button
              type="button"
              onClick={() => step(item.id, 1)}
              aria-label={`Increase quantity for ${item.name}`}
              className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-border text-base font-bold"
            >
              +
            </button>
            <button
              type="button"
              onClick={() => onAdd(item, qty)}
              className="inline-flex h-11 flex-1 items-center justify-center rounded-xl bg-coral px-3 text-xs font-bold text-ink"
            >
              Add
            </button>
          </div>
        </div>
      </div>
    );
  };

  return (
    <section aria-label={title ?? "Catalogue picker"} className="space-y-3">
      {title ? <h2 className="font-display text-base font-bold">{title}</h2> : null}

      <input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search by name, category or barcode"
        aria-label="Search catalogue"
        className="h-12 w-full rounded-xl border border-border bg-surface-elevated px-3 text-sm"
      />

      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Categories">
        {["All", ...categories].map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => {
              setCategory(cat);
              setFavouritesOnly(false);
            }}
            aria-pressed={category === cat && !favouritesOnly}
            className={`inline-flex h-11 items-center rounded-xl px-4 text-xs font-semibold ${
              category === cat && !favouritesOnly
                ? "bg-pine text-cream"
                : "border border-border bg-surface-elevated text-text-muted"
            }`}
          >
            {cat}
          </button>
        ))}
        <button
          type="button"
          onClick={() => setFavouritesOnly((v) => !v)}
          aria-pressed={favouritesOnly}
          className={`inline-flex h-11 items-center rounded-xl px-4 text-xs font-semibold ${
            favouritesOnly
              ? "bg-pine text-cream"
              : "border border-border bg-surface-elevated text-text-muted"
          }`}
        >
          ★ Favourites ({favouriteItems.length})
        </button>
      </div>

      {!favouritesOnly && favouriteItems.length > 0 ? (
        <div>
          <h3 className="mb-1.5 text-xs font-bold uppercase tracking-wide text-text-muted">
            Favourites
          </h3>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
            {favouriteItems.map((item) => renderCard(item))}
          </div>
        </div>
      ) : null}

      {visible.length === 0 ? (
        <p className="rounded-2xl border border-border bg-surface-elevated p-6 text-center text-sm text-text-muted">
          No items match. Try a different search or category.
        </p>
      ) : visible.length > VIRTUAL_THRESHOLD ? (
        <VirtualList
          items={visible}
          rowHeight={CARD_ROW_HEIGHT}
          overscan={2}
          gap={8}
          columns={(width) => (width >= 1024 ? 4 : width >= 640 ? 3 : 2)}
          height="min(72vh, 720px)"
          ariaLabel="Catalogue results"
          resetKey={`${query}|${category}|${favouritesOnly}`}
          fallbackViewportHeight={720}
          getItemKey={(item) => item.id}
          renderItem={(item) => renderCard(item, true)}
        />
      ) : (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
          {visible.map((item) => renderCard(item))}
        </div>
      )}
    </section>
  );
}
