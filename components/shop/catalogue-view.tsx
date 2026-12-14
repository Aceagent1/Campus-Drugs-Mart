"use client";

import Image from "next/image";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { ProductGrid } from "@/components/customer/product-grid";
import { useShop } from "@/components/customer/store";
import { BackButton } from "@/components/ui/back-button";
import { EmptyState } from "@/components/ui/states";
import { ButtonLink } from "@/components/ui/button";
import { SearchSuggest } from "./search-suggest";
import { cn } from "@/lib/cn";
import { compareStudentPicks, studentPriority } from "@/lib/product-rank";
import { productMatches, productSearchScore } from "@/lib/search";
import type { Category, Product } from "@/types";

type Sort = "featured" | "price-asc" | "price-desc" | "discount" | "newest";

const PAGE_SIZE = 24;

const SORTS: { value: Sort; label: string }[] = [
  { value: "featured", label: "Most ordered" },
  { value: "price-asc", label: "Price ↑" },
  { value: "price-desc", label: "Price ↓" },
  { value: "discount", label: "Discount" },
  { value: "newest", label: "Newest" },
];

export function CatalogueView({
  products,
  categories,
  initialCategoryId = "all",
  initialQuery = "",
  onlyBestsellers = false,
  onlyOffers = false,
  title = "All products",
  subtitle,
  emptyTitle,
  emptyBody,
}: {
  products: Product[];
  categories: Category[];
  initialCategoryId?: string;
  initialQuery?: string;
  onlyBestsellers?: boolean;
  onlyOffers?: boolean;
  title?: string;
  subtitle?: string;
  emptyTitle?: string;
  emptyBody?: string;
}) {
  const [query, setQuery] = useState(initialQuery);
  const { rememberSearch } = useShop();

  useEffect(() => {
    if (initialQuery.trim()) rememberSearch(initialQuery);
  }, [initialQuery, rememberSearch]);

  // Keep the search box responsive while the catalogue re-filters.
  const deferredQuery = useDeferredValue(query);
  const [categoryId, setCategoryId] = useState(initialCategoryId);
  const [inStockOnly, setInStockOnly] = useState(false);
  const [sort, setSort] = useState<Sort>("featured");
  const [limit, setLimit] = useState(PAGE_SIZE);
  const sentinel = useRef<HTMLDivElement | null>(null);

  const categoryNameById = useMemo(
    () => new Map(categories.map((category) => [category.id, category.name])),
    [categories],
  );

  // Student-friendly order in the dropdown: snacks, skincare, then the rest.
  const orderedCategories = useMemo(
    () =>
      [...categories].sort(
        (a, b) =>
          studentPriority(b.name) - studentPriority(a.name) ||
          a.sortOrder - b.sortOrder ||
          a.name.localeCompare(b.name),
      ),
    [categories],
  );

  // A phone only needs the first screenful; the rest streams in as you scroll.
  // Rendering all 139 cards at once cost ~130ms of hydration on mid-range phones.
  useEffect(() => {
    setLimit(PAGE_SIZE);
  }, [deferredQuery, categoryId, inStockOnly, sort]);

  const visible = useMemo(() => {
    const list = products.filter((product) => {
      if (onlyBestsellers && !product.isBestseller) return false;
      if (onlyOffers && product.mrp <= product.price) return false;
      if (categoryId !== "all" && product.categoryId !== categoryId) return false;
      if (inStockOnly && (!product.inStock || product.stockQty <= 0)) return false;
      const categoryName = categoryNameById.get(product.categoryId) ?? "";
      if (!productMatches(product, categoryName, deferredQuery)) return false;
      return true;
    });
    const sorted = [...list];
    switch (sort) {
      case "price-asc": sorted.sort((a, b) => a.price - b.price); break;
      case "price-desc": sorted.sort((a, b) => b.price - a.price); break;
      case "discount": sorted.sort((a, b) => (b.mrp - b.price) / b.mrp - (a.mrp - a.price) / a.mrp); break;
      case "newest": sorted.sort((a, b) => b.createdAt.localeCompare(a.createdAt)); break;
      default: {
        // With an active search, exact matches outrank related-group members
        // (milk before lassi/bread); the student-picks order breaks ties.
        const searchScoreById = new Map<string, number>();
        if (deferredQuery.trim()) {
          for (const product of list) {
            searchScoreById.set(
              product.id,
              productSearchScore(product, categoryNameById.get(product.categoryId) ?? "", deferredQuery),
            );
          }
        }
        sorted.sort((a, b) => {
          const scoreDiff = (searchScoreById.get(b.id) ?? 0) - (searchScoreById.get(a.id) ?? 0);
          if (scoreDiff !== 0) return scoreDiff;
          return compareStudentPicks(a, b, (product) => categoryNameById.get(product.categoryId) ?? "");
        });
      }
    }
    return sorted;
  }, [products, categoryNameById, deferredQuery, categoryId, inStockOnly, sort, onlyBestsellers, onlyOffers]);

  const shown = useMemo(() => visible.slice(0, limit), [visible, limit]);

  useEffect(() => {
    const node = sentinel.current;
    if (!node || limit >= visible.length) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setLimit((current) => Math.min(current + PAGE_SIZE, visible.length));
        }
      },
      { rootMargin: "500px 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [limit, visible.length]);

  const filtersActive =
    Boolean(deferredQuery.trim()) || inStockOnly || (initialCategoryId === "all" && categoryId !== "all");

  const clearFilters = () => {
    setQuery("");
    setCategoryId(initialCategoryId);
    setInStockOnly(false);
  };

  // Only a deep-linked search/category gets a way back; plain /shop stays clean.
  const hasContext = Boolean(initialQuery.trim()) || initialCategoryId !== "all";
  const canPickCategory = initialCategoryId === "all";

  // Custom empty copy (e.g. bestsellers/offers) only applies to the untouched
  // catalogue; an active search/filter keeps the default "Nothing found" copy.
  const useCustomEmpty =
    !filtersActive && (emptyTitle !== undefined || emptyBody !== undefined);

  const chipBase =
    "flex h-11 shrink-0 items-center rounded-full border px-3.5 text-xs font-medium transition active:scale-95";
  const chipActive = "border-accent bg-accent text-accent-text";
  const chipIdle = "border-line/60 bg-surface2 text-muted hover:text-text";

  const inStockToggle = (
    <button
      type="button"
      onClick={() => setInStockOnly((value) => !value)}
      aria-pressed={inStockOnly}
      className={cn(chipBase, "gap-1.5", inStockOnly ? chipActive : chipIdle)}
    >
      <span aria-hidden="true" className={cn("h-1.5 w-1.5 rounded-full", inStockOnly ? "bg-accent-text" : "bg-muted/60")} />
      In stock
    </button>
  );

  return (
    <div className="flex flex-col gap-3 sm:gap-4">
      <header className="flex items-center gap-2.5 sm:gap-3">
        {hasContext ? (
          <BackButton
            href="/"
            compact
            label=""
            className="min-h-11 shrink-0 border-transparent bg-transparent shadow-none hover:border-transparent hover:bg-surface2"
          />
        ) : null}
        <Image
          src="/brand/v4/logo-master.png"
          alt=""
          width={36}
          height={36}
          sizes="36px"
          className="h-9 w-9 shrink-0 rounded-lg object-contain"
        />
        <div className="min-w-0 flex-1">
          <h1 className="truncate font-display text-xl font-bold tracking-tight sm:text-2xl">{title}</h1>
          <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-muted sm:text-xs">
            {subtitle ??
              (sort === "featured" && !deferredQuery.trim()
                ? "Snacks, skincare and hostel essentials first"
                : "Delivery to every hostel")}
          </p>
        </div>
        <p
          aria-live="polite"
          className="shrink-0 self-start rounded-full border border-line/60 bg-surface2 px-2.5 py-1 text-[11px] font-medium text-muted sm:text-xs"
        >
          {visible.length} {visible.length === 1 ? "item" : "items"}
        </p>
      </header>

      <div className="sticky top-[calc(3.25rem+env(safe-area-inset-top))] z-20 -mx-3 flex flex-col gap-2 border-b border-line/60 bg-bg/80 px-3 py-2 backdrop-blur-xl sm:top-[calc(3.5rem+env(safe-area-inset-top))] sm:-mx-5 sm:px-5">
        <SearchSuggest
          value={query}
          onChange={setQuery}
          onSubmit={(term) => rememberSearch(term)}
          onSelect={() => { if (query.trim()) rememberSearch(query.trim()); }}
          onBlur={() => rememberSearch(query)}
          products={products}
          placeholder="Search products"
          ariaLabel="Search products"
          formClassName="transition focus-within:border-accent/60 focus-within:ring-2 focus-within:ring-accent/15"
        />

        <div className="flex items-center gap-2">
          {canPickCategory ? (
            <div
              role="group"
              aria-label="Filter by category"
              className="flex min-w-0 flex-1 flex-nowrap items-center gap-1.5 overflow-x-auto px-0.5 py-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            >
              <button
                type="button"
                onClick={() => setCategoryId("all")}
                aria-pressed={categoryId === "all"}
                className={cn(chipBase, categoryId === "all" ? chipActive : chipIdle)}
              >
                All
              </button>
              {orderedCategories.map((category) => (
                <button
                  key={category.id}
                  type="button"
                  onClick={() => setCategoryId(category.id)}
                  aria-pressed={categoryId === category.id}
                  className={cn(chipBase, categoryId === category.id ? chipActive : chipIdle)}
                >
                  {category.name}
                </button>
              ))}
              {inStockToggle}
            </div>
          ) : (
            <>
              {inStockToggle}
              <span aria-hidden="true" className="min-w-0 flex-1" />
            </>
          )}

          {filtersActive ? (
            <button
              type="button"
              onClick={clearFilters}
              className="min-h-11 shrink-0 rounded-full px-1.5 text-xs font-semibold text-accent transition hover:text-accent/80 active:scale-95"
            >
              Clear
            </button>
          ) : null}

          <div className="relative shrink-0">
            <select
              value={sort}
              onChange={(event) => setSort(event.target.value as Sort)}
              aria-label="Sort products"
              className="h-11 max-w-[8.75rem] appearance-none truncate rounded-full border border-line/60 bg-surface2 pl-3.5 pr-8 text-xs font-medium transition hover:bg-line/60"
            >
              {SORTS.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
            <span aria-hidden="true" className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[8px] leading-none text-muted">▼</span>
          </div>
        </div>
      </div>

      {visible.length === 0 ? (
        <EmptyState
          title={useCustomEmpty ? (emptyTitle ?? "Nothing found") : "Nothing found"}
          body={
            useCustomEmpty
              ? (emptyBody ?? "Try another search or clear the filters.")
              : "Try another search or clear the filters."
          }
          action={
            useCustomEmpty ? (
              <ButtonLink href="/shop">Browse shop</ButtonLink>
            ) : (
              <button
                type="button"
                onClick={clearFilters}
                className="inline-flex min-h-11 items-center rounded-full px-3 text-sm font-semibold text-accent transition hover:text-accent/80"
              >
                Clear filters
              </button>
            )
          }
        />
      ) : (
        <>
          <ProductGrid products={shown} />
          {limit < visible.length ? (
            <div ref={sentinel} className="flex flex-col items-center gap-2 py-3">
              <button
                type="button"
                onClick={() => setLimit((current) => Math.min(current + PAGE_SIZE, visible.length))}
                className="h-11 w-full rounded-xl bg-surface2 px-5 text-sm font-semibold transition hover:bg-line/70 active:scale-[0.98] sm:w-auto"
              >
                Show more products
              </button>
              <span className="text-[11px] text-muted">
                Showing {shown.length} of {visible.length}
              </span>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
