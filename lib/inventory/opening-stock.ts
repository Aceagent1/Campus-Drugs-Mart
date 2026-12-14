/**
 * Opening stock vocabulary (DECISIONS D-013 / CONTRACTS Stage-3 amendment).
 *
 * Catalog-imported items start with 50 unverified units: a `goods_received`
 * movement of +50 with reason "Opening stock (unverified)". The quantity
 * stays unverified (`StockLevel.unverified`) until a `stock_count` movement
 * exists for the item.
 *
 * Catalog sync already posts this movement when it creates an item
 * (lib/inventory/catalog-sync.ts). This module is the shared vocabulary for
 * that quantity/reason plus filter/summary helpers for the UI, and a
 * guarded `seedOpeningStock` convenience for callers that create items
 * outside catalog sync. The guard (refuse when onHand > 0) makes seeding
 * idempotent by construction: it can never post a second opening movement
 * for an item that already carries stock.
 */

import type { InventoryRepository } from "./repository";
import {
  InventoryError,
  type Item,
  type StockLevel,
  type StockMovement,
  type StockMovementInput,
} from "./types";

/** Units every catalog-imported item starts with, unverified (D-013). */
export const OPENING_STOCK_QTY = 50;

/** Ledger reason posted with the opening movement; also the UI tooltip text. */
export const OPENING_STOCK_REASON = "Opening stock (unverified)";

/** Tooltip used by the inventory UI for the "Unverified" badge. */
export const UNVERIFIED_TOOLTIP = "Opening stock not yet counted";

export interface OpeningStockMovementOptions {
  actorId?: string;
  refType?: string | null;
  refId?: string | null;
}

/**
 * Build the opening-stock movement for an item (pure; no repository write).
 *
 * `openingStockMovement(itemId)` uses actor "catalog-sync", mirroring the
 * catalog-sync apply path. Pass an explicit actor (and optional ref) when
 * seeding from another flow, e.g. `seedOpeningStock` below.
 */
export function openingStockMovement(
  itemId: string,
  actorIdOrOptions: string | OpeningStockMovementOptions = {},
  maybeOptions: OpeningStockMovementOptions = {}
): StockMovementInput {
  const options: OpeningStockMovementOptions =
    typeof actorIdOrOptions === "string"
      ? { ...maybeOptions, actorId: actorIdOrOptions }
      : { ...maybeOptions, ...actorIdOrOptions };
  const trimmedItemId = itemId?.trim() ?? "";
  if (!trimmedItemId) {
    throw new InventoryError("VALIDATION_ERROR", 400, "Opening stock needs an item id.");
  }
  const actorId = options.actorId === undefined ? "catalog-sync" : options.actorId.trim();
  if (!actorId) {
    throw new InventoryError("VALIDATION_ERROR", 400, "Opening stock needs an actor id.");
  }
  return {
    itemId: trimmedItemId,
    type: "goods_received",
    quantityDelta: OPENING_STOCK_QTY,
    reservedDelta: 0,
    reason: OPENING_STOCK_REASON,
    refType: options.refType ?? "opening_stock",
    refId: options.refId ?? null,
    actorId,
  };
}

/** True when a stock count has verified this level (no opening-stock flag). */
export function isVerified(level: Pick<StockLevel, "unverified">): boolean {
  return !level.unverified;
}

/** Levels still carrying unverified opening stock. Pure; input untouched. */
export function unverifiedLevels<T extends Pick<StockLevel, "unverified">>(
  levels: readonly T[]
): T[] {
  return levels.filter((level) => level.unverified);
}

/** Levels cleared by a stock count. Pure; input untouched. */
export function verifiedLevels<T extends Pick<StockLevel, "unverified">>(
  levels: readonly T[]
): T[] {
  return levels.filter((level) => !level.unverified);
}

export interface VerificationSummary {
  verified: number;
  unverified: number;
  total: number;
}

/** Count verified/unverified levels. Pure; `verified + unverified === total`. */
export function summarizeVerification(
  levels: readonly Pick<StockLevel, "unverified">[]
): VerificationSummary {
  let unverified = 0;
  for (const level of levels) {
    if (level.unverified) unverified += 1;
  }
  return { verified: levels.length - unverified, unverified, total: levels.length };
}

/** Minimal repository surface `seedOpeningStock` needs (real repos qualify). */
export type OpeningStockRepository = Pick<InventoryRepository, "getStock" | "applyMovement">;

/**
 * Post exactly one opening-stock movement (+50, unverified) for an item
 * that carries no stock yet. Refuses when the item already has on-hand
 * stock, so re-running a seed (or seeding an item catalog sync already
 * stocked) can never double-post.
 */
export async function seedOpeningStock(
  repo: OpeningStockRepository,
  item: Pick<Item, "id"> | string,
  actorId: string
): Promise<StockMovement> {
  const itemId = (typeof item === "string" ? item : item?.id)?.trim() ?? "";
  if (!itemId) {
    throw new InventoryError("VALIDATION_ERROR", 400, "Opening stock needs an item id.");
  }
  const trimmedActorId = actorId?.trim() ?? "";
  if (!trimmedActorId) {
    throw new InventoryError("VALIDATION_ERROR", 400, "Opening stock needs an actor id.");
  }
  const stock = await repo.getStock(itemId);
  if (stock.onHand > 0) {
    throw new InventoryError(
      "VALIDATION_ERROR",
      409,
      `Opening stock already exists for item ${itemId} (on hand ${stock.onHand}); refusing to seed again.`
    );
  }
  return repo.applyMovement(openingStockMovement(itemId, trimmedActorId));
}
