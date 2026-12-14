"use client";

import { useDeferredValue, useMemo, useState } from "react";
import { useApi } from "@/hooks/useApi";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  AlertIcon,
  CheckIcon,
  CloseIcon,
  SearchIcon,
  SparkIcon,
} from "@/components/ui/icons";
import { cn } from "@/lib/cn";
import { formatPaise } from "@/lib/money";
import type { Category, Product } from "@/types";

type Catalog = { products: Product[]; categories: Category[] };

const MIN_HERO_PRODUCTS = 16;
const MAX_HERO_PRODUCTS = 20;
const EMPTY_PRODUCTS: Product[] = [];
const EMPTY_CATEGORIES: Category[] = [];

function availability(product: Product): "available" | "archived" | "out_of_stock" {
  if (product.archived) return "archived";
  if (!product.inStock || product.stockQty <= 0) return "out_of_stock";
  return "available";
}

/**
 * Mirrors the server's default pool: round-robin across categories so the
 * recommendation is a varied mix rather than one aisle. Only sellable products
 * are eligible. Used by the "Reset to recommended" action.
 */
function recommendHeroProducts(products: Product[], limit = MAX_HERO_PRODUCTS): string[] {
  const buckets = new Map<string, Product[]>();
  for (const product of products) {
    if (availability(product) !== "available") continue;
    const bucket = buckets.get(product.categoryId);
    if (bucket) bucket.push(product);
    else buckets.set(product.categoryId, [product]);
  }

  const groups = [...buckets.values()].map((items) => ({ items, cursor: 0 }));
  const picked: string[] = [];
  let added = true;
  while (picked.length < limit && added) {
    added = false;
    for (const group of groups) {
      if (picked.length >= limit) break;
      const next = group.items[group.cursor];
      if (!next) continue;
      group.cursor += 1;
      picked.push(next.id);
      added = true;
    }
  }
  return picked;
}

function ProductThumb({ product }: { product?: Product }) {
  return (
    <span className="grid h-8 w-8 shrink-0 place-items-center overflow-hidden rounded-md border border-line/70 bg-surface sm:h-10 sm:w-10 sm:rounded-lg">
      {product?.imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={product.imageUrl}
          alt=""
          loading="lazy"
          decoding="async"
          className="h-full w-full object-contain"
        />
      ) : (
        <SparkIcon size={14} className="text-muted" />
      )}
    </span>
  );
}

export function HeroShowcasePicker({
  value,
  onChange,
}: {
  value: string[];
  onChange: (ids: string[]) => void;
}) {
  const { data, loading, error, reload } = useApi<Catalog>("/api/admin/products");
  const [search, setSearch] = useState("");
  const [categoryId, setCategoryId] = useState("all");
  const [notice, setNotice] = useState<string | null>(null);
  const deferredSearch = useDeferredValue(search);

  const products = data?.products ?? EMPTY_PRODUCTS;
  const categories = data?.categories ?? EMPTY_CATEGORIES;

  const byId = useMemo(() => new Map(products.map((product) => [product.id, product])), [products]);
  const categoryNames = useMemo(
    () => new Map(categories.map((category) => [category.id, category.name])),
    [categories],
  );
  const selected = useMemo(() => new Set(value), [value]);
  const recommended = useMemo(() => recommendHeroProducts(products), [products]);

  const categoryCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const product of products) {
      counts.set(product.categoryId, (counts.get(product.categoryId) ?? 0) + 1);
    }
    return counts;
  }, [products]);

  const filtered = useMemo(() => {
    const needle = deferredSearch.trim().toLowerCase();
    return products
      .filter((product) => categoryId === "all" || product.categoryId === categoryId)
      .filter((product) => {
        if (!needle) return true;
        const category = categoryNames.get(product.categoryId) ?? "";
        return `${product.name} ${product.unit} ${category} ${product.tags.join(" ")}`
          .toLowerCase()
          .includes(needle);
      })
      .sort((a, b) => {
        // Sellable products first, then alphabetical for quick scanning.
        const rank = (product: Product) => (availability(product) === "available" ? 0 : 1);
        return rank(a) - rank(b) || a.name.localeCompare(b.name);
      });
  }, [products, categoryId, categoryNames, deferredSearch]);

  const atMax = value.length >= MAX_HERO_PRODUCTS;
  const selectionIssue =
    value.length < MIN_HERO_PRODUCTS
      ? `Add ${MIN_HERO_PRODUCTS - value.length} more ${MIN_HERO_PRODUCTS - value.length === 1 ? "product" : "products"} to reach the minimum of ${MIN_HERO_PRODUCTS}.`
      : value.length > MAX_HERO_PRODUCTS
        ? `Remove ${value.length - MAX_HERO_PRODUCTS} ${value.length - MAX_HERO_PRODUCTS === 1 ? "product" : "products"} to get back to the maximum of ${MAX_HERO_PRODUCTS}.`
        : null;

  const remove = (id: string) => {
    setNotice(null);
    onChange(value.filter((productId) => productId !== id));
  };

  const toggle = (product: Product) => {
    if (selected.has(product.id)) {
      remove(product.id);
      return;
    }
    if (availability(product) !== "available") return;
    if (atMax) {
      setNotice(
        `You can choose up to ${MAX_HERO_PRODUCTS} products. Remove one before adding another.`,
      );
      return;
    }
    setNotice(null);
    onChange([...value, product.id]);
  };

  const resetRecommended = () => {
    setNotice(null);
    onChange(recommended);
  };

  if (loading && !data) {
    return (
      <div className="rounded-xl border border-line bg-surface2/40 px-4 py-8 text-center text-xs text-muted">
        Loading the product catalogue…
      </div>
    );
  }

  if (error && !data) {
    return (
      <div
        role="alert"
        className="flex flex-col items-start gap-2 rounded-xl border border-coral/40 bg-coral/10 px-4 py-3"
      >
        <p className="text-xs text-coral">{error}</p>
        <Button size="sm" variant="outline" type="button" onClick={() => void reload()}>
          Try again
        </Button>
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="rounded-xl border border-line bg-surface2/30 p-2.5 sm:p-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold text-text sm:text-xs">Selected products</p>
            <p className="mt-0.5 text-[10px] leading-relaxed text-muted sm:text-[11px]">
              Pick 16–20. Four rotate on the home hero every six seconds, and only these products can
              appear there.
            </p>
          </div>
          <span
            aria-live="polite"
            className={cn(
              "inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[9px] font-semibold sm:px-2.5 sm:py-1 sm:text-[10px]",
              selectionIssue
                ? "border-coral/30 bg-coral/10 text-coral"
                : "border-mint/30 bg-mint/10 text-mint",
            )}
          >
            {value.length} / {MAX_HERO_PRODUCTS}
          </span>
        </div>

        {selectionIssue ? (
          <p
            role="status"
            aria-live="polite"
            className="mt-2 flex items-start gap-1.5 rounded-lg border border-coral/30 bg-coral/10 px-2 py-1.5 text-[10px] leading-relaxed text-coral sm:mt-2.5 sm:px-2.5 sm:py-2 sm:text-[11px]"
          >
            <AlertIcon size={13} className="mt-0.5 shrink-0" />
            {selectionIssue}
          </p>
        ) : (
          <p className="mt-2 flex items-start gap-1.5 rounded-lg border border-mint/25 bg-mint/10 px-2 py-1.5 text-[10px] leading-relaxed text-mint sm:mt-2.5 sm:px-2.5 sm:py-2 sm:text-[11px]">
            <CheckIcon size={13} className="mt-0.5 shrink-0" />
            Selection ready. The home hero will use these curated products.
          </p>
        )}

        {notice ? (
          <p
            role="alert"
            className="mt-2 flex items-start gap-1.5 rounded-lg border border-line bg-surface px-2 py-1.5 text-[10px] leading-relaxed text-muted sm:px-2.5 sm:py-2 sm:text-[11px]"
          >
            <AlertIcon size={13} className="mt-0.5 shrink-0" />
            {notice}
          </p>
        ) : null}

        {value.length > 0 ? (
          <ol className="mt-2.5 grid grid-cols-1 gap-1 sm:mt-3 sm:gap-1.5 sm:grid-cols-2 xl:grid-cols-3">
            {value.map((id, index) => {
              const product = byId.get(id);
              const state = product ? availability(product) : "missing";
              return (
                <li
                  key={`${id}-${index}`}
                  className={cn(
                    "flex min-w-0 items-center gap-1.5 rounded-lg border p-1 sm:gap-2 sm:p-1.5",
                    state === "available"
                      ? "border-line bg-surface"
                      : "border-coral/30 bg-coral/5",
                  )}
                >
                  <span className="grid h-4 w-4 shrink-0 place-items-center rounded-full bg-surface2 font-mono text-[8px] font-semibold text-muted sm:h-5 sm:w-5 sm:text-[9px]">
                    {index + 1}
                  </span>
                  <ProductThumb product={product} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[10px] font-semibold text-text sm:text-[11px]">
                      {product?.name ?? "Product no longer available"}
                    </span>
                    <span
                      className={cn(
                        "mt-0.5 block truncate text-[9px] sm:text-[10px]",
                        state === "available" ? "text-muted" : "text-coral",
                      )}
                    >
                      {state === "available"
                        ? `${categoryNames.get(product!.categoryId) ?? "Uncategorised"} · ${product!.unit}`
                        : state === "archived"
                          ? "Archived — remove or restore it first"
                          : state === "out_of_stock"
                            ? "Out of stock — remove or restock it first"
                            : "No longer in the catalogue"}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => remove(id)}
                    aria-label={`Remove ${product?.name ?? "unavailable product"} from the hero`}
                    className="grid h-6 w-6 shrink-0 place-items-center rounded-md text-muted transition hover:bg-coral/10 hover:text-coral focus-visible:outline-2 focus-visible:outline-coral sm:h-7 sm:w-7"
                  >
                    <CloseIcon size={13} />
                  </button>
                </li>
              );
            })}
          </ol>
        ) : (
          <p className="mt-2.5 rounded-lg border border-dashed border-line px-3 py-3 text-center text-[10px] text-muted sm:mt-3 sm:py-4 sm:text-[11px]">
            Nothing selected yet. Pick at least {MIN_HERO_PRODUCTS} products below.
          </p>
        )}

        <div className="mt-2.5 flex flex-wrap items-center gap-1.5 sm:mt-3 sm:gap-2">
          <Button
            size="sm"
            variant="outline"
            type="button"
            disabled={recommended.length === 0}
            onClick={resetRecommended}
            className="h-8 px-2.5 text-[12px] sm:h-9 sm:px-3 sm:text-sm"
          >
            <SparkIcon size={12} /> Reset to recommended
          </Button>
          <span className="text-[9px] leading-snug text-muted sm:text-[10px]">
            Picks up to {MAX_HERO_PRODUCTS} in-stock products across categories.
          </span>
        </div>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="relative min-w-0 flex-1">
          <SearchIcon
            size={14}
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted"
          />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search by name, category or tag…"
            aria-label="Search products for the home hero"
            className="h-9 w-full min-w-0 rounded-lg border border-line bg-surface2 px-3 pl-9 text-[13px] text-text outline-none transition placeholder:text-muted/60 focus:border-accent focus:bg-surface sm:h-10 sm:rounded-xl sm:text-sm"
          />
        </div>
        <select
          value={categoryId}
          onChange={(event) => setCategoryId(event.target.value)}
          aria-label="Filter hero products by category"
          className="h-9 w-full min-w-0 rounded-lg border border-line bg-surface2 px-2.5 text-[11px] text-text outline-none transition focus:border-accent focus:bg-surface sm:h-10 sm:w-56 sm:rounded-xl sm:text-xs"
        >
          <option value="all">All categories ({products.length})</option>
          {categories.map((category) => (
            <option key={category.id} value={category.id}>
              {category.name} ({categoryCounts.get(category.id) ?? 0})
            </option>
          ))}
        </select>
      </div>

      <div className="flex flex-wrap items-end justify-between gap-1">
        <div>
          <p className="text-[11px] font-semibold text-text sm:text-xs">Product catalogue</p>
          <p className="text-[10px] text-muted sm:text-[11px]">
            Archived and out-of-stock products are visible but cannot be added.
          </p>
        </div>
        <span className="font-mono text-[9px] text-muted sm:text-[10px]">{filtered.length} shown</span>
      </div>

      <div
        data-lenis-prevent
        className="max-h-[16rem] touch-pan-y overflow-y-auto overscroll-contain rounded-xl border border-line bg-surface2/20 p-1.5 sm:max-h-[22rem]"
      >
        {filtered.length === 0 ? (
          <p className="px-3 py-8 text-center text-xs text-muted">
            No products match that search or category.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-1 md:grid-cols-2">
            {filtered.map((product) => {
              const isSelected = selected.has(product.id);
              const state = availability(product);
              const blocked = !isSelected && (state !== "available" || atMax);
              return (
                <label
                  key={product.id}
                  title={
                    state === "archived"
                      ? "Archived products cannot be added to the hero."
                      : state === "out_of_stock"
                        ? "Out-of-stock products cannot be added to the hero."
                        : atMax && !isSelected
                          ? `Remove one to add another (maximum ${MAX_HERO_PRODUCTS}).`
                          : undefined
                  }
                  className={cn(
                    "flex min-w-0 items-center gap-1.5 rounded-lg border px-1.5 py-1 transition sm:gap-2 sm:py-1.5",
                    isSelected
                      ? "border-accent/40 bg-accent/5"
                      : state === "available"
                        ? "border-line bg-surface hover:border-accent/30"
                        : "border-line/60 bg-surface2/40 opacity-70",
                    blocked && "cursor-not-allowed",
                  )}
                >
                  <input
                    type="checkbox"
                    checked={isSelected}
                    disabled={blocked}
                    onChange={() => toggle(product)}
                    className="h-3.5 w-3.5 shrink-0 accent-accent sm:h-4 sm:w-4"
                  />
                  <ProductThumb product={product} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[10px] font-medium text-text sm:text-[11px]">
                      {product.name}
                    </span>
                    <span className="mt-0.5 flex min-w-0 flex-wrap items-center gap-1">
                      <span className="truncate text-[9px] text-muted sm:text-[10px]">
                        {categoryNames.get(product.categoryId) ?? "Uncategorised"}
                      </span>
                      {state === "archived" ? <Badge tone="coral">Archived</Badge> : null}
                      {state === "out_of_stock" ? (
                        <Badge tone="coral">Out of stock</Badge>
                      ) : null}
                    </span>
                  </span>
                  <span className="shrink-0 text-right font-mono text-[9px] font-semibold text-muted sm:text-[10px]">
                    {formatPaise(product.price)}
                  </span>
                </label>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
