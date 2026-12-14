"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CloseIcon, SearchIcon } from "@/components/ui/icons";
import { filterDestinations, type HubDestination } from "./destinations";

/** Opens on Ctrl+K / Cmd+K from anywhere the hook is mounted. */
export function useCommandPaletteShortcut(onOpen: () => void): void {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        onOpen();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onOpen]);
}

/**
 * The Ctrl+K jump palette. Mount it only while open ({open && <CommandPalette/>})
 * so every mount starts with a fresh query. Items arrive role-filtered from
 * the caller. Keyboard: ↑/↓ move, Enter opens, Esc closes. Opacity-only
 * motion, so prefers-reduced-motion needs nothing extra.
 */
export function CommandPalette({
  destinations,
  onClose,
}: {
  destinations: HubDestination[];
  onClose: () => void;
}) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);

  const filtered = useMemo(() => filterDestinations(destinations, query), [destinations, query]);
  const active = Math.min(activeIndex, Math.max(0, filtered.length - 1));

  const go = (destination: HubDestination) => {
    // Website preview (D-024): set the marker the shop's back bar checks.
    if (destination.id === "website") {
      try {
        sessionStorage.setItem("cdm-via-hub", "1");
      } catch {
        // sessionStorage unavailable — navigation still works.
      }
    }
    onClose();
    router.push(destination.href);
  };

  const onInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((index) => Math.min(index + 1, Math.max(0, filtered.length - 1)));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((index) => Math.max(index - 1, 0));
    } else if (event.key === "Enter") {
      event.preventDefault();
      const destination = filtered[active];
      if (destination) go(destination);
    } else if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    }
  };

  return (
    <div data-lenis-prevent className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-[10vh]" role="dialog" aria-modal="true" aria-label="Jump to a screen">
      <button
        type="button"
        aria-label="Close jump menu"
        onClick={onClose}
        className="absolute inset-0 bg-ink/60"
      />
      <div className="relative w-full max-w-lg overflow-hidden rounded-2xl border border-border bg-surface-elevated shadow-sm transition-opacity duration-150">
        <div className="flex items-center gap-2 border-b border-border px-3">
          <SearchIcon size={18} className="shrink-0 text-text-muted" />
          <input
            ref={inputRef}
            autoFocus
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={onInputKeyDown}
            placeholder="Jump to a screen…"
            aria-label="Search screens"
            autoComplete="off"
            className="h-12 min-w-0 flex-1 bg-transparent text-sm text-text outline-none placeholder:text-text-muted"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-text-muted hover:bg-surface-subtle hover:text-text"
          >
            <CloseIcon size={16} />
          </button>
        </div>
        <div role="listbox" aria-label="Screens" data-lenis-prevent className="scroll-slim max-h-[min(24rem,60dvh)] space-y-1 overflow-y-auto overscroll-contain p-2">
          {filtered.map((destination, index) => (
            <button
              key={destination.id}
              type="button"
              role="option"
              aria-selected={index === active}
              onMouseEnter={() => setActiveIndex(index)}
              onClick={() => go(destination)}
              className={`flex min-h-11 w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left ${
                index === active ? "bg-pine text-cream" : "text-text hover:bg-surface-subtle"
              }`}
            >
              <span className="min-w-0">
                <span className="block truncate text-sm font-semibold">{destination.label}</span>
                <span className={`block truncate text-xs ${index === active ? "" : "text-text-muted"}`}>
                  {destination.hint}
                </span>
              </span>
              <span
                className={`shrink-0 font-mono text-[11px] ${index === active ? "" : "text-text-muted"}`}
              >
                {destination.href}
              </span>
            </button>
          ))}
          {filtered.length === 0 ? (
            <p className="px-3 py-6 text-center text-sm text-text-muted">No screen matches “{query}”.</p>
          ) : null}
        </div>
        <p className="hidden border-t border-border px-4 py-2 text-[11px] text-text-muted sm:block">
          ↑↓ to move · Enter to open · Esc to close
        </p>
      </div>
    </div>
  );
}
