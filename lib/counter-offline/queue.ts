/**
 * Offline-first counter primitives.
 *
 * - `KeyValueStore` abstracts IndexedDB (browser) / memory (tests).
 * - `CatalogCache` keeps items+barcodes locally for sub-100 ms scans.
 * - `SaleQueue` stores sales made while offline and syncs them later.
 *   Every queued sale carries a client-generated UUID, so a sync that
 *   succeeded but whose response was lost can be retried safely: the server
 *   returns the existing sale for a repeated UUID (see completeSale()).
 */

export interface KeyValueStore {
  get<T>(key: string): Promise<T | null>;
  set<T>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<void>;
  keys(): Promise<string[]>;
}

export class MemoryKeyValueStore implements KeyValueStore {
  private readonly map = new Map<string, unknown>();

  public async get<T>(key: string): Promise<T | null> {
    return (this.map.get(key) as T | undefined) ?? null;
  }

  public async set<T>(key: string, value: T): Promise<void> {
    // Round-trip through JSON so callers cannot mutate stored state by reference.
    this.map.set(key, JSON.parse(JSON.stringify(value)) as T);
  }

  public async delete(key: string): Promise<void> {
    this.map.delete(key);
  }

  public async keys(): Promise<string[]> {
    return [...this.map.keys()];
  }
}

/** IndexedDB-backed store (browser only; the counter screen runs in the browser). */
export class IndexedDbStore implements KeyValueStore {
  private readonly dbName: string;
  private readonly storeName = "kv";
  private dbPromise: Promise<IDBDatabase> | null = null;

  constructor(dbName = "cdm-counter") {
    this.dbName = dbName;
  }

  private open(): Promise<IDBDatabase> {
    if (typeof indexedDB === "undefined") {
      return Promise.reject(new Error("IndexedDB is not available in this environment."));
    }
    if (!this.dbPromise) {
      this.dbPromise = new Promise((resolve, reject) => {
        const request = indexedDB.open(this.dbName, 1);
        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains(this.storeName)) {
            db.createObjectStore(this.storeName);
          }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error ?? new Error("IndexedDB open failed"));
      });
    }
    return this.dbPromise;
  }

  private async tx<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await this.open();
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(this.storeName, mode);
      const request = run(tx.objectStore(this.storeName));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed"));
    });
  }

  public async get<T>(key: string): Promise<T | null> {
    const value = await this.tx<T | undefined>("readonly", (store) => store.get(key) as IDBRequest<T | undefined>);
    return value ?? null;
  }

  public async set<T>(key: string, value: T): Promise<void> {
    await this.tx("readwrite", (store) => store.put(value, key));
  }

  public async delete(key: string): Promise<void> {
    await this.tx("readwrite", (store) => store.delete(key));
  }

  public async keys(): Promise<string[]> {
    const keys = await this.tx<IDBValidKey[]>("readonly", (store) => store.getAllKeys());
    return keys.map(String);
  }
}

/* ------------------------------- Catalog cache ------------------------------- */

export interface CachedItem {
  id: string;
  name: string;
  mrpPaise: number;
  gstRateBps: number;
  hsn: string;
  isActive: boolean;
  barcodes: string[];
  updatedAt: string;
}

const CATALOG_KEY = "catalog:items";
const CATALOG_ETAG_KEY = "catalog:etag";

/**
 * In-memory index hydrated from the key-value store once, then kept in sync.
 * A barcode scan is a Map lookup (far below 100 ms).
 */
export class CatalogCache {
  private readonly store: KeyValueStore;
  private byBarcode = new Map<string, CachedItem>();
  private byId = new Map<string, CachedItem>();
  private hydrated = false;

  constructor(store: KeyValueStore) {
    this.store = store;
  }

  public async hydrate(): Promise<void> {
    const items = (await this.store.get<CachedItem[]>(CATALOG_KEY)) ?? [];
    this.byBarcode = new Map();
    this.byId = new Map();
    for (const item of items) {
      if (!item.isActive) continue;
      this.byId.set(item.id, item);
      for (const code of item.barcodes) this.byBarcode.set(code.toUpperCase(), item);
    }
    this.hydrated = true;
  }

  public isHydrated(): boolean {
    return this.hydrated;
  }

  public lookupBarcode(code: string): CachedItem | null {
    if (!this.hydrated) throw new Error("CatalogCache.hydrate() must run before scanning.");
    return this.byBarcode.get(code.replace(/[^0-9A-Za-z]/g, "").toUpperCase()) ?? null;
  }

  public getItem(id: string): CachedItem | null {
    return this.byId.get(id) ?? null;
  }

  public size(): number {
    return this.byId.size;
  }

  /** Replace the whole catalogue (server refresh). Persists before swapping the index. */
  public async replaceAll(items: CachedItem[], etag: string | null = null): Promise<void> {
    await this.store.set(CATALOG_KEY, items);
    if (etag) await this.store.set(CATALOG_ETAG_KEY, etag);
    await this.hydrate();
  }

  public async etag(): Promise<string | null> {
    return this.store.get<string>(CATALOG_ETAG_KEY);
  }
}

/* --------------------------------- Sale queue --------------------------------- */

export interface QueuedSale {
  clientUuid: string;
  payload: unknown;
  createdAt: string;
  attempts: number;
  lastError: string | null;
  status: "pending" | "synced" | "failed";
  serverSaleId: string | null;
}

const QUEUE_PREFIX = "sale-queue:";

export type SyncSender = (sale: QueuedSale) => Promise<{ saleId: string }>;

export interface SyncReport {
  attempted: number;
  synced: number;
  failed: number;
  remaining: number;
}

/**
 * Durable queue for offline sales. Enqueue is idempotent per clientUuid, and
 * sync() can safely be called repeatedly (e.g. reconnect + periodic retry).
 */
export class SaleQueue {
  private readonly store: KeyValueStore;
  private readonly maxAttempts: number;

  constructor(store: KeyValueStore, options: { maxAttempts?: number } = {}) {
    this.store = store;
    this.maxAttempts = options.maxAttempts ?? 5;
  }

  public async enqueue(clientUuid: string, payload: unknown): Promise<QueuedSale> {
    if (!clientUuid || typeof clientUuid !== "string") {
      throw new Error("clientUuid is required.");
    }
    const existing = await this.store.get<QueuedSale>(QUEUE_PREFIX + clientUuid);
    if (existing) return existing; // never overwrite/duplicate
    const queued: QueuedSale = {
      clientUuid,
      payload,
      createdAt: new Date().toISOString(),
      attempts: 0,
      lastError: null,
      status: "pending",
      serverSaleId: null,
    };
    await this.store.set(QUEUE_PREFIX + clientUuid, queued);
    return queued;
  }

  public async list(): Promise<QueuedSale[]> {
    const keys = (await this.store.keys()).filter((k) => k.startsWith(QUEUE_PREFIX));
    const sales = await Promise.all(keys.map((k) => this.store.get<QueuedSale>(k)));
    return sales
      .filter((s): s is QueuedSale => s !== null)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  public async pending(): Promise<QueuedSale[]> {
    return (await this.list()).filter((s) => s.status === "pending");
  }

  public async markSynced(clientUuid: string, serverSaleId: string): Promise<void> {
    const queued = await this.store.get<QueuedSale>(QUEUE_PREFIX + clientUuid);
    if (!queued) return;
    await this.store.set(QUEUE_PREFIX + clientUuid, {
      ...queued,
      status: "synced",
      serverSaleId,
      lastError: null,
    });
  }

  /** Sync all pending sales. Stops on network failure, continues past server rejections. */
  public async sync(send: SyncSender): Promise<SyncReport> {
    const pending = await this.pending();
    const report: SyncReport = { attempted: 0, synced: 0, failed: 0, remaining: pending.length };

    for (const sale of pending) {
      report.attempted++;
      try {
        const result = await send(sale);
        await this.markSynced(sale.clientUuid, result.saleId);
        report.synced++;
        report.remaining--;
      } catch (err) {
        const message = err instanceof Error ? err.message : "Sync failed";
        const attempts = sale.attempts + 1;
        const status: QueuedSale["status"] = attempts >= this.maxAttempts ? "failed" : "pending";
        await this.store.set(QUEUE_PREFIX + sale.clientUuid, {
          ...sale,
          attempts,
          lastError: message,
          status,
        });
        report.failed++;
        if (status === "failed") report.remaining--;
        if (/network|fetch|offline|ECONN/i.test(message)) break; // no point retrying the rest while offline
      }
    }
    return report;
  }

  /** Owner action: re-arm a sale that exceeded attempts (after fixing the cause). */
  public async retryFailed(clientUuid: string): Promise<void> {
    const queued = await this.store.get<QueuedSale>(QUEUE_PREFIX + clientUuid);
    if (!queued || queued.status !== "failed") return;
    await this.store.set(QUEUE_PREFIX + clientUuid, { ...queued, status: "pending", attempts: 0 });
  }
}
