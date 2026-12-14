"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { Product } from "@/types";

export interface CartLine {
  productId: string;
  qty: number;
}

export interface CustomerProfile {
  name: string;
  phone: string;
}

export interface SavedOrder {
  ref: string;
  token: string;
  total: number;
  status: string;
  createdAt: string;
  hostelId: string;
  items: { productId: string; qty: number }[];
}

interface ShopState {
  hydrated: boolean;
  cart: CartLine[];
  cartCount: number;
  customer: CustomerProfile | null;
  orders: SavedOrder[];
  recent: Product[];
  recentSearches: string[];
  markViewed: (product: Product) => void;
  rememberSearch: (term: string) => void;
  clearSearches: () => void;
  addItem: (productId: string, qty?: number) => void;
  setQty: (productId: string, qty: number) => void;
  removeItem: (productId: string) => void;
  clearCart: () => void;
  saveCustomer: (profile: CustomerProfile) => void;
  rememberOrder: (order: SavedOrder) => void;
}

const CART_KEY = "cdm.cart.v1";
const CUSTOMER_KEY = "cdm.customer.v1";
const ORDERS_KEY = "cdm.orders.v1";
const RECENT_KEY = "cdm.recent.v1";
const SEARCHES_KEY = "cdm.searches.v1";

function tapFeedback(): void {
  try {
    navigator.vibrate?.(8);
  } catch {
    /* not supported */
  }
}

const ShopContext = createContext<ShopState | null>(null);

function readJson<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage full or blocked - the app still works for this session */
  }
}

export function AppProviders({ children }: { children: React.ReactNode }) {
  const [hydrated, setHydrated] = useState(false);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [customer, setCustomer] = useState<CustomerProfile | null>(null);
  const [orders, setOrders] = useState<SavedOrder[]>([]);
  const [recent, setRecent] = useState<Product[]>([]);
  const [recentSearches, setRecentSearches] = useState<string[]>([]);

  useEffect(() => {
    const storedCart = readJson<CartLine[]>(CART_KEY);
    if (Array.isArray(storedCart)) {
      setCart(
        storedCart
          .filter((line) => line && typeof line.productId === "string" && Number.isFinite(line.qty))
          .map((line) => ({ productId: line.productId, qty: Math.min(20, Math.max(1, Math.round(line.qty))) })),
      );
    }
    const storedCustomer = readJson<CustomerProfile>(CUSTOMER_KEY);
    if (storedCustomer && typeof storedCustomer.name === "string" && typeof storedCustomer.phone === "string") {
      setCustomer(storedCustomer);
    }
    const storedOrders = readJson<SavedOrder[]>(ORDERS_KEY);
    if (Array.isArray(storedOrders)) setOrders(storedOrders);
    const storedRecent = readJson<Product[]>(RECENT_KEY);
    if (Array.isArray(storedRecent)) {
      setRecent(
        storedRecent
          .filter((item) => item && typeof item.id === "string" && typeof item.slug === "string")
          .slice(0, 12),
      );
    }
    const storedSearches = readJson<string[]>(SEARCHES_KEY);
    if (Array.isArray(storedSearches)) {
      setRecentSearches(
        storedSearches.filter((item): item is string => typeof item === "string").slice(0, 8),
      );
    }
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (hydrated) writeJson(CART_KEY, cart);
  }, [cart, hydrated]);

  useEffect(() => {
    if (hydrated && customer) writeJson(CUSTOMER_KEY, customer);
  }, [customer, hydrated]);

  useEffect(() => {
    if (hydrated) writeJson(ORDERS_KEY, orders);
  }, [orders, hydrated]);

  useEffect(() => {
    if (hydrated) writeJson(RECENT_KEY, recent);
  }, [recent, hydrated]);

  useEffect(() => {
    if (hydrated) writeJson(SEARCHES_KEY, recentSearches);
  }, [recentSearches, hydrated]);

  const addItem = useCallback((productId: string, qty = 1) => {
    tapFeedback();
    setCart((current) => {
      const existing = current.find((line) => line.productId === productId);
      if (existing) {
        return current.map((line) =>
          line.productId === productId ? { ...line, qty: Math.min(20, line.qty + qty) } : line,
        );
      }
      return [...current, { productId, qty: Math.min(20, Math.max(1, qty)) }];
    });
  }, []);

  const setQty = useCallback((productId: string, qty: number) => {
    setCart((current) => {
      if (qty <= 0) return current.filter((line) => line.productId !== productId);
      return current.map((line) =>
        line.productId === productId ? { ...line, qty: Math.min(20, Math.round(qty)) } : line,
      );
    });
  }, []);

  const removeItem = useCallback((productId: string) => {
    setCart((current) => current.filter((line) => line.productId !== productId));
  }, []);

  const clearCart = useCallback(() => setCart([]), []);

  const markViewed = useCallback((product: Product) => {
    setRecent((current) => [product, ...current.filter((item) => item.id !== product.id)].slice(0, 12));
  }, []);

  const rememberSearch = useCallback((term: string) => {
    const clean = term.trim().slice(0, 40);
    if (!clean) return;
    setRecentSearches((current) =>
      [clean, ...current.filter((item) => item.toLowerCase() !== clean.toLowerCase())].slice(0, 8),
    );
  }, []);

  const clearSearches = useCallback(() => setRecentSearches([]), []);

  const saveCustomer = useCallback((profile: CustomerProfile) => {
    setCustomer({ name: profile.name.trim(), phone: profile.phone.trim() });
  }, []);

  const rememberOrder = useCallback((order: SavedOrder) => {
    setOrders((current) => [order, ...current.filter((o) => o.ref !== order.ref)].slice(0, 20));
  }, []);

  const value = useMemo<ShopState>(
    () => ({
      hydrated,
      cart,
      cartCount: cart.reduce((sum, line) => sum + line.qty, 0),
      customer,
      orders,
      recent,
      recentSearches,
      markViewed,
      rememberSearch,
      clearSearches,
      addItem,
      setQty,
      removeItem,
      clearCart,
      saveCustomer,
      rememberOrder,
    }),
    [
      hydrated,
      cart,
      customer,
      orders,
      recent,
      recentSearches,
      markViewed,
      rememberSearch,
      clearSearches,
      addItem,
      setQty,
      removeItem,
      clearCart,
      saveCustomer,
      rememberOrder,
    ],
  );

  return <ShopContext.Provider value={value}>{children}</ShopContext.Provider>;
}

export function useShop(): ShopState {
  const context = useContext(ShopContext);
  if (!context) throw new Error("useShop must be used inside <AppProviders>");
  return context;
}
