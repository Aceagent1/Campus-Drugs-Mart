"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { ArrowRightIcon, PillIcon, SearchIcon } from "@/components/ui/icons";
import { cn } from "@/lib/cn";
import { formatPaise } from "@/lib/money";
import { ProductImage } from "@/components/ui/product-image";
import { rankSuggestions } from "@/lib/search";
import type { Product } from "@/types";

const MAX_SUGGESTIONS = 6;

// Loaded once, on first focus, and shared by every search box on the page.
let catalogCache: Product[] | null = null;
let catalogRequest: Promise<Product[]> | null = null;

function loadCatalogProducts(): Promise<Product[]> {
  if (catalogCache) return Promise.resolve(catalogCache);
  catalogRequest =
    catalogRequest ??
    (async () => {
      const response = await fetch("/api/catalog", { cache: "no-store" });
      const body = (await response.json()) as { ok?: boolean; data?: { products?: Product[] } };
      const products = body.ok && Array.isArray(body.data?.products) ? body.data.products : [];
      catalogCache = products;
      return products;
    })();
  const request = catalogRequest;
  void request
    .finally(() => {
      if (catalogRequest === request) catalogRequest = null;
    })
    .catch(() => {
      /* the caller handles the error; allow a retry on the next focus */
    });
  return request;
}

function useSuggestProducts(provided?: Product[]) {
  const [products, setProducts] = useState<Product[]>(catalogCache ?? []);
  const requested = useRef(Boolean(catalogCache));

  const load = useCallback(() => {
    if (provided || requested.current) return;
    requested.current = true;
    void loadCatalogProducts().then(setProducts).catch(() => setProducts([]));
  }, [provided]);

  return { products: provided ?? products, load };
}

function Highlight({ text, term }: { text: string; term: string }) {
  const needle = term.trim().toLowerCase();
  if (!needle) return <>{text}</>;

  const parts: React.ReactNode[] = [];
  const lower = text.toLowerCase();
  let cursor = 0;
  let found = lower.indexOf(needle, cursor);
  while (found !== -1) {
    if (found > cursor) parts.push(text.slice(cursor, found));
    parts.push(
      <mark key={found} className="rounded-sm bg-accent/20 text-text">
        {text.slice(found, found + needle.length)}
      </mark>,
    );
    cursor = found + needle.length;
    found = lower.indexOf(needle, cursor);
  }
  parts.push(text.slice(cursor));
  return <>{parts}</>;
}

export interface SearchSuggestProps {
  value: string;
  onChange: (value: string) => void;
  /** Called for Enter with no highlighted row and for the "See all results" row. */
  onSubmit: (value: string) => void;
  /** Called when a product suggestion is chosen (before its Link navigates). */
  onSelect?: (product: Product) => void;
  onBlur?: () => void;
  /** Pass the local catalogue to skip the lazy /api/catalog fetch. */
  products?: Product[];
  placeholder?: string;
  ariaLabel?: string;
  className?: string;
  /** Lets each storefront experience style the field without forking search logic. */
  formClassName?: string;
  inputClassName?: string;
  iconClassName?: string;
  dropdownClassName?: string;
}

/** Compact search field with ranked, keyboard-navigable product suggestions. */
export function SearchSuggest({
  value,
  onChange,
  onSubmit,
  onSelect,
  onBlur: onBlurCallback,
  products: providedProducts,
  placeholder = "Search products…",
  ariaLabel = "Search products",
  className,
  formClassName,
  inputClassName,
  iconClassName,
  dropdownClassName,
}: SearchSuggestProps) {
  const router = useRouter();
  const listId = useId();
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const { products, load } = useSuggestProducts(providedProducts);

  const suggestions = useMemo(
    () => rankSuggestions(products, value, MAX_SUGGESTIONS),
    [products, value],
  );
  const showDropdown = open && value.trim().length > 0;
  const seeAllIndex = suggestions.length;

  useEffect(() => setActive(-1), [value]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!wrapperRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  const submit = useCallback(() => {
    const clean = value.trim();
    if (!clean) return;
    setOpen(false);
    setActive(-1);
    onSubmit(clean);
  }, [onSubmit, value]);

  const select = useCallback(
    (product: Product) => {
      setOpen(false);
      setActive(-1);
      onSelect?.(product);
    },
    [onSelect],
  );

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      if (!value.trim()) return;
      event.preventDefault();
      setOpen(true);
      setActive((current) => (current + 1) % (seeAllIndex + 1));
    } else if (event.key === "ArrowUp") {
      if (!value.trim()) return;
      event.preventDefault();
      setOpen(true);
      setActive((current) => (current <= 0 ? seeAllIndex : current - 1));
    } else if (event.key === "Escape") {
      if (!open) return;
      event.preventDefault();
      setOpen(false);
      setActive(-1);
    } else if (event.key === "Enter") {
      if (active >= 0 && active < suggestions.length) {
        event.preventDefault();
        const product = suggestions[active].product;
        select(product);
        router.push(`/product/${product.slug}`);
      } else if (active === seeAllIndex) {
        event.preventDefault();
        submit();
      }
      // With no highlighted row the form submits normally.
    }
  };

  return (
    <div
      ref={wrapperRef}
      className={cn("relative min-w-0", className)}
      onBlur={(event) => {
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
        setOpen(false);
        setActive(-1);
        onBlurCallback?.();
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
        className={cn(
          "relative flex h-11 items-center rounded-xl border border-line bg-surface transition focus-within:border-accent/60 focus-within:ring-2 focus-within:ring-accent/15",
          formClassName,
        )}
      >
        <span
          aria-hidden="true"
          className="pointer-events-none absolute left-3 top-1/2 grid -translate-y-1/2 place-items-center"
        >
          <SearchIcon size={16} className={cn("shrink-0 text-muted", iconClassName)} />
        </span>
        <input
          type="search"
          value={value}
          onChange={(event) => {
            onChange(event.target.value);
            load();
            setOpen(true);
          }}
          onFocus={() => {
            load();
            setOpen(true);
          }}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
          aria-label={ariaLabel}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={showDropdown}
          aria-controls={showDropdown ? listId : undefined}
          aria-activedescendant={
            showDropdown && active >= 0 ? `${listId}-${active}` : undefined
          }
          autoComplete="off"
          className={cn("h-full w-full min-w-0 bg-transparent pl-11 pr-3 text-sm outline-none placeholder:text-muted", inputClassName)}
        />
      </form>

      {showDropdown ? (
        <ul
          id={listId}
          role="listbox"
          aria-label="Product suggestions"
          className={cn("absolute inset-x-0 top-[calc(100%+6px)] z-50 max-h-[min(22rem,60vh)] overflow-y-auto overscroll-contain rounded-xl border border-line bg-surface p-1 shadow-xl", dropdownClassName)}
        >
          {suggestions.map((suggestion, index) => {
            const product = suggestion.product;
            const unavailable = !product.inStock || product.stockQty <= 0;
            return (
              <li
                key={product.id}
                id={`${listId}-${index}`}
                role="option"
                aria-selected={active === index}
              >
                <Link
                  href={`/product/${product.slug}`}
                  onClick={() => select(product)}
                  onMouseEnter={() => setActive(index)}
                  className={cn(
                    "flex min-h-11 items-center gap-2 rounded-lg px-2.5 text-sm transition",
                    active === index ? "bg-surface2" : "hover:bg-surface2",
                  )}
                >
                  {product.imageUrl ? (
                    <span className="grid h-9 w-9 shrink-0 place-items-center overflow-hidden rounded-lg bg-surface2">
                      {/* Optimized 36px thumb (srcset) instead of full-size photo. */}
                      <ProductImage product={product} sizes="36px" className="h-full w-full" />
                    </span>
                  ) : (
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-surface2 text-muted">
                      <PillIcon size={15} />
                    </span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">
                      <Highlight text={product.name} term={suggestion.match} />
                    </span>
                    <span className="block truncate text-[10px] leading-tight text-muted">
                      {unavailable ? "Out of stock" : product.unit}
                    </span>
                  </span>
                  <span className="shrink-0 font-mono text-xs font-semibold">{formatPaise(product.price)}</span>
                </Link>
              </li>
            );
          })}
          <li
            id={`${listId}-${seeAllIndex}`}
            role="option"
            aria-selected={active === seeAllIndex}
          >
            <button
              type="button"
              onClick={submit}
              onMouseEnter={() => setActive(seeAllIndex)}
              className={cn(
                "flex min-h-11 w-full items-center gap-2 rounded-lg px-2.5 text-left text-sm transition",
                active === seeAllIndex ? "bg-surface2" : "hover:bg-surface2",
              )}
            >
              <ArrowRightIcon size={15} className="shrink-0 text-accent" />
              <span className="min-w-0 truncate">See all results for “{value.trim()}”</span>
            </button>
          </li>
        </ul>
      ) : null}
    </div>
  );
}
