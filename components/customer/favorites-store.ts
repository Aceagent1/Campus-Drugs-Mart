"use client";

import { useSyncExternalStore } from "react";

const KEY = "cdm.favorites.v1";
const EMPTY: string[] = [];

let favorites: string[] = EMPTY;
let loaded = false;
const listeners = new Set<() => void>();

function load(): void {
  if (loaded || typeof window === "undefined") return;
  loaded = true;
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return;
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      favorites = parsed.filter((id): id is string => typeof id === "string").slice(0, 60);
    }
  } catch {
    /* storage unavailable */
  }
}

function persist(): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(favorites));
  } catch {
    /* storage unavailable */
  }
}

function emit(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  load();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): string[] {
  load();
  return favorites;
}

function getServerSnapshot(): string[] {
  return EMPTY;
}

export function toggleFavorite(productId: string): void {
  load();
  favorites = favorites.includes(productId)
    ? favorites.filter((id) => id !== productId)
    : [productId, ...favorites].slice(0, 60);
  persist();
  emit();
  try {
    navigator.vibrate?.(8);
  } catch {
    /* not supported */
  }
}

/** Hearts live in their own store so cart updates never re-render the grid. */
export function useFavorites(): string[] {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
