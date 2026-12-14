/**
 * Computed automation alerts (pure, read-only).
 *
 * Two rules over data the counter repositories already expose:
 *  - Dead stock: stock on hand with no finalized sale line in the last
 *    `windowDays` IST business days (default 30). Uses the same IST day
 *    boundaries as lib/reports (`inIstRange`).
 *  - Expiry watch: batches expiring within `withinDays` (default 7), plus
 *    already-expired batches, via the tested `expiryReport` in lib/reports.
 *    Only computed when the medicines module is on; when it is off the
 *    report says so and carries no rows — nothing is invented.
 *
 * Cash-variance alerts are deliberately NOT here: `InventoryRepository`
 * exposes only the open cash session per device (`getOpenCashSession`),
 * never closed sessions, so a "last closed session" alert cannot be
 * computed honestly without a new repository read (see BUILD/mailbox/H11.md).
 *
 * These functions only compute. They send nothing and create no orders.
 */

import type { Batch } from "@/lib/inventory/types";
import { addIstDays, inIstRange, istDayKey, istDayStartUtcMs } from "@/lib/reports/ist";
import { expiryReport } from "@/lib/reports/expiry";

export const DEFAULT_DEAD_STOCK_WINDOW_DAYS = 30;
export const DEFAULT_EXPIRY_WATCH_DAYS = 7;

const DAY_MS = 86_400_000;

/* ------------------------------- Dead stock ------------------------------- */

export interface DeadStockItemInput {
  id: string;
  name: string;
  costPaise: number;
}

export interface DeadStockStockInput {
  itemId: string;
  onHand: number;
  reserved: number;
  available: number;
}

export interface DeadStockSaleInput {
  id: string;
  status: string;
  createdAt: string;
  lines: readonly { itemId: string; quantity: number }[];
}

export interface DeadStockOptions {
  /** IST day (`YYYY-MM-DD`) the window ends on. Default: today (IST). */
  today?: string;
  /** Inclusive window length in IST days. Default 30. */
  windowDays?: number;
}

export interface DeadStockRow {
  itemId: string;
  name: string;
  onHand: number;
  reserved: number;
  available: number;
  costPaise: number;
  /** onHand × costPaise — value locked in stock that did not sell. */
  valuePaise: number;
  /** False when the stock row has no catalogue item (valued at 0, kept visible). */
  costKnown: boolean;
  /** Most recent IST day with a finalized sale line, or null if never sold. */
  lastSoldIstDay: string | null;
  /** Whole days from `lastSoldIstDay` to the window end, or null if never sold. */
  daysSinceLastSale: number | null;
}

export interface DeadStockReport {
  /** IST day the window ends on. */
  asOf: string;
  windowDays: number;
  /** First IST day of the window (inclusive). */
  from: string;
  /** Last IST day of the window (inclusive) — same as `asOf`. */
  to: string;
  count: number;
  totalOnHandUnits: number;
  /** Sum of row values (on-hand × catalogue cost). */
  totalValuePaise: number;
  /** Sorted by valuePaise descending, then name. */
  rows: DeadStockRow[];
}

function dayDifference(fromDay: string, toDay: string): number {
  return Math.round((Date.parse(`${toDay}T00:00:00Z`) - Date.parse(`${fromDay}T00:00:00Z`)) / DAY_MS);
}

/**
 * Items with on-hand stock and zero finalized sale lines in the window
 * ending on `today` (IST). Voided sales never count as a sale.
 */
export function computeDeadStock(
  items: readonly DeadStockItemInput[],
  stock: readonly DeadStockStockInput[],
  sales: readonly DeadStockSaleInput[],
  options: DeadStockOptions = {},
): DeadStockReport {
  const windowDays = options.windowDays ?? DEFAULT_DEAD_STOCK_WINDOW_DAYS;
  if (!Number.isInteger(windowDays) || windowDays < 1 || windowDays > 366) {
    throw new RangeError(`windowDays must be an integer between 1 and 366, got ${windowDays}`);
  }
  const today = options.today ?? istDayKey(new Date().toISOString());
  const from = addIstDays(today, -(windowDays - 1)); // throws RangeError on a bad day
  const range = { from, to: today };

  const soldInWindow = new Set<string>();
  const lastSoldByItem = new Map<string, string>();
  for (const sale of sales) {
    if (sale.status !== "finalized") continue;
    if (!Number.isFinite(Date.parse(sale.createdAt))) continue;
    const day = istDayKey(sale.createdAt);
    const inWindow = inIstRange(sale.createdAt, range);
    for (const line of sale.lines) {
      if (!Number.isFinite(line.quantity) || line.quantity <= 0) continue;
      if (inWindow) soldInWindow.add(line.itemId);
      const previous = lastSoldByItem.get(line.itemId);
      if (!previous || day > previous) lastSoldByItem.set(line.itemId, day);
    }
  }

  const itemById = new Map(items.map((item) => [item.id, item] as const));

  // Merge duplicate stock rows defensively (the repository returns one row
  // per item, but a pure function should not double-count if handed more).
  const stockByItem = new Map<string, { onHand: number; reserved: number; available: number }>();
  for (const level of stock) {
    const existing = stockByItem.get(level.itemId);
    if (existing) {
      existing.onHand += level.onHand;
      existing.reserved += level.reserved;
      existing.available += level.available;
    } else {
      stockByItem.set(level.itemId, {
        onHand: level.onHand,
        reserved: level.reserved,
        available: level.available,
      });
    }
  }

  const rows: DeadStockRow[] = [];
  for (const [itemId, level] of stockByItem) {
    if (!Number.isFinite(level.onHand) || level.onHand <= 0) continue;
    if (soldInWindow.has(itemId)) continue;
    const item = itemById.get(itemId);
    const costKnown = item !== undefined && Number.isFinite(item.costPaise) && item.costPaise >= 0;
    const costPaise = costKnown ? Math.trunc(item.costPaise) : 0;
    const lastSoldIstDay = lastSoldByItem.get(itemId) ?? null;
    rows.push({
      itemId,
      name: item?.name ?? "(unknown item)",
      onHand: level.onHand,
      reserved: level.reserved,
      available: level.available,
      costPaise,
      valuePaise: level.onHand * costPaise,
      costKnown,
      lastSoldIstDay,
      daysSinceLastSale: lastSoldIstDay ? dayDifference(lastSoldIstDay, today) : null,
    });
  }

  rows.sort(
    (a, b) => b.valuePaise - a.valuePaise || b.onHand - a.onHand || a.name.localeCompare(b.name),
  );

  return {
    asOf: today,
    windowDays,
    from,
    to: today,
    count: rows.length,
    totalOnHandUnits: rows.reduce((sum, row) => sum + row.onHand, 0),
    totalValuePaise: rows.reduce((sum, row) => sum + row.valuePaise, 0),
    rows,
  };
}

/* ------------------------------- Expiry watch ------------------------------ */

export interface ExpiryWatchOptions {
  /** Batches/expiry are only exposed when the medicines module is on. */
  medicineModule: boolean;
  /** IST calendar date to compare against (`YYYY-MM-DD`). Default: today (IST). */
  asOf?: string;
  /** "Expiring soon" horizon in days, inclusive. Default 7. */
  withinDays?: number;
  /** Optional item id → name lookup for display rows. */
  itemNames?: ReadonlyMap<string, string>;
}

export interface ExpiryWatchRow {
  batchId: string;
  itemId: string;
  itemName: string | null;
  batchNo: string;
  expiryDate: string;
  remainingQty: number;
  costPaise: number;
  /** remainingQty × costPaise. */
  valuePaise: number;
  /** Negative when expired, 0 when expiring today, positive otherwise. */
  daysUntilExpiry: number;
  status: "expired" | "expiring_soon";
}

export interface ExpiryWatchReport {
  /** True only when `medicineModule` is on and batches were checked. */
  available: boolean;
  medicineModule: boolean;
  asOf: string;
  withinDays: number;
  count: number;
  expiredCount: number;
  expiringSoonCount: number;
  /** Sum of row values at batch cost. */
  totalValuePaise: number;
  /** Why rows are empty when unavailable; null when available. */
  notice: string | null;
  /** Nearest expiry first (expired rows first). */
  rows: ExpiryWatchRow[];
}

export const EXPIRY_WATCH_UNAVAILABLE_NOTICE =
  "Expiry watch is available with the medicines module (MEDICINE_MODULE=true). " +
  "Batches were not checked, so no rows are shown.";

/**
 * Batches with remaining stock that are expired or expire within
 * `withinDays` (default 7, inclusive; expiring today counts as soon).
 * When the medicines module is off this honestly reports unavailable.
 */
export function computeExpiryWatch(
  batches: readonly Pick<Batch, "id" | "itemId" | "batchNo" | "expiryDate" | "remainingQty" | "costPaise">[],
  options: ExpiryWatchOptions,
): ExpiryWatchReport {
  const asOf = options.asOf ?? istDayKey(new Date().toISOString());
  const withinDays = options.withinDays ?? DEFAULT_EXPIRY_WATCH_DAYS;
  if (!Number.isInteger(withinDays) || withinDays < 0) {
    throw new RangeError(`withinDays must be a non-negative integer, got ${withinDays}`);
  }
  istDayStartUtcMs(asOf); // validate the IST day even when unavailable
  if (!options.medicineModule) {
    return {
      available: false,
      medicineModule: false,
      asOf,
      withinDays,
      count: 0,
      expiredCount: 0,
      expiringSoonCount: 0,
      totalValuePaise: 0,
      notice: EXPIRY_WATCH_UNAVAILABLE_NOTICE,
      rows: [],
    };
  }
  // Reuse the tested report so boundaries (today = soon, empty excluded)
  // match the expiry report exactly.
  const report = expiryReport(batches as unknown as readonly Batch[], { asOf, withinDays });
  const rows: ExpiryWatchRow[] = [
    ...report.expired.map((row) => ({
      batchId: row.batchId,
      itemId: row.itemId,
      itemName: options.itemNames?.get(row.itemId) ?? null,
      batchNo: row.batchNo,
      expiryDate: row.expiryDate,
      remainingQty: row.remainingQty,
      costPaise: row.costPaise,
      valuePaise: row.valuePaise,
      daysUntilExpiry: row.daysUntilExpiry,
      status: "expired" as const,
    })),
    ...report.expiringSoon.map((row) => ({
      batchId: row.batchId,
      itemId: row.itemId,
      itemName: options.itemNames?.get(row.itemId) ?? null,
      batchNo: row.batchNo,
      expiryDate: row.expiryDate,
      remainingQty: row.remainingQty,
      costPaise: row.costPaise,
      valuePaise: row.valuePaise,
      daysUntilExpiry: row.daysUntilExpiry,
      status: "expiring_soon" as const,
    })),
  ].sort((a, b) => a.daysUntilExpiry - b.daysUntilExpiry || a.batchNo.localeCompare(b.batchNo));

  return {
    available: true,
    medicineModule: true,
    asOf,
    withinDays,
    count: rows.length,
    expiredCount: report.expired.length,
    expiringSoonCount: report.expiringSoon.length,
    totalValuePaise: rows.reduce((sum, row) => sum + row.valuePaise, 0),
    notice: null,
    rows,
  };
}

/* ------------------------------ Combined payload --------------------------- */

export interface AutomationAlertsInput {
  items: readonly DeadStockItemInput[];
  stock: readonly DeadStockStockInput[];
  sales: readonly DeadStockSaleInput[];
  batches?: readonly Pick<Batch, "id" | "itemId" | "batchNo" | "expiryDate" | "remainingQty" | "costPaise">[];
  medicineModule: boolean;
  /** IST day (`YYYY-MM-DD`) both rules are computed as-of. */
  today?: string;
  deadStockWindowDays?: number;
  expiryWithinDays?: number;
}

export interface AutomationAlerts {
  deadStock: DeadStockReport;
  expiryWatch: ExpiryWatchReport;
}

/** Compute both shipped alert rules from one snapshot of repository data. */
export function computeAutomationAlerts(input: AutomationAlertsInput): AutomationAlerts {
  const today = input.today ?? istDayKey(new Date().toISOString());
  return {
    deadStock: computeDeadStock(input.items, input.stock, input.sales, {
      today,
      windowDays: input.deadStockWindowDays,
    }),
    expiryWatch: computeExpiryWatch(input.batches ?? [], {
      medicineModule: input.medicineModule,
      asOf: today,
      withinDays: input.expiryWithinDays,
      itemNames: new Map(input.items.map((item) => [item.id, item.name] as const)),
    }),
  };
}
