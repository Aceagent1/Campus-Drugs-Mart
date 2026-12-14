/**
 * MOCK MedicalSoftwareConnector — deterministic, in-memory, zero network.
 *
 * Stands in for the client's medical-software API until their specification
 * arrives (see README.md checklist). The seed catalogue deliberately carries
 * different prices/stock from typical local items so sync conflicts occur.
 *
 * Behaviour modelled here (all test-covered):
 * - idempotency keys: re-pushing the same key returns "duplicate" and
 *   changes nothing (products, stock, sales);
 * - echo suppression: a push whose syncId was already applied returns
 *   "echo" and changes nothing (loop prevention);
 * - conflict log: a push that overwrites different external values records
 *   per-field ConflictRecords (winner "local" = the pushed value won here);
 * - transient failures: `failNextPushes(n)` makes the next n push calls
 *   throw a retryable ConnectorError, to exercise retry/backoff;
 * - `simulateRemoteUpdate` plays the external system changing its own data
 *   and returns the webhook event our detector would receive.
 *
 * All timestamps are derived from a fixed base + a counter, so tests are
 * deterministic. State lives only in this object; nothing persists.
 */

import {
  ConnectorError,
  type ConflictRecord,
  type ConnectorHealth,
  type ExternalProduct,
  type ExternalSale,
  type ExternalStock,
  type LocalProductPush,
  type LocalSalePush,
  type LocalStockPush,
  type MedicalSoftwareConnector,
  type PushResult,
  type WebhookEvent,
} from "./types";

const BASE_MS = Date.UTC(2026, 0, 1, 0, 0, 0);

function tickIso(minutes: number): string {
  return new Date(BASE_MS + minutes * 60_000).toISOString();
}

export interface MockSeedProduct {
  externalId: string;
  name: string;
  mrpPaise: number;
  barcode: string | null;
  quantity: number;
}

export const MOCK_SEED_PRODUCTS: readonly MockSeedProduct[] = [
  {
    externalId: "EXT-1001",
    name: "Paracetamol 500mg 10 tablets",
    mrpPaise: 4500,
    barcode: "8901101001",
    quantity: 120,
  },
  {
    externalId: "EXT-1002",
    name: "Cetirizine 10mg 10 tablets",
    mrpPaise: 2800,
    barcode: "8901101002",
    quantity: 45,
  },
  {
    externalId: "EXT-1003",
    name: "Vitamin C chewable 30 tablets",
    mrpPaise: 19900,
    barcode: "8901101003",
    quantity: 8,
  },
  {
    // No barcode and no local counterpart in the usual test fixtures:
    // forces a pull-create proposal during sync.
    externalId: "EXT-1004",
    name: "ORS powder 21.8g sachet",
    mrpPaise: 2500,
    barcode: null,
    quantity: 200,
  },
];

export class MockMedicalSoftwareConnector implements MedicalSoftwareConnector {
  private products = new Map<string, ExternalProduct>();
  private stock = new Map<string, ExternalStock>();
  private sales = new Map<string, ExternalSale>();
  private seenIdempotencyKeys = new Map<string, PushResult>();
  private seenSyncIds = new Set<string>();
  private conflicts: ConflictRecord[] = [];
  private failNext = 0;
  private seq = 0;
  private pushCallCount = 0;

  constructor(seed: readonly MockSeedProduct[] = MOCK_SEED_PRODUCTS) {
    seed.forEach((row, index) => {
      this.products.set(row.externalId, {
        externalId: row.externalId,
        name: row.name,
        mrpPaise: row.mrpPaise,
        barcode: row.barcode,
        updatedAt: tickIso(index + 1),
      });
      this.stock.set(row.externalId, {
        externalId: row.externalId,
        quantity: row.quantity,
        updatedAt: tickIso(index + 1),
      });
    });
  }

  private nextTick(): string {
    this.seq += 1;
    return tickIso(100 + this.seq);
  }

  /** Test hook (MOCK only): make the next n push calls fail retryably. */
  failNextPushes(count: number): void {
    this.failNext = Math.max(0, Math.floor(count));
  }

  getPushCallCount(): number {
    return this.pushCallCount;
  }

  getConflicts(): readonly ConflictRecord[] {
    return this.conflicts;
  }

  getProduct(externalId: string): ExternalProduct | null {
    const row = this.products.get(externalId);
    return row ? { ...row } : null;
  }

  getStock(externalId: string): ExternalStock | null {
    const row = this.stock.get(externalId);
    return row ? { ...row } : null;
  }

  getSales(): ExternalSale[] {
    return [...this.sales.values()].map((sale) => ({
      ...sale,
      lines: sale.lines.map((line) => ({ ...line })),
    }));
  }

  private guardPush(): void {
    this.pushCallCount += 1;
    if (this.failNext > 0) {
      this.failNext -= 1;
      throw new ConnectorError(
        "MOCK_TRANSIENT_FAILURE",
        "Mock connector: simulated transient failure (retryable).",
        true,
      );
    }
  }

  private priorResult(
    syncId: string,
    idempotencyKey: string,
    externalId: string,
    localId: string | null,
  ): PushResult | null {
    const byKey = this.seenIdempotencyKeys.get(idempotencyKey);
    if (byKey) return { ...byKey, status: "duplicate" };
    if (this.seenSyncIds.has(syncId)) {
      // Same origin sync arriving again under a new key: our own echo.
      return { externalId, localId, idempotencyKey, syncId, status: "echo" };
    }
    return null;
  }

  private recordResult(result: PushResult): PushResult {
    this.seenIdempotencyKeys.set(result.idempotencyKey, { ...result });
    this.seenSyncIds.add(result.syncId);
    return { ...result };
  }

  private allocateExternalId(): string {
    this.seq += 1;
    return `EXT-MOCK-${String(100 + this.seq).padStart(4, "0")}`;
  }

  private noteConflict(
    field: "name" | "price",
    externalId: string,
    localId: string | null,
    localValue: unknown,
    remoteValue: unknown,
  ): void {
    this.conflicts.push({
      id: `mock-conflict-${this.conflicts.length + 1}`,
      entity: "product",
      field,
      externalId,
      localId,
      localValue,
      remoteValue,
      winner: "local",
      resolvedAt: this.nextTick(),
    });
  }

  async pushProducts(items: readonly LocalProductPush[]): Promise<PushResult[]> {
    this.guardPush();
    const results: PushResult[] = [];
    for (const item of items) {
      const externalId = item.externalId ?? this.allocateExternalId();
      const prior = this.priorResult(item.syncId, item.idempotencyKey, externalId, item.localId);
      if (prior) {
        results.push(prior);
        continue;
      }
      const existing = this.products.get(externalId);
      if (existing) {
        if (existing.name !== item.name) {
          this.noteConflict("name", externalId, item.localId, item.name, existing.name);
        }
        if (existing.mrpPaise !== item.mrpPaise) {
          this.noteConflict("price", externalId, item.localId, item.mrpPaise, existing.mrpPaise);
        }
      }
      this.products.set(externalId, {
        externalId,
        name: item.name,
        mrpPaise: item.mrpPaise,
        barcode: item.barcode,
        updatedAt: this.nextTick(),
      });
      results.push(
        this.recordResult({
          externalId,
          localId: item.localId,
          idempotencyKey: item.idempotencyKey,
          syncId: item.syncId,
          status: "applied",
        }),
      );
    }
    return results;
  }

  async pushStock(items: readonly LocalStockPush[]): Promise<PushResult[]> {
    this.guardPush();
    const results: PushResult[] = [];
    for (const item of items) {
      const prior = this.priorResult(item.syncId, item.idempotencyKey, item.externalId, item.localId);
      if (prior) {
        results.push(prior);
        continue;
      }
      const existing = this.stock.get(item.externalId);
      if (existing && existing.quantity !== item.quantity) {
        this.conflicts.push({
          id: `mock-conflict-${this.conflicts.length + 1}`,
          entity: "stock",
          field: "stock",
          externalId: item.externalId,
          localId: item.localId,
          localValue: item.quantity,
          remoteValue: existing.quantity,
          winner: "local",
          resolvedAt: this.nextTick(),
        });
      }
      this.stock.set(item.externalId, {
        externalId: item.externalId,
        quantity: item.quantity,
        updatedAt: this.nextTick(),
      });
      results.push(
        this.recordResult({
          externalId: item.externalId,
          localId: item.localId,
          idempotencyKey: item.idempotencyKey,
          syncId: item.syncId,
          status: "applied",
        }),
      );
    }
    return results;
  }

  async pullProducts(): Promise<ExternalProduct[]> {
    return [...this.products.values()]
      .map((row) => ({ ...row }))
      .sort((a, b) => a.externalId.localeCompare(b.externalId));
  }

  async pullStock(): Promise<ExternalStock[]> {
    return [...this.stock.values()]
      .map((row) => ({ ...row }))
      .sort((a, b) => a.externalId.localeCompare(b.externalId));
  }

  async pushSales(sales: readonly LocalSalePush[]): Promise<PushResult[]> {
    this.guardPush();
    const results: PushResult[] = [];
    for (const sale of sales) {
      const externalId = `EXT-SALE-${sale.clientUuid}`;
      const prior = this.priorResult(sale.syncId, sale.idempotencyKey, externalId, sale.localSaleId);
      if (prior) {
        results.push(prior);
        continue;
      }
      this.sales.set(sale.clientUuid, {
        externalId,
        localSaleId: sale.localSaleId,
        clientUuid: sale.clientUuid,
        totalPaise: sale.totalPaise,
        lines: sale.lines.map((line) => ({ ...line })),
        createdAt: this.nextTick(),
      });
      results.push(
        this.recordResult({
          externalId,
          localId: sale.localSaleId,
          idempotencyKey: sale.idempotencyKey,
          syncId: sale.syncId,
          status: "applied",
        }),
      );
    }
    return results;
  }

  async healthCheck(): Promise<ConnectorHealth> {
    return {
      ok: true,
      mode: "mock",
      checkedAt: this.nextTick(),
      message:
        "MOCK connector - in-memory only, no network calls. Real connector replaces this class once the client specification arrives.",
    };
  }

  /**
   * Simulate the external system changing its own catalogue/stock.
   * Returns the webhook event the external system would send us.
   */
  simulateRemoteUpdate(
    externalId: string,
    changes: { name?: string; mrpPaise?: number; quantity?: number },
  ): WebhookEvent {
    const product = this.products.get(externalId);
    const stock = this.stock.get(externalId);
    if (!product && changes.quantity === undefined) {
      throw new RangeError(`Mock connector has no product ${externalId}`);
    }
    const at = this.nextTick();
    if (product) {
      if (changes.name !== undefined) product.name = changes.name;
      if (changes.mrpPaise !== undefined) product.mrpPaise = changes.mrpPaise;
      product.updatedAt = at;
    }
    if (changes.quantity !== undefined && stock) {
      stock.quantity = changes.quantity;
      stock.updatedAt = at;
    }
    this.seq += 1;
    const isStockOnly =
      changes.quantity !== undefined && changes.name === undefined && changes.mrpPaise === undefined;
    return {
      id: `evt-mock-${this.seq}`,
      type: isStockOnly ? "stock.updated" : "product.updated",
      externalId,
      occurredAt: at,
      originSyncId: null,
      payload: {
        ...(changes.name !== undefined ? { name: changes.name } : {}),
        ...(changes.mrpPaise !== undefined ? { mrpPaise: changes.mrpPaise } : {}),
        ...(changes.quantity !== undefined ? { quantity: changes.quantity } : {}),
      },
    };
  }
}
