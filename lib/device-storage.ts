/**
 * Device storage owned by Campus Drugs Mart.
 *
 * The customer storefront keeps everything in the browser: there is no customer
 * account, sign-in or cross-device sync. This module is the single inventory of
 * those keys so "clear my data" can remove exactly what the app owns without
 * touching unrelated data on the same origin, cookies, or other origins.
 *
 * Only the admin/staff session cookie (`cdm_session`) is a cookie. It is
 * HttpOnly, so JavaScript can neither read nor clear it - that is deliberate.
 */

export type StorageScope = "local" | "session";

/** The small part of the Storage API this module needs (and can fake in tests). */
export interface StorageLike {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** The small part of CacheStorage this module needs. */
export interface CacheStorageLike {
  keys(): Promise<string[]>;
  delete(cacheName: string): Promise<boolean>;
}

export interface ClearDeviceDataOptions {
  /** Pass a fake in tests. `null` means "storage unavailable". */
  localStorage?: StorageLike | null;
  sessionStorage?: StorageLike | null;
  caches?: CacheStorageLike | null;
}

export interface ClearDeviceDataResult {
  removedLocalStorageKeys: string[];
  removedSessionStorageKeys: string[];
  deletedCaches: string[];
  failedCaches: string[];
}

/**
 * Friendly first-visit note dismissal. It is written only when the customer
 * taps OK, so clearing device data brings the note back once.
 */
export const WELCOME_STORAGE_KEY = "cdm.welcome.v1";

/** Exact localStorage keys written by the customer and staff apps. */
export const OWNED_LOCAL_STORAGE_KEYS = [
  "cdm.cart.v1",
  "cdm.customer.v1",
  WELCOME_STORAGE_KEY,
  // Earlier builds/notes used this name for the same device-local profile.
  "cdm.profile.v1",
  "cdm.orders.v1",
  "cdm.recent.v1",
  "cdm.searches.v1",
  "cdm.favorites.v1",
  "cdm.referral.v1",
  // Proof of a past order for the guest Campus Coins wallet.
  "cdm.referral.token.v1",
  // v2 was only written by a theme-preview script; remove it if it is there.
  "cdm.install.prompt.v1",
  "cdm.install.prompt.v2",
  // Staff delivery console only: sound/browser alert preference.
  "campus-mart-staff-alerts",
] as const;

/** Theme overrides are stored per base theme id, e.g. `cdm-mode:midnight`. */
export const OWNED_LOCAL_STORAGE_PREFIXES = ["cdm-mode:"] as const;

/** Exact sessionStorage keys. */
export const OWNED_SESSION_STORAGE_KEYS = ["cdm.checkout.key", "cdm-via-hub"] as const;

/** Announcement dismissals are per announcement text hash. */
export const OWNED_SESSION_STORAGE_PREFIXES = ["cdm-announcement-dismissed:"] as const;

/** The service worker owns every cache whose name starts with this prefix. */
export const OWNED_CACHE_PREFIXES = ["cdm-nav-"] as const;

const LOCAL_KEYS = new Set<string>(OWNED_LOCAL_STORAGE_KEYS);
const SESSION_KEYS = new Set<string>(OWNED_SESSION_STORAGE_KEYS);

function hasPrefix(key: string, prefixes: readonly string[]): boolean {
  return prefixes.some((prefix) => key.startsWith(prefix));
}

export function isOwnedStorageKey(key: string, scope: StorageScope): boolean {
  if (scope === "local") {
    return LOCAL_KEYS.has(key) || hasPrefix(key, OWNED_LOCAL_STORAGE_PREFIXES);
  }
  return SESSION_KEYS.has(key) || hasPrefix(key, OWNED_SESSION_STORAGE_PREFIXES);
}

/** Pure helper: filter any key list down to app-owned keys, preserving order. */
export function selectOwnedStorageKeys(
  keys: Iterable<string>,
  scope: StorageScope,
): string[] {
  const selected: string[] = [];
  const seen = new Set<string>();
  for (const key of keys) {
    if (typeof key !== "string" || seen.has(key)) continue;
    if (!isOwnedStorageKey(key, scope)) continue;
    seen.add(key);
    selected.push(key);
  }
  return selected;
}

export function isOwnedCacheName(name: string): boolean {
  return hasPrefix(name, OWNED_CACHE_PREFIXES);
}

function defaultLocalStorage(): StorageLike | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

function defaultSessionStorage(): StorageLike | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage ?? null;
  } catch {
    return null;
  }
}

function defaultCacheStorage(): CacheStorageLike | null {
  if (typeof window === "undefined") return null;
  try {
    return window.caches ?? null;
  } catch {
    return null;
  }
}

/** Read the key names currently in a Storage object without trusting its state. */
export function listStorageKeys(storage: StorageLike): string[] {
  try {
    const keys: string[] = [];
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (typeof key === "string") keys.push(key);
    }
    return keys;
  } catch {
    return [];
  }
}

function removeOwnedKeys(storage: StorageLike | null, scope: StorageScope): string[] {
  if (!storage) return [];
  const owned = selectOwnedStorageKeys(listStorageKeys(storage), scope);
  const removed: string[] = [];
  for (const key of owned) {
    try {
      storage.removeItem(key);
      removed.push(key);
    } catch {
      // One locked/blocked key must not stop the rest of the cleanup.
    }
  }
  return removed;
}

async function deleteOwnedCaches(
  storage: CacheStorageLike | null,
): Promise<{ deleted: string[]; failed: string[] }> {
  if (!storage) return { deleted: [], failed: [] };

  let names: string[];
  try {
    names = await storage.keys();
  } catch {
    return { deleted: [], failed: [] };
  }

  const deleted: string[] = [];
  const failed: string[] = [];
  for (const name of names) {
    if (!isOwnedCacheName(name)) continue;
    try {
      if (await storage.delete(name)) deleted.push(name);
    } catch {
      failed.push(name);
    }
  }
  return { deleted, failed };
}

/**
 * Remove the app's localStorage, sessionStorage and Cache Storage entries.
 *
 * Deliberately does not touch:
 *  - HttpOnly `cdm_session` (auth) cookies - JavaScript must not be able to;
 *  - unrelated localStorage/sessionStorage keys on the same origin;
 *  - Cache Storage entries that do not use the `cdm-nav-` prefix;
 *  - server-side order and prescription records.
 */
export async function clearDeviceData(
  options: ClearDeviceDataOptions = {},
): Promise<ClearDeviceDataResult> {
  const local =
    options.localStorage !== undefined ? options.localStorage : defaultLocalStorage();
  const session =
    options.sessionStorage !== undefined ? options.sessionStorage : defaultSessionStorage();
  const cacheStorage = options.caches !== undefined ? options.caches : defaultCacheStorage();

  const removedLocalStorageKeys = removeOwnedKeys(local, "local");
  const removedSessionStorageKeys = removeOwnedKeys(session, "session");
  const { deleted, failed } = await deleteOwnedCaches(cacheStorage);

  return {
    removedLocalStorageKeys,
    removedSessionStorageKeys,
    deletedCaches: deleted,
    failedCaches: failed,
  };
}
