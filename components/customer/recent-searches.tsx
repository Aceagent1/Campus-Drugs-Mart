"use client";

import Link from "next/link";
import { ClockIcon } from "@/components/ui/icons";
import { useShop } from "./store";

const TRENDING = ["chips", "chocolate", "cold", "pain relief", "energy drink"];

/** Flipkart-style compact search rail; falls back to trending terms on a fresh device. */
export function RecentSearches() {
  const { recentSearches, hydrated, rememberSearch, clearSearches } = useShop();
  const terms = hydrated && recentSearches.length > 0 ? recentSearches : TRENDING;
  const isRecent = hydrated && recentSearches.length > 0;

  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center justify-between px-3">
        <h2 className="text-[13px] font-bold">{isRecent ? "Recent searches" : "Trending"}</h2>
        {isRecent ? (
          <button
            type="button"
            onClick={clearSearches}
            className="text-[11px] font-semibold text-accent"
          >
            Clear
          </button>
        ) : null}
      </div>
      <div className="no-scrollbar -mx-3 flex gap-2 overflow-x-auto px-3 pb-1">
        {terms.map((term) => (
          <Link
            key={term}
            href={`/shop?q=${encodeURIComponent(term)}`}
            onClick={() => rememberSearch(term)}
            className="flex h-11 shrink-0 items-center gap-1.5 rounded-full border border-line bg-surface px-3 text-xs text-muted transition hover:border-accent hover:text-text active:scale-95"
          >
            <ClockIcon size={13} className="shrink-0 text-muted" />
            <span className="max-w-[120px] truncate">{term}</span>
          </Link>
        ))}
      </div>
    </section>
  );
}
