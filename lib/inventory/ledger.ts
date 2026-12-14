/**
 * Pure ledger helpers. The ledger is append-only: current stock is always
 * derived from movements, never stored as an editable number.
 */

import type { Batch, StockLevel, StockMovement } from "./types";

export interface StockAggregate {
  onHand: number;
  reserved: number;
}

export function aggregateMovements(
  movements: ReadonlyArray<Pick<StockMovement, "itemId" | "quantityDelta" | "reservedDelta">>,
  itemId: string
): StockAggregate {
  let onHand = 0;
  let reserved = 0;
  for (const movement of movements) {
    if (movement.itemId !== itemId) continue;
    onHand += movement.quantityDelta;
    reserved += movement.reservedDelta;
  }
  return { onHand, reserved };
}

export function toStockLevel(
  itemId: string,
  movements: ReadonlyArray<Pick<StockMovement, "itemId" | "quantityDelta" | "reservedDelta" | "type">>,
  updatedAt: string
): StockLevel {
  const { onHand, reserved } = aggregateMovements(movements, itemId);
  const verified = movements.some((m) => m.itemId === itemId && m.type === "stock_count");
  return { itemId, onHand, reserved, available: onHand - reserved, unverified: !verified, updatedAt };
}

/** Throws when a movement would make physical stock negative. */
export function assertPhysicalStock(currentOnHand: number, quantityDelta: number): void {
  if (currentOnHand + quantityDelta < 0) {
    throw new Error(
      `Insufficient physical stock: have ${currentOnHand}, movement ${quantityDelta}`
    );
  }
}

/** Throws when a reserve would exceed available (on hand - already reserved). */
export function assertAvailable(
  currentOnHand: number,
  currentReserved: number,
  reserveQty: number
): void {
  const available = currentOnHand - currentReserved;
  if (reserveQty <= 0) throw new Error(`Reserve quantity must be positive, got ${reserveQty}`);
  if (reserveQty > available) {
    throw new Error(`Insufficient available stock: ${available} available, need ${reserveQty}`);
  }
}

/**
 * FEFO: among batches with remaining stock, pick the earliest expiry first
 * (ties by receivedAt). Returns a plan of batch allocations for a quantity.
 */
export function planFefo(
  batches: ReadonlyArray<Pick<Batch, "id" | "itemId" | "expiryDate" | "remainingQty" | "receivedAt">>,
  itemId: string,
  quantity: number,
  today = new Date().toISOString().slice(0, 10)
): Array<{ batchId: string; quantity: number }> {
  if (!Number.isInteger(quantity) || quantity <= 0) {
    throw new Error(`FEFO quantity must be a positive integer, got ${quantity}`);
  }
  const usable = batches
    .filter((b) => b.itemId === itemId && b.remainingQty > 0 && b.expiryDate >= today)
    .sort(
      (a, b) =>
        a.expiryDate.localeCompare(b.expiryDate) || a.receivedAt.localeCompare(b.receivedAt)
    );

  const total = usable.reduce((sum, b) => sum + b.remainingQty, 0);
  if (total < quantity) {
    throw new Error(`Insufficient unexpired batch stock for ${itemId}: ${total} < ${quantity}`);
  }

  const plan: Array<{ batchId: string; quantity: number }> = [];
  let left = quantity;
  for (const batch of usable) {
    if (left <= 0) break;
    const take = Math.min(left, batch.remainingQty);
    plan.push({ batchId: batch.id, quantity: take });
    left -= take;
  }
  return plan;
}

/** Days between a YYYY-MM-DD expiry and today (negative = expired). */
export function daysToExpiry(expiryDate: string, today = new Date().toISOString().slice(0, 10)): number {
  const MS_PER_DAY = 86_400_000;
  return Math.round(
    (Date.parse(`${expiryDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / MS_PER_DAY
  );
}
