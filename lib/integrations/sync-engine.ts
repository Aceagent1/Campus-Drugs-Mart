/**
 * Sync orchestration over (local snapshot, connector) — pure planning plus
 * a repository/connector apply step.
 *
 * Rules enforced here:
 * - matching is by mapping table first, barcode second (see mapping.ts);
 * - differing fields become per-field conflicts resolved by FieldWinners —
 *   a remote price/stock/name is NEVER applied locally unless its field
 *   winner is "remote", and a local value is pushed only when its winner
 *   is "local";
 * - pushes carry deterministic idempotency keys derived from the sync id,
 *   and stock movements carry the sync id as their ref, so re-running the
 *   same plan cannot post duplicate movements (checked against the ledger);
 * - failures increment `attempts` and schedule `nextRetryAt` with capped
 *   exponential backoff (see recordFailure).
 *
 * Webhook signatures: lib/security/signed-token.ts signs expiring, scoped
 * claims over a base64 payload — the wrong shape for verifying a raw-body
 * provider signature — so this module uses HMAC-SHA256 over the raw body
 * with the same timingSafeEqual comparison pattern.
 *
 * Server-side module (node:crypto): never import from client components.
 */

import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { InventoryRepository } from "@/lib/inventory/repository";
import type { Item, Sale, StockLevel } from "@/lib/inventory/types";
import { MappingStore, linkByBarcode, normalizeBarcode } from "./mapping";
import {
  ConnectorError,
  DEFAULT_FIELD_WINNERS,
  type ConflictRecord,
  type ConnectorHealth,
  type ExternalProduct,
  type ExternalStock,
  type FieldWinner,
  type FieldWinners,
  type LocalSalePush,
  type MappingEntry,
  type MedicalSoftwareConnector,
  type SyncableField,
  type SyncAction,
  type SyncDirection,
  type SyncEntity,
  type SyncRecord,
  type SyncStatus,
  type WebhookEvent,
} from "./types";

/* ------------------------------ Local snapshot ----------------------------- */

export interface LocalSnapshot {
  items: Item[];
  stockByItemId: Record<string, StockLevel>;
  sales: Sale[];
}

export async function snapshotFromRepo(repo: InventoryRepository): Promise<LocalSnapshot> {
  const [items, stock, sales] = await Promise.all([
    repo.listItems(),
    repo.listStock(),
    repo.listSales(),
  ]);
  const stockByItemId: Record<string, StockLevel> = {};
  for (const row of stock) stockByItemId[row.itemId] = row;
  return { items, stockByItemId, sales };
}

/* --------------------------- Deterministic ids ---------------------------- */

export function syncIdFor(...parts: readonly string[]): string {
  const digest = createHash("sha256").update(parts.join("|"), "utf8").digest("hex");
  return `sync-${digest.slice(0, 20)}`;
}

export function idempotencyKeyFor(seed: string): string {
  const digest = createHash("sha256").update(seed, "utf8").digest("hex");
  return `idem-${digest.slice(0, 32)}`;
}

/* --------------------------------- Planning -------------------------------- */

export type PlanEntryKind =
  | "conflict"
  | "push-product"
  | "push-stock"
  | "pull-create"
  | "skip";

export interface PlanEntry {
  kind: PlanEntryKind;
  externalId: string | null;
  localId: string | null;
  field: SyncableField | null;
  localValue: unknown;
  remoteValue: unknown;
  winner: FieldWinner | null;
  /** Remote on-hand for pull-create entries, else null. */
  remoteStockQuantity: number | null;
  syncId: string;
  at: string;
}

export interface SyncPlan {
  entries: PlanEntry[];
  conflicts: ConflictRecord[];
}

export interface PlanSyncInput {
  local: LocalSnapshot;
  remoteProducts: readonly ExternalProduct[];
  remoteStock: readonly ExternalStock[];
  mappings: readonly MappingEntry[];
  winners?: FieldWinners;
  nowIso?: string;
}

function conflictRecordId(seed: string): string {
  return `conflict-${createHash("sha256").update(seed, "utf8").digest("hex").slice(0, 16)}`;
}

interface MatchedPair {
  item: Item;
  externalId: string;
  remote: ExternalProduct;
  remoteStockQuantity: number | null;
}

export function planSync(input: PlanSyncInput): SyncPlan {
  const winners = input.winners ?? DEFAULT_FIELD_WINNERS;
  const at = input.nowIso ?? new Date().toISOString();
  const localById = new Map(input.local.items.map((item) => [item.id, item]));
  const remoteByExternalId = new Map(
    input.remoteProducts.map((row) => [row.externalId, row]),
  );
  const remoteStockByExternalId = new Map(
    input.remoteStock.map((row) => [row.externalId, row.quantity]),
  );

  const pairs = new Map<string, MatchedPair>();
  const matchedLocalIds = new Set<string>();
  const matchedExternalIds = new Set<string>();
  const addPair = (item: Item, remote: ExternalProduct): void => {
    pairs.set(item.id, {
      item,
      externalId: remote.externalId,
      remote,
      remoteStockQuantity: remoteStockByExternalId.get(remote.externalId) ?? null,
    });
    matchedLocalIds.add(item.id);
    matchedExternalIds.add(remote.externalId);
  };

  // 1) Mapping table (authoritative).
  for (const entry of [...input.mappings].sort((a, b) => a.externalId.localeCompare(b.externalId))) {
    const item = localById.get(entry.localId);
    const remote = remoteByExternalId.get(entry.externalId);
    if (item && remote && !matchedLocalIds.has(item.id) && !matchedExternalIds.has(entry.externalId)) {
      addPair(item, remote);
    }
  }

  // 2) Barcode fallback for still-unmatched rows.
  const localByBarcode = new Map<string, Item>();
  for (const item of input.local.items) {
    for (const barcode of item.barcodes) {
      const key = normalizeBarcode(barcode.code);
      if (key && !localByBarcode.has(key)) localByBarcode.set(key, item);
    }
  }
  for (const remote of [...input.remoteProducts].sort((a, b) => a.externalId.localeCompare(b.externalId))) {
    if (matchedExternalIds.has(remote.externalId) || !remote.barcode) continue;
    const item = localByBarcode.get(normalizeBarcode(remote.barcode));
    if (item && !matchedLocalIds.has(item.id)) addPair(item, remote);
  }

  const entries: PlanEntry[] = [];
  const conflicts: ConflictRecord[] = [];
  const conflictEntry = (
    pair: MatchedPair,
    field: SyncableField,
    localValue: unknown,
    remoteValue: unknown,
  ): void => {
    const syncId = syncIdFor("conflict", pair.externalId, pair.item.id, field, String(localValue), String(remoteValue));
    entries.push({
      kind: "conflict",
      externalId: pair.externalId,
      localId: pair.item.id,
      field,
      localValue,
      remoteValue,
      winner: winners[field],
      remoteStockQuantity: pair.remoteStockQuantity,
      syncId,
      at,
    });
    conflicts.push({
      id: conflictRecordId(syncId),
      entity: field === "stock" ? "stock" : "product",
      field,
      externalId: pair.externalId,
      localId: pair.item.id,
      localValue,
      remoteValue,
      winner: winners[field],
      resolvedAt: at,
    });
  };

  for (const pair of [...pairs.values()].sort((a, b) => a.externalId.localeCompare(b.externalId))) {
    const before = entries.length;
    if (pair.item.name !== pair.remote.name) {
      conflictEntry(pair, "name", pair.item.name, pair.remote.name);
    }
    if (pair.item.mrpPaise !== pair.remote.mrpPaise) {
      conflictEntry(pair, "price", pair.item.mrpPaise, pair.remote.mrpPaise);
    }
    const localQty = input.local.stockByItemId[pair.item.id]?.onHand ?? null;
    if (localQty !== null && pair.remoteStockQuantity !== null && localQty !== pair.remoteStockQuantity) {
      conflictEntry(pair, "stock", localQty, pair.remoteStockQuantity);
    }
    if (entries.length === before) {
      entries.push({
        kind: "skip",
        externalId: pair.externalId,
        localId: pair.item.id,
        field: null,
        localValue: null,
        remoteValue: null,
        winner: null,
        remoteStockQuantity: pair.remoteStockQuantity,
        syncId: syncIdFor("skip", pair.externalId, pair.item.id),
        at,
      });
    }
  }

  // 3) Unmatched locals: push to the external system.
  const mappingByLocalId = new Map(input.mappings.map((e) => [e.localId, e.externalId]));
  for (const item of [...input.local.items].sort((a, b) => a.id.localeCompare(b.id))) {
    if (matchedLocalIds.has(item.id)) continue;
    const externalId = mappingByLocalId.get(item.id) ?? null;
    entries.push({
      kind: "push-product",
      externalId,
      localId: item.id,
      field: null,
      localValue: { name: item.name, mrpPaise: item.mrpPaise },
      remoteValue: null,
      winner: null,
      remoteStockQuantity: null,
      syncId: syncIdFor("push-product", item.id, externalId ?? "", item.name, String(item.mrpPaise)),
      at,
    });
    const qty = input.local.stockByItemId[item.id]?.onHand ?? null;
    if (qty !== null) {
      entries.push({
        kind: "push-stock",
        externalId,
        localId: item.id,
        field: "stock",
        localValue: qty,
        remoteValue: null,
        winner: null,
        remoteStockQuantity: null,
        syncId: syncIdFor("push-stock", item.id, externalId ?? "", String(qty)),
        at,
      });
    }
  }

  // 4) Unmatched remotes: pull-create proposals.
  for (const remote of [...input.remoteProducts].sort((a, b) => a.externalId.localeCompare(b.externalId))) {
    if (matchedExternalIds.has(remote.externalId)) continue;
    entries.push({
      kind: "pull-create",
      externalId: remote.externalId,
      localId: null,
      field: null,
      localValue: null,
      remoteValue: remote,
      winner: null,
      remoteStockQuantity: remoteStockByExternalId.get(remote.externalId) ?? null,
      syncId: syncIdFor("pull-create", remote.externalId, remote.name, String(remote.mrpPaise)),
      at,
    });
  }

  return { entries, conflicts };
}

/* ------------------------------ Pure local apply --------------------------- */

/**
 * Apply remote-winner conflicts (and pull-create proposals) to a snapshot
 * without touching any repository. Local-winner conflicts leave local
 * values untouched — pushing them is applyPlan's job.
 */
export function applyPlanLocally(
  plan: SyncPlan,
  local: LocalSnapshot,
): { snapshot: LocalSnapshot; applied: PlanEntry[] } {
  const items = local.items.map((item) => ({ ...item, barcodes: item.barcodes.map((b) => ({ ...b })) }));
  const stockByItemId: Record<string, StockLevel> = {};
  for (const [key, value] of Object.entries(local.stockByItemId)) stockByItemId[key] = { ...value };
  const byId = new Map(items.map((item) => [item.id, item]));
  const applied: PlanEntry[] = [];

  for (const entry of plan.entries) {
    if (entry.kind === "conflict" && entry.winner === "remote" && entry.localId) {
      const item = byId.get(entry.localId);
      if (!item) continue;
      if (entry.field === "name" && typeof entry.remoteValue === "string" && entry.remoteValue.trim()) {
        item.name = entry.remoteValue;
        item.updatedAt = entry.at;
        applied.push(entry);
      } else if (
        entry.field === "price" &&
        typeof entry.remoteValue === "number" &&
        Number.isSafeInteger(entry.remoteValue) &&
        entry.remoteValue > 0
      ) {
        item.mrpPaise = entry.remoteValue;
        item.updatedAt = entry.at;
        applied.push(entry);
      } else if (
        entry.field === "stock" &&
        typeof entry.remoteValue === "number" &&
        Number.isInteger(entry.remoteValue) &&
        entry.remoteValue >= 0
      ) {
        const stock = stockByItemId[item.id];
        if (stock) {
          stock.onHand = entry.remoteValue;
          stock.available = entry.remoteValue - stock.reserved;
          stock.updatedAt = entry.at;
          applied.push(entry);
        }
      }
    } else if (entry.kind === "pull-create" && entry.externalId) {
      const remote = entry.remoteValue as ExternalProduct | null;
      if (!remote || !remote.name.trim() || !(remote.mrpPaise > 0)) continue;
      const localId = `local-${entry.externalId}`;
      if (byId.has(localId)) continue;
      const item: Item = {
        id: localId,
        name: remote.name,
        categoryId: null,
        hsn: "",
        gstRateBps: 0,
        mrpPaise: remote.mrpPaise,
        costPaise: 0,
        supplierId: null,
        reorderLevel: 0,
        shelfLifeDays: null,
        isActive: true,
        isPrescriptionRequired: false,
        barcodes: remote.barcode ? [{ code: remote.barcode }] : [],
        createdAt: entry.at,
        updatedAt: entry.at,
      };
      items.push(item);
      byId.set(localId, item);
      if (entry.remoteStockQuantity !== null && entry.remoteStockQuantity > 0) {
        stockByItemId[localId] = {
          itemId: localId,
          onHand: entry.remoteStockQuantity,
          reserved: 0,
          available: entry.remoteStockQuantity,
          unverified: true,
          updatedAt: entry.at,
        };
      }
      applied.push(entry);
    }
  }

  return { snapshot: { items, stockByItemId, sales: local.sales }, applied };
}

/* --------------------------------- Retries --------------------------------- */

export const MAX_SYNC_ATTEMPTS = 5;
const BASE_BACKOFF_MS = 1000;
const MAX_BACKOFF_MS = 60_000;

/** Delay before retry number `attempts + 1`: 1s, 2s, 4s, 8s … capped at 60s. */
export function backoffDelayMs(attempts: number): number {
  const exp = Math.max(0, attempts - 1);
  return Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** exp);
}

export function recordFailure(
  record: SyncRecord,
  message: string,
  nowIso: string,
  maxAttempts: number = MAX_SYNC_ATTEMPTS,
): SyncRecord {
  const attempts = record.attempts + 1;
  const dead = attempts >= maxAttempts;
  return {
    ...record,
    attempts,
    status: dead ? "dead" : "failed",
    lastError: message,
    nextRetryAt: dead
      ? null
      : new Date(Date.parse(nowIso) + backoffDelayMs(attempts)).toISOString(),
    updatedAt: nowIso,
  };
}

export function isRetryDue(record: SyncRecord, nowIso: string): boolean {
  return (
    record.status === "failed" &&
    record.nextRetryAt !== null &&
    Date.parse(record.nextRetryAt) <= Date.parse(nowIso)
  );
}

/* ---------------------------------- Apply ---------------------------------- */

export interface ApplyPlanDeps {
  repo: InventoryRepository;
  connector: MedicalSoftwareConnector;
  mapping: MappingStore;
  actorId: string;
  /** Fixed clock for tests; defaults to real UTC now per record. */
  nowIso?: string;
  /** Called with every processed sync id (echo-suppression registry). */
  onSyncId?: (syncId: string) => void;
}

export interface ApplyPlanResult {
  records: SyncRecord[];
  conflicts: ConflictRecord[];
  retryQueue: SyncRecord[];
}

function baseRecord(
  entry: PlanEntry,
  direction: SyncDirection,
  entity: SyncEntity,
  action: SyncAction,
  at: string,
): SyncRecord {
  return {
    id: `record-${entry.syncId}`,
    direction,
    entity,
    externalId: entry.externalId,
    localId: entry.localId,
    action,
    status: "pending",
    attempts: 0,
    lastError: null,
    nextRetryAt: null,
    createdAt: at,
    updatedAt: at,
  };
}

function appliedRecord(
  entry: PlanEntry,
  direction: SyncDirection,
  entity: SyncEntity,
  action: SyncAction,
  status: SyncStatus,
  at: string,
  externalId?: string | null,
): SyncRecord {
  return {
    ...baseRecord(entry, direction, entity, action, at),
    externalId: externalId ?? entry.externalId,
    status,
    attempts: 1,
    updatedAt: at,
  };
}

function errorMessage(err: unknown): string {
  if (err instanceof ConnectorError) return `${err.code}: ${err.message}`;
  if (err instanceof Error) return err.message;
  return "Unknown integration error.";
}

export async function applyPlan(
  plan: SyncPlan,
  deps: ApplyPlanDeps,
): Promise<ApplyPlanResult> {
  const now = (): string => deps.nowIso ?? new Date().toISOString();
  const records: SyncRecord[] = [];
  const conflicts: ConflictRecord[] = [...plan.conflicts];

  const fail = (entry: PlanEntry, direction: SyncDirection, entity: SyncEntity, action: SyncAction, err: unknown): void => {
    records.push(recordFailure(baseRecord(entry, direction, entity, action, now()), errorMessage(err), now()));
  };

  for (const entry of plan.entries) {
    deps.onSyncId?.(entry.syncId);
    try {
      if (entry.kind === "skip") {
        records.push(appliedRecord(entry, "pull", entry.field === "stock" ? "stock" : "product", "skip", "skipped", now()));
        continue;
      }

      if (entry.kind === "conflict") {
        const entity: SyncEntity = entry.field === "stock" ? "stock" : "product";
        if (!entry.localId) throw new Error("Conflict entry has no local id.");
        const item = await deps.repo.getItem(entry.localId);
        if (!item) throw new Error(`Local item ${entry.localId} disappeared before sync.`);

        if (entry.winner === "remote") {
          if (entry.field === "name" && typeof entry.remoteValue === "string" && entry.remoteValue.trim()) {
            await deps.repo.saveItem({ ...item, name: entry.remoteValue });
            records.push(appliedRecord(entry, "pull", entity, "conflict-resolved", "applied", now()));
          } else if (
            entry.field === "price" &&
            typeof entry.remoteValue === "number" &&
            Number.isSafeInteger(entry.remoteValue) &&
            entry.remoteValue > 0
          ) {
            await deps.repo.saveItem({ ...item, mrpPaise: entry.remoteValue });
            records.push(appliedRecord(entry, "pull", entity, "conflict-resolved", "applied", now()));
          } else if (
            entry.field === "stock" &&
            typeof entry.remoteValue === "number" &&
            Number.isInteger(entry.remoteValue) &&
            entry.remoteValue >= 0
          ) {
            const stock = await deps.repo.getStock(entry.localId);
            const delta = entry.remoteValue - stock.onHand;
            if (delta === 0) {
              records.push(appliedRecord(entry, "pull", entity, "conflict-resolved", "skipped", now()));
            } else {
              const movements = await deps.repo.listMovements(entry.localId);
              const already = movements.some(
                (m) => m.refType === "integration_sync" && m.refId === entry.syncId,
              );
              if (already) {
                records.push(appliedRecord(entry, "pull", entity, "conflict-resolved", "duplicate", now()));
              } else {
                await deps.repo.applyMovement({
                  itemId: entry.localId,
                  type: "adjustment",
                  quantityDelta: delta,
                  reason: "Integration sync: external stock wins",
                  refType: "integration_sync",
                  refId: entry.syncId,
                  actorId: deps.actorId,
                });
                records.push(appliedRecord(entry, "pull", entity, "conflict-resolved", "applied", now()));
              }
            }
          } else {
            throw new Error(`Remote ${entry.field} value is not usable.`);
          }
          continue;
        }

        // Local winner: push our value so the external side converges.
        if (entry.field === "stock") {
          if (!entry.externalId) throw new Error("Conflict entry has no external id.");
          const stock = await deps.repo.getStock(entry.localId);
          const [result] = await deps.connector.pushStock([
            {
              localId: entry.localId,
              externalId: entry.externalId,
              quantity: stock.onHand,
              syncId: entry.syncId,
              idempotencyKey: idempotencyKeyFor(entry.syncId),
            },
          ]);
          records.push(
            appliedRecord(entry, "push", entity, "push", result?.status ?? "failed", now(), result?.externalId),
          );
        } else {
          const [result] = await deps.connector.pushProducts([
            {
              localId: entry.localId,
              externalId: entry.externalId,
              name: item.name,
              mrpPaise: item.mrpPaise,
              barcode: item.barcodes[0]?.code ?? null,
              syncId: entry.syncId,
              idempotencyKey: idempotencyKeyFor(entry.syncId),
            },
          ]);
          records.push(
            appliedRecord(entry, "push", entity, "push", result?.status ?? "failed", now(), result?.externalId),
          );
        }
        continue;
      }

      if (entry.kind === "push-product") {
        if (!entry.localId) throw new Error("Push entry has no local id.");
        const item = await deps.repo.getItem(entry.localId);
        if (!item) throw new Error(`Local item ${entry.localId} disappeared before sync.`);
        const [result] = await deps.connector.pushProducts([
          {
            localId: item.id,
            externalId: entry.externalId,
            name: item.name,
            mrpPaise: item.mrpPaise,
            barcode: item.barcodes[0]?.code ?? null,
            syncId: entry.syncId,
            idempotencyKey: idempotencyKeyFor(entry.syncId),
          },
        ]);
        if (!result) throw new Error("Connector returned no result for product push.");
        const upserted = deps.mapping.upsert(
          {
            externalId: result.externalId,
            localId: item.id,
            barcode: item.barcodes[0]?.code ?? null,
            lastSyncedAt: now(),
          },
          now(),
        );
        if (!upserted.ok) conflicts.push(upserted.conflict);
        records.push(appliedRecord(entry, "push", "product", "create", result.status, now(), result.externalId));
        continue;
      }

      if (entry.kind === "push-stock") {
        if (!entry.localId) throw new Error("Stock push entry has no local id.");
        const externalId =
          entry.externalId ?? deps.mapping.getByLocalId(entry.localId)?.externalId ?? null;
        if (!externalId) throw new Error("No external id yet for stock push; product push must run first.");
        const stock = await deps.repo.getStock(entry.localId);
        const [result] = await deps.connector.pushStock([
          {
            localId: entry.localId,
            externalId,
            quantity: stock.onHand,
            syncId: entry.syncId,
            idempotencyKey: idempotencyKeyFor(entry.syncId),
          },
        ]);
        records.push(
          appliedRecord(entry, "push", "stock", "push", result?.status ?? "failed", now(), result?.externalId ?? externalId),
        );
        continue;
      }

      if (entry.kind === "pull-create") {
        const remote = entry.remoteValue as ExternalProduct | null;
        if (!remote || !entry.externalId) throw new Error("Pull-create entry is missing its remote product.");
        if (deps.mapping.getByExternalId(entry.externalId)) {
          records.push(appliedRecord(entry, "pull", "product", "create", "skipped", now()));
          continue;
        }
        if (!remote.name.trim() || !Number.isSafeInteger(remote.mrpPaise) || remote.mrpPaise <= 0) {
          throw new Error("Remote product has no usable name/price.");
        }
        const barcodeClash = remote.barcode ? await deps.repo.getItemByBarcode(remote.barcode) : null;
        if (barcodeClash) {
          const upserted = deps.mapping.upsert(
            { externalId: entry.externalId, localId: barcodeClash.id, barcode: remote.barcode, lastSyncedAt: now() },
            now(),
          );
          if (!upserted.ok) conflicts.push(upserted.conflict);
          records.push(appliedRecord(entry, "pull", "product", "create", "skipped", now()));
          continue;
        }
        const created = await deps.repo.saveItem({
          name: remote.name,
          categoryId: null,
          hsn: "",
          gstRateBps: 0,
          mrpPaise: remote.mrpPaise,
          costPaise: 0,
          supplierId: null,
          reorderLevel: 0,
          shelfLifeDays: null,
          isActive: true,
          isPrescriptionRequired: false,
          barcodes: remote.barcode ? [{ code: remote.barcode }] : [],
        });
        const upserted = deps.mapping.upsert(
          { externalId: entry.externalId, localId: created.id, barcode: remote.barcode, lastSyncedAt: now() },
          now(),
        );
        if (!upserted.ok) conflicts.push(upserted.conflict);
        if (entry.remoteStockQuantity !== null && entry.remoteStockQuantity > 0) {
          await deps.repo.applyMovement({
            itemId: created.id,
            type: "goods_received",
            quantityDelta: entry.remoteStockQuantity,
            reason: "Integration pull: opening stock from external system",
            refType: "integration_sync",
            refId: entry.syncId,
            actorId: deps.actorId,
          });
        }
        records.push(appliedRecord(entry, "pull", "product", "create", "applied", now(), entry.externalId));
        continue;
      }
    } catch (err) {
      if (err instanceof ConnectorError && !err.retryable) {
        const at = now();
        records.push({
          ...recordFailure(baseRecord(entry, "push", entry.field === "stock" ? "stock" : "product", entry.kind === "skip" ? "skip" : "push", at), errorMessage(err), at),
          attempts: MAX_SYNC_ATTEMPTS,
          status: "dead",
          nextRetryAt: null,
        });
      } else {
        fail(
          entry,
          entry.kind === "pull-create" || entry.winner === "remote" ? "pull" : "push",
          entry.field === "stock" ? "stock" : "product",
          entry.kind === "pull-create" ? "create" : entry.kind === "push-product" ? "create" : "push",
          err,
        );
      }
    }
  }

  return {
    records,
    conflicts,
    retryQueue: records.filter((r) => r.status === "failed" && r.nextRetryAt !== null),
  };
}

/* ------------------------------- Full cycle ------------------------------- */

export interface RunSyncCycleResult extends ApplyPlanResult {
  health: ConnectorHealth;
  plan: SyncPlan;
  salesRecords: SyncRecord[];
}

export async function runSyncCycle(
  deps: ApplyPlanDeps & { winners?: FieldWinners },
): Promise<RunSyncCycleResult> {
  const now = (): string => deps.nowIso ?? new Date().toISOString();
  const health = await deps.connector.healthCheck();
  const local = await snapshotFromRepo(deps.repo);
  const remoteProducts = await deps.connector.pullProducts();
  const remoteStock = await deps.connector.pullStock();
  linkByBarcode(deps.mapping, remoteProducts, local.items, now());

  const plan = planSync({
    local,
    remoteProducts,
    remoteStock,
    mappings: deps.mapping.list(),
    winners: deps.winners,
    nowIso: now(),
  });
  const applied = await applyPlan(plan, deps);

  const salesRecords: SyncRecord[] = [];
  const finalized = local.sales.filter((sale) => sale.status === "finalized");
  if (finalized.length > 0) {
    const pushes: LocalSalePush[] = finalized.map((sale) => ({
      localSaleId: sale.id,
      clientUuid: sale.clientUuid,
      totalPaise: sale.totalPaise,
      lines: sale.lines.map((line) => ({
        externalId: deps.mapping.getByLocalId(line.itemId)?.externalId ?? null,
        localId: line.itemId,
        quantity: line.quantity,
        unitPricePaise: line.unitPricePaise,
      })),
      syncId: syncIdFor("sale-push", sale.clientUuid),
      idempotencyKey: idempotencyKeyFor(`sale|${sale.clientUuid}|${sale.totalPaise}`),
    }));
    try {
      const results = await deps.connector.pushSales(pushes);
      finalized.forEach((sale, index) => {
        const result = results[index];
        const syncId = pushes[index]!.syncId;
        deps.onSyncId?.(syncId);
        salesRecords.push({
          id: `record-${syncId}`,
          direction: "push",
          entity: "sale",
          externalId: result?.externalId ?? null,
          localId: sale.id,
          action: "create",
          status: result?.status ?? "failed",
          attempts: 1,
          lastError: null,
          nextRetryAt: null,
          createdAt: now(),
          updatedAt: now(),
        });
      });
    } catch (err) {
      for (const push of pushes) {
        deps.onSyncId?.(push.syncId);
        salesRecords.push(
          recordFailure(
            {
              id: `record-${push.syncId}`,
              direction: "push",
              entity: "sale",
              externalId: null,
              localId: push.localSaleId,
              action: "create",
              status: "pending",
              attempts: 0,
              lastError: null,
              nextRetryAt: null,
              createdAt: now(),
              updatedAt: now(),
            },
            errorMessage(err),
            now(),
          ),
        );
      }
    }
  }

  const records = [...applied.records, ...salesRecords];
  return {
    health,
    plan,
    records,
    conflicts: applied.conflicts,
    salesRecords,
    retryQueue: records.filter((r) => r.status === "failed" && r.nextRetryAt !== null),
  };
}

/* --------------------------------- Webhooks -------------------------------- */

export function computeWebhookSignature(rawBody: string, secret: string): string {
  return createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
}

export function verifyWebhookSignature(
  rawBody: string,
  signatureHeader: string | null | undefined,
  secret: string,
): boolean {
  if (!signatureHeader || !secret) return false;
  const supplied = signatureHeader.trim().replace(/^sha256=/i, "").toLowerCase();
  if (!/^[0-9a-f]+$/.test(supplied) || supplied.length % 2 !== 0) return false;
  const expected = computeWebhookSignature(rawBody, secret);
  const left = Buffer.from(supplied, "hex");
  const right = Buffer.from(expected, "hex");
  return left.length === right.length && timingSafeEqual(left, right);
}

const WEBHOOK_TYPES = new Set(["product.updated", "stock.updated", "sale.created"]);

/** Validate an untrusted parsed-JSON webhook body into a WebhookEvent. */
export function parseWebhookEvent(raw: unknown): WebhookEvent | null {
  if (!raw || typeof raw !== "object") return null;
  const body = raw as Record<string, unknown>;
  const id = typeof body.id === "string" ? body.id.trim() : "";
  const type = typeof body.type === "string" ? body.type.trim() : "";
  const externalId = typeof body.externalId === "string" ? body.externalId.trim() : "";
  if (!id || !externalId || !WEBHOOK_TYPES.has(type)) return null;
  const payloadRaw =
    body.payload && typeof body.payload === "object"
      ? (body.payload as Record<string, unknown>)
      : {};
  return {
    id,
    type: type as WebhookEvent["type"],
    externalId,
    occurredAt: typeof body.occurredAt === "string" ? body.occurredAt : undefined,
    originSyncId: typeof body.originSyncId === "string" ? body.originSyncId : null,
    payload: {
      name: typeof payloadRaw.name === "string" ? payloadRaw.name : undefined,
      mrpPaise: typeof payloadRaw.mrpPaise === "number" ? payloadRaw.mrpPaise : undefined,
      barcode:
        typeof payloadRaw.barcode === "string" || payloadRaw.barcode === null
          ? (payloadRaw.barcode as string | null)
          : undefined,
      quantity: typeof payloadRaw.quantity === "number" ? payloadRaw.quantity : undefined,
    },
  };
}

export interface WebhookLocalContext {
  item: Item | null;
  onHand: number | null;
}

export interface WebhookHandleContext {
  seenEventIds: Set<string>;
  seenSyncIds: ReadonlySet<string>;
  winners: FieldWinners;
  local: WebhookLocalContext;
  nowIso: string;
}

export type WebhookOutcomeStatus = "applied" | "duplicate" | "echo" | "conflict" | "ignored";

export interface WebhookApplyLocal {
  field: SyncableField;
  value: string | number;
}

export interface WebhookOutcome {
  status: WebhookOutcomeStatus;
  conflicts: ConflictRecord[];
  /** Remote-winner differing fields the caller may apply locally. */
  applyLocal: WebhookApplyLocal[];
}

/**
 * Idempotent webhook handling. The caller resolves the local item (via the
 * mapping store) and passes our current values in `ctx.local`; this pure
 * function only decides. Payload prices/stock are never trusted blindly:
 * a differing field lands in `applyLocal` only when its winner is "remote",
 * otherwise it is reported as a conflict with the local value kept.
 */
export function handleWebhookEvent(
  event: WebhookEvent,
  ctx: WebhookHandleContext,
): WebhookOutcome {
  if (ctx.seenEventIds.has(event.id)) {
    return { status: "duplicate", conflicts: [], applyLocal: [] };
  }
  ctx.seenEventIds.add(event.id);

  if (event.originSyncId && ctx.seenSyncIds.has(event.originSyncId)) {
    return { status: "echo", conflicts: [], applyLocal: [] };
  }

  const item = ctx.local.item;
  if (!item || event.type === "sale.created") {
    return { status: "ignored", conflicts: [], applyLocal: [] };
  }

  const conflicts: ConflictRecord[] = [];
  const applyLocal: WebhookApplyLocal[] = [];
  const consider = (field: SyncableField, localValue: unknown, remoteValue: unknown): void => {
    if (
      typeof localValue === "string" &&
      typeof remoteValue === "string" &&
      localValue === remoteValue
    ) {
      return;
    }
    if (localValue === remoteValue) return;
    const winner = ctx.winners[field];
    const syncId = syncIdFor("webhook", event.id, field, String(localValue), String(remoteValue));
    conflicts.push({
      id: conflictRecordId(syncId),
      entity: field === "stock" ? "stock" : "product",
      field,
      externalId: event.externalId,
      localId: item.id,
      localValue,
      remoteValue,
      winner,
      resolvedAt: ctx.nowIso,
    });
    if (winner === "remote") {
      applyLocal.push({ field, value: remoteValue as string | number });
    }
  };

  if (event.type === "product.updated") {
    if (typeof event.payload.name === "string" && event.payload.name.trim()) {
      consider("name", item.name, event.payload.name);
    }
    if (
      typeof event.payload.mrpPaise === "number" &&
      Number.isSafeInteger(event.payload.mrpPaise) &&
      event.payload.mrpPaise > 0
    ) {
      consider("price", item.mrpPaise, event.payload.mrpPaise);
    }
  }
  if (event.type === "stock.updated") {
    if (
      typeof event.payload.quantity === "number" &&
      Number.isInteger(event.payload.quantity) &&
      event.payload.quantity >= 0 &&
      ctx.local.onHand !== null
    ) {
      consider("stock", ctx.local.onHand, event.payload.quantity);
    }
  }

  return {
    status: conflicts.length > 0 ? "conflict" : "applied",
    conflicts,
    applyLocal,
  };
}
