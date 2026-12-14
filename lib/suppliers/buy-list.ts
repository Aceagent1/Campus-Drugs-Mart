/**
 * Buy-list assembly for the reorder screen.
 *
 * Sales (last 28 days) -> per-item velocity -> generateSuggestions (slow
 * movers are never suggested) -> ranked rows with supplier info and a plain
 * explanation. Suggestions-only: nothing here ever orders or messages anyone.
 *
 * Stockouts: when the caller supplies `stockoutDaysByItem`, those days are
 * excluded from the velocity average (see lib/automation/velocity.ts) so a
 * shelf-empty week does not masquerade as zero demand. The reorder route
 * derives the map from stock movements with `deriveStockoutDaysByItem`.
 * `onOrderQtyByItem` (units on open purchase orders) is subtracted from
 * each suggestion so nothing is ordered twice.
 */

import { formatPaise } from "@/lib/billing/money";
import { DemandCalendar } from "@/lib/automation/calendar";
import {
  DEFAULT_REORDER_SETTINGS,
  generateSuggestions,
  type ReorderSettings,
  type Urgency,
} from "@/lib/automation/suggestions";
import { computeVelocity, type DailySales } from "@/lib/automation/velocity";
import type {
  Item,
  PurchaseOrder,
  Sale,
  StockLevel,
  StockMovement,
  Supplier,
} from "@/lib/inventory/types";

export const REORDER_WINDOW_DAYS = 28;

export interface SupplierSummary {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  leadTimeDays: number;
}

export interface BuyListRow {
  itemId: string;
  name: string;
  rank: number;
  avgPerDay: number;
  daysLeft: number | null;
  suggestedQty: number;
  estimatedCostPaise: number;
  urgency: Urgency;
  explanation: string;
  cappedByShelfLife: boolean;
  cappedByBudget: boolean;
  available: number;
  reorderLevel: number;
  costPaise: number;
  leadTimeDays: number;
  supplier: SupplierSummary | null;
}

export interface BuyListResult {
  rows: BuyListRow[];
  summary: string;
  today: string;
  settings: ReorderSettings;
}

export interface BuyListInput {
  items: Item[];
  stockByItem: Map<string, StockLevel>;
  sales: Sale[];
  suppliers: Supplier[];
  settings?: ReorderSettings;
  calendar?: DemandCalendar;
  today?: string;
  /** Per-item business days (YYYY-MM-DD) with no stock to sell; excluded from velocity. See deriveStockoutDaysByItem. */
  stockoutDaysByItem?: ReadonlyMap<string, ReadonlySet<string>>;
  /** Per-item units already on open purchase orders; subtracted from suggestions. See deriveOnOrderQtyByItem. */
  onOrderQtyByItem?: ReadonlyMap<string, number>;
}

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/** Asia/Kolkata business date (YYYY-MM-DD) for an instant. */
export function istDate(value: string | Date): string {
  const ms = typeof value === "string" ? Date.parse(value) : value.getTime();
  return new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);
}

function addDays(iso: string, days: number): string {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Finalized sales in the window, grouped per item as daily quantities. */
export function dailySalesByItem(
  sales: Sale[],
  today: string,
  windowDays = REORDER_WINDOW_DAYS
): Map<string, DailySales[]> {
  const start = addDays(today, -(windowDays - 1));
  const byItem = new Map<string, Map<string, number>>();
  for (const sale of sales) {
    if (sale.status !== "finalized") continue;
    const date = istDate(sale.createdAt);
    if (date < start || date > today) continue;
    for (const line of sale.lines) {
      if (!Number.isFinite(line.quantity) || line.quantity <= 0) continue;
      let days = byItem.get(line.itemId);
      if (!days) {
        days = new Map();
        byItem.set(line.itemId, days);
      }
      days.set(date, (days.get(date) ?? 0) + line.quantity);
    }
  }
  const result = new Map<string, DailySales[]>();
  for (const [itemId, days] of byItem) {
    result.set(
      itemId,
      [...days.entries()].map(([date, quantity]) => ({ date, quantity }))
    );
  }
  return result;
}

/**
 * Derive per-item stockout days from the movement ledger. Approximation,
 * deliberately simple and documented:
 *
 * - Movements are replayed in ledger order to track available stock
 *   (on-hand minus reserved) at the START of each business day in the window.
 * - A day is a stockout day when that opening available stock was <= 0 AND
 *   the item has held positive stock at some earlier point (before or during
 *   the window). Days before an item was first stocked are NOT stockouts:
 *   the item simply was not on sale yet, so those zeros stay in the average.
 * - The day stock runs out during trading is NOT a stockout day (sales were
 *   observed that day), and a restock day that opens empty IS counted even
 *   if stock arrives later that day - we only have day granularity.
 *
 * Returns only items with at least one stockout day in the window.
 */
export function deriveStockoutDaysByItem(
  movements: StockMovement[],
  today: string,
  windowDays = REORDER_WINDOW_DAYS
): Map<string, Set<string>> {
  const start = addDays(today, -(windowDays - 1));
  const byItem = new Map<string, StockMovement[]>();
  for (const movement of movements) {
    const date = istDate(movement.createdAt);
    if (date > today) continue;
    const list = byItem.get(movement.itemId) ?? [];
    list.push(movement);
    byItem.set(movement.itemId, list);
  }

  const result = new Map<string, Set<string>>();
  for (const [itemId, itemMovements] of byItem) {
    // Stable sort: movements sharing a timestamp keep ledger order.
    const sorted = [...itemMovements].sort((a, b) =>
      a.createdAt.localeCompare(b.createdAt)
    );
    let available = 0;
    let hasHadPositiveStock = false;
    let index = 0;
    // Replay everything before the window to establish opening stock.
    while (index < sorted.length) {
      const movement = sorted[index];
      if (!movement || istDate(movement.createdAt) >= start) break;
      available += movement.quantityDelta - movement.reservedDelta;
      if (available > 0) hasHadPositiveStock = true;
      index++;
    }

    const stockoutDays = new Set<string>();
    for (let offset = windowDays - 1; offset >= 0; offset--) {
      const date = addDays(today, -offset);
      if (hasHadPositiveStock && available <= 0) stockoutDays.add(date);
      while (index < sorted.length) {
        const movement = sorted[index];
        if (!movement || istDate(movement.createdAt) !== date) break;
        available += movement.quantityDelta - movement.reservedDelta;
        if (available > 0) hasHadPositiveStock = true;
        index++;
      }
    }
    if (stockoutDays.size > 0) result.set(itemId, stockoutDays);
  }
  return result;
}

/**
 * Units already on their way, per item: lines on purchase orders that have
 * not been received or cancelled yet (draft counts - the owner approved the
 * list; it is the order about to be sent). Received/cancelled POs excluded.
 */
export function deriveOnOrderQtyByItem(
  purchaseOrders: PurchaseOrder[]
): Map<string, number> {
  const result = new Map<string, number>();
  for (const po of purchaseOrders) {
    if (po.status !== "draft" && po.status !== "approved" && po.status !== "sent") {
      continue;
    }
    for (const line of po.lines) {
      if (!Number.isFinite(line.quantity) || line.quantity <= 0) continue;
      result.set(line.itemId, (result.get(line.itemId) ?? 0) + line.quantity);
    }
  }
  return result;
}

export function buildBuyList(input: BuyListInput): BuyListResult {
  const today = input.today ?? istDate(new Date());
  const settings = input.settings ?? DEFAULT_REORDER_SETTINGS;
  const calendar = input.calendar ?? new DemandCalendar([]);
  const supplierById = new Map(input.suppliers.map((s) => [s.id, s]));
  const itemById = new Map(input.items.map((i) => [i.id, i]));
  const dailySales = dailySalesByItem(input.sales, today);

  const activeItems = input.items.filter((item) => item.isActive);
  const velocityByItem = new Map(
    activeItems.map((item) => {
      const stockoutDays = input.stockoutDaysByItem?.get(item.id);
      return [
        item.id,
        computeVelocity(dailySales.get(item.id) ?? [], {
          today,
          windowDays: REORDER_WINDOW_DAYS,
          // Absent map/set: v1 behaviour (zero days included in the average).
          ...(stockoutDays
            ? { stockoutDays, ignoreStockoutDays: true }
            : {}),
        }),
      ];
    })
  );

  const candidates = activeItems.map((item) => {
    const supplier = item.supplierId ? supplierById.get(item.supplierId) ?? null : null;
    const stock = input.stockByItem.get(item.id);
    return {
      itemId: item.id,
      name: item.name,
      available: stock?.available ?? 0,
      reorderLevel: item.reorderLevel,
      costPaise: item.costPaise,
      shelfLifeDays: item.shelfLifeDays,
      supplierLeadTimeDays: supplier?.leadTimeDays ?? 0,
      onOrderQty: input.onOrderQtyByItem?.get(item.id) ?? 0,
    };
  });

  const suggestions = generateSuggestions(
    candidates,
    velocityByItem,
    calendar,
    settings,
    today
  );

  const rows: BuyListRow[] = suggestions.map((suggestion) => {
    const item = itemById.get(suggestion.itemId);
    const supplier = item?.supplierId ? supplierById.get(item.supplierId) ?? null : null;
    const stock = input.stockByItem.get(suggestion.itemId);
    return {
      itemId: suggestion.itemId,
      name: suggestion.name,
      rank: suggestion.rank,
      avgPerDay: suggestion.avgPerDay,
      daysLeft: suggestion.daysLeft,
      suggestedQty: suggestion.suggestedQty,
      estimatedCostPaise: suggestion.estimatedCostPaise,
      urgency: suggestion.urgency,
      explanation: suggestion.explanation,
      cappedByShelfLife: suggestion.cappedByShelfLife,
      cappedByBudget: suggestion.cappedByBudget,
      available: stock?.available ?? 0,
      reorderLevel: item?.reorderLevel ?? 0,
      costPaise: item?.costPaise ?? 0,
      leadTimeDays: supplier?.leadTimeDays ?? 0,
      supplier: supplier
        ? {
            id: supplier.id,
            name: supplier.name,
            phone: supplier.phone,
            email: supplier.email,
            leadTimeDays: supplier.leadTimeDays,
          }
        : null,
    };
  });

  return {
    rows,
    summary: buildDailySummary(rows, settings, today),
    today,
    settings,
  };
}

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

function formatDateLabel(iso: string): string {
  const [year, month, day] = iso.split("-").map((part) => Number(part));
  const monthName = MONTHS[(month ?? 1) - 1] ?? "";
  return `${day ?? ""} ${monthName} ${year ?? ""}`.trim();
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/** Plain-text daily summary for the owner (copy/paste into WhatsApp). */
export function buildDailySummary(
  rows: BuyListRow[],
  settings: ReorderSettings,
  today: string
): string {
  const label = formatDateLabel(today);
  if (rows.length === 0) {
    return `Buy list for ${label}: nothing needs reordering today.\nSuggestions only - no order is sent automatically.`;
  }
  const total = rows.reduce((sum, row) => sum + row.estimatedCostPaise, 0);
  const lines = rows.map((row) => {
    const days =
      row.daysLeft === null
        ? row.available <= 0
          ? "no stock left"
          : "no sales history yet"
        : `${round1(row.daysLeft)} day(s) left`;
    return `${row.rank}. ${row.name} - order ${row.suggestedQty} (${formatPaise(
      row.estimatedCostPaise
    )}) - ${row.urgency}, ${days}`;
  });
  return [
    `Buy list for ${label} (suggestions only)`,
    `${rows.length} item(s) - estimated ${formatPaise(total)} of ${formatPaise(
      settings.spendLimitPaise
    )} spend limit`,
    ...lines,
    "",
    "No order is sent automatically. Approve the list to create a supplier PO draft.",
  ].join("\n");
}

/**
 * Parse reorder settings from query params. Throws RangeError on bad input;
 * the API route maps that to a 400.
 */
export function settingsFromQuery(
  params: URLSearchParams,
  base: ReorderSettings = DEFAULT_REORDER_SETTINGS
): ReorderSettings {
  const settings: ReorderSettings = { ...base };

  const coverDays = params.get("coverDays");
  if (coverDays !== null && coverDays !== "") {
    const value = Number(coverDays);
    if (!Number.isInteger(value) || value < 1 || value > 60) {
      throw new RangeError("coverDays must be a whole number between 1 and 60.");
    }
    settings.coverDays = value;
  }

  const safetyDays = params.get("safetyDays");
  if (safetyDays !== null && safetyDays !== "") {
    const value = Number(safetyDays);
    if (!Number.isInteger(value) || value < 0 || value > 30) {
      throw new RangeError("safetyDays must be a whole number between 0 and 30.");
    }
    settings.safetyDays = value;
  }

  const spendLimit = params.get("spendLimitPaise");
  if (spendLimit !== null && spendLimit !== "") {
    const value = Number(spendLimit);
    if (!Number.isSafeInteger(value) || value < 0 || value > 100_000_000) {
      throw new RangeError("spendLimitPaise must be a non-negative whole number of paise.");
    }
    settings.spendLimitPaise = value;
  }

  const slowMover = params.get("slowMoverThreshold");
  if (slowMover !== null && slowMover !== "") {
    const value = Number(slowMover);
    if (!Number.isFinite(value) || value < 0 || value > 100) {
      throw new RangeError("slowMoverThreshold must be between 0 and 100.");
    }
    settings.slowMoverThreshold = value;
  }

  const fallback = params.get("useFallbackForNewItems");
  if (fallback !== null && fallback !== "") {
    if (fallback === "true" || fallback === "1") settings.useFallbackForNewItems = true;
    else if (fallback === "false" || fallback === "0") settings.useFallbackForNewItems = false;
    else throw new RangeError("useFallbackForNewItems must be true or false.");
  }

  return settings;
}
