"use client";

import { useCallback, useEffect, useState } from "react";
import type { Category, Hostel, Product, Settings } from "@/types";

export interface CatalogData {
  categories: Category[];
  products: Product[];
  hostels: Hostel[];
  settings: Settings;
  mode: "mock" | "supabase";
  paymentMethods: {
    cod: boolean;
  };
}

/**
 * Short-lived client cache. It is deliberately NOT permanent: the owner can
 * change payment methods, prices or delivery settings from the admin panel at
 * any time, and a client-side navigation must not keep showing the old shop
 * forever. After this window the next mount refetches from the server.
 */
const CACHE_TTL_MS = 30_000;

let cache: CatalogData | null = null;
let cacheAt = 0;
let inflight: Promise<CatalogData> | null = null;

/** Drop the cache immediately, e.g. after an admin save in the same tab. */
export function invalidateCatalog(): void {
  cache = null;
  cacheAt = 0;
}

async function fetchCatalog(): Promise<CatalogData> {
  const response = await fetch("/api/catalog", { cache: "no-store" });
  const body = (await response.json()) as { ok: boolean; data?: CatalogData; error?: { message: string } };
  if (!response.ok || !body.ok || !body.data) {
    throw new Error(body.error?.message ?? "Could not load the shop.");
  }
  cache = body.data;
  cacheAt = Date.now();
  return body.data;
}

function cacheIsFresh(): boolean {
  return cache !== null && Date.now() - cacheAt < CACHE_TTL_MS;
}

export function useCatalog() {
  const [data, setData] = useState<CatalogData | null>(cache);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(!cache);

  const load = useCallback(async (force = false) => {
    if (!force && cacheIsFresh()) {
      setData(cache);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      inflight = inflight ?? fetchCatalog();
      const result = await inflight;
      setData(result);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load the shop.");
    } finally {
      inflight = null;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Coming back to a long-idle tab should not keep an old menu or payment
  // method list. Refetch once the short cache window has passed.
  useEffect(() => {
    const refresh = () => {
      if (!cacheIsFresh()) void load(true);
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [load]);

  return { data, error, loading, reload: () => load(true) };
}

export function productById(data: CatalogData | null, productId: string): Product | undefined {
  return data?.products.find((product) => product.id === productId);
}
