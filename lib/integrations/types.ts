/**
 * Integration contracts: connector to the client's medical-software system.
 *
 * No real client API exists yet — these types define the boundary a real
 * connector must implement, and the in-memory mock (mock-connector.ts)
 * implements them for development/tests. See README.md in this folder for
 * exactly what must be obtained from the client before a real connector
 * can be written. No endpoint, header name, or credential below is real.
 *
 * Money is integer paise (project rule); timestamps are ISO-8601 UTC.
 * This module is client-safe (no node:* imports) so the UI can import the
 * types/defaults; server-only logic lives in sync-engine.ts / state.ts.
 */

import type { IsoDateTime } from "@/lib/inventory/types";

/* --------------------------- Field-winner rules --------------------------- */

/** Which side wins when a field differs locally vs remotely. */
export type FieldWinner = "local" | "remote";

/** One winner per field group; applied per field, never whole-record. */
export interface FieldWinners {
  /** Selling/MRP price in paise (local `Item.mrpPaise` vs remote price). */
  price: FieldWinner;
  /** On-hand quantity (local ledger vs remote stock). */
  stock: FieldWinner;
  /** Display name. */
  name: FieldWinner;
}

export type SyncableField = keyof FieldWinners;

/** Safe default: our counter data is authoritative until the owner changes it. */
export const DEFAULT_FIELD_WINNERS: FieldWinners = {
  price: "local",
  stock: "local",
  name: "local",
};

/* ------------------------------ Sync records ------------------------------ */

export type SyncEntity = "product" | "stock" | "sale";
export type SyncDirection = "push" | "pull";
export type SyncAction =
  | "create"
  | "update"
  | "push"
  | "pull"
  | "skip"
  | "conflict-resolved";
export type SyncStatus =
  | "pending"
  | "applied"
  | "skipped"
  | "duplicate"
  | "echo"
  | "failed"
  | "dead";

export interface SyncRecord {
  id: string;
  direction: SyncDirection;
  entity: SyncEntity;
  /** Id in the external medical software, null until first push allocates one. */
  externalId: string | null;
  /** Local counter item/sale id. */
  localId: string | null;
  action: SyncAction;
  status: SyncStatus;
  /** Delivery attempts so far (failed pushes increment this; see backoff). */
  attempts: number;
  lastError: string | null;
  nextRetryAt: IsoDateTime | null;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
}

export interface ConflictRecord {
  id: string;
  entity: SyncEntity;
  /** Field that differed; "mapping" for mapping-table conflicts. */
  field: SyncableField | "mapping";
  externalId: string | null;
  localId: string | null;
  /** Our (local counter) value for the field. */
  localValue: unknown;
  /** Their (external) value for the field. */
  remoteValue: unknown;
  winner: FieldWinner;
  resolvedAt: IsoDateTime;
}

/* ---------------------------- External shapes ----------------------------- */

export interface ExternalProduct {
  externalId: string;
  name: string;
  /** Printed MRP / selling price, integer paise. */
  mrpPaise: number;
  barcode: string | null;
  updatedAt: IsoDateTime;
}

export interface ExternalStock {
  externalId: string;
  /** On-hand units in the external system. */
  quantity: number;
  updatedAt: IsoDateTime;
}

export interface ExternalSaleLine {
  externalId: string | null;
  localId: string;
  quantity: number;
  unitPricePaise: number;
}

export interface ExternalSale {
  externalId: string;
  localSaleId: string;
  clientUuid: string;
  totalPaise: number;
  lines: ExternalSaleLine[];
  createdAt: IsoDateTime;
}

/* ------------------------------ Push payloads ----------------------------- */

export interface LocalProductPush {
  localId: string;
  /** Null when never pushed; the connector allocates an id and returns it. */
  externalId: string | null;
  name: string;
  mrpPaise: number;
  barcode: string | null;
  /** Origin sync id; the connector/webhook uses it for echo suppression. */
  syncId: string;
  /** Deterministic idempotency key; a retry of the same push reuses it. */
  idempotencyKey: string;
}

export interface LocalStockPush {
  localId: string;
  externalId: string;
  quantity: number;
  syncId: string;
  idempotencyKey: string;
}

export interface LocalSalePush {
  localSaleId: string;
  clientUuid: string;
  totalPaise: number;
  lines: ExternalSaleLine[];
  syncId: string;
  idempotencyKey: string;
}

export type PushStatus = "applied" | "duplicate" | "echo";

export interface PushResult {
  externalId: string;
  localId: string | null;
  idempotencyKey: string;
  syncId: string;
  status: PushStatus;
}

export interface ConnectorHealth {
  ok: boolean;
  mode: "mock" | "real";
  checkedAt: IsoDateTime;
  message: string;
}

/* ------------------------------- Connector -------------------------------- */

/**
 * The medical-software boundary. A real implementation (written once the
 * client's specification arrives — see README.md) must make no network
 * call from anywhere else in the codebase; all sync goes through this.
 */
export interface MedicalSoftwareConnector {
  pushProducts(items: readonly LocalProductPush[]): Promise<PushResult[]>;
  pushStock(items: readonly LocalStockPush[]): Promise<PushResult[]>;
  pullProducts(): Promise<ExternalProduct[]>;
  pullStock(): Promise<ExternalStock[]>;
  pushSales(sales: readonly LocalSalePush[]): Promise<PushResult[]>;
  healthCheck(): Promise<ConnectorHealth>;
}

/** Connector failure. `retryable` failures go onto the retry queue. */
export class ConnectorError extends Error {
  public readonly code: string;
  public readonly retryable: boolean;

  constructor(code: string, message: string, retryable: boolean) {
    super(message);
    this.name = "ConnectorError";
    this.code = code;
    this.retryable = retryable;
  }
}

/* -------------------------------- Webhooks -------------------------------- */

export type WebhookEventType = "product.updated" | "stock.updated" | "sale.created";

export interface WebhookPayload {
  name?: string;
  mrpPaise?: number;
  barcode?: string | null;
  quantity?: number;
}

export interface WebhookEvent {
  /** Unique event id; replays with the same id are acknowledged, not re-applied. */
  id: string;
  type: WebhookEventType;
  externalId: string;
  occurredAt?: IsoDateTime;
  /**
   * Sync id of the push that caused this event, when the sender echoes it.
   * If it matches a sync we originated, the event is our own echo: ignore.
   */
  originSyncId?: string | null;
  payload: WebhookPayload;
}

/* --------------------------------- Mapping -------------------------------- */

export interface MappingEntry {
  externalId: string;
  localId: string;
  barcode: string | null;
  /** Storefront sourceProductId sidecar link (lib/inventory/catalog-sync.ts), if known. */
  sourceProductId: string | null;
  lastSyncedAt: IsoDateTime | null;
}
