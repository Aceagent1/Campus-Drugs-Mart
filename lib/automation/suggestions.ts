/**
 * Reorder suggestions. Suggestions-only by default: this module never creates
 * orders; the owner approves or edits, then the supplier module drafts a PO.
 *
 * For each item (plain, explainable maths - no black box):
 *   avg/day   = smoothed velocity (day-of-week aware)
 *   days left = available / avg
 *   target    = avg × (coverDays + leadTime + safetyDays) × calendar factor
 *   suggested = ceil(target) − available − onOrderQty, capped by shelf life and budget
 * Already-ordered stock (`onOrderQty`, default 0) is subtracted so an item
 * already on its way is not ordered twice.
 * Slow movers (0 < avg ≤ threshold) are never suggested.
 *
 * New-item fallback: an item with no sales history at all (avg is 0, or no
 * velocity was supplied) has no demand signal to forecast from. When
 * `useFallbackForNewItems` is on - the DEFAULT in DEFAULT_REORDER_SETTINGS,
 * per the master prompt - such an item at or below its reorder level gets a
 * suggestion at that reorder level instead of being swallowed by the
 * slow-mover rule. The fallback quantity is the reorder level itself (the
 * minimum level), less anything already on order; shelf-life capping does
 * not apply because there is no demand rate to cap against. Owners who do
 * not want this can set `useFallbackForNewItems: false`.
 */

import type { DemandCalendar } from "./calendar";
import type { VelocityModel } from "./velocity";

export interface ReorderItemInput {
  itemId: string;
  name: string;
  /** on hand − reserved */
  available: number;
  reorderLevel: number;
  costPaise: number;
  shelfLifeDays: number | null;
  supplierLeadTimeDays: number;
  /** Units already ordered but not yet received (open purchase orders). Default 0. */
  onOrderQty?: number;
}

export interface ReorderSettings {
  /** Days of cover the owner wants after delivery. */
  coverDays: number;
  /** Extra days of buffer on top of lead time + cover. */
  safetyDays: number;
  /** Total budget for this buy list, paise. */
  spendLimitPaise: number;
  /** Below this average daily demand an item counts as a slow mover. */
  slowMoverThreshold: number;
  /** Never suggest more than this many days of cover (protects shelf life). */
  maxDaysCover?: number;
  /**
   * Suggest the reorder level for items with no sales history (avg/day = 0)
   * that sit at or below their reorder level. Optional for backward
   * compatibility: when absent it defaults to ON (see header). Set false to
   * restore the old behaviour of never suggesting zero-history items.
   */
  useFallbackForNewItems?: boolean;
}

export const DEFAULT_REORDER_SETTINGS: ReorderSettings = {
  coverDays: 7,
  safetyDays: 2,
  spendLimitPaise: 500_000, // ₹5,000
  slowMoverThreshold: 0.1,
  maxDaysCover: 30,
  // Master prompt: fallback minimum level for new items is ON by default.
  useFallbackForNewItems: true,
};

export type Urgency = "critical" | "high" | "normal";

export interface ReorderSuggestion {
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
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * @param today YYYY-MM-DD used for the calendar factor and shelf-life cap.
 */
export function generateSuggestions(
  items: ReorderItemInput[],
  velocityByItem: Map<string, VelocityModel>,
  calendar: DemandCalendar,
  settings: ReorderSettings = DEFAULT_REORDER_SETTINGS,
  today = new Date().toISOString().slice(0, 10)
): ReorderSuggestion[] {
  if (!Number.isInteger(settings.coverDays) || settings.coverDays < 1) {
    throw new RangeError("coverDays must be a positive integer");
  }
  if (settings.spendLimitPaise < 0) throw new RangeError("spendLimitPaise cannot be negative");

  const calendarFactor = calendar.factorFor(today);
  const maxDaysCover = settings.maxDaysCover ?? 30;
  const candidates: Omit<ReorderSuggestion, "rank" | "cappedByBudget">[] = [];

  // Absent on hand-built settings objects from before this flag existed:
  // default ON (master prompt), so old literals keep the new behaviour.
  const useFallbackForNewItems = settings.useFallbackForNewItems ?? true;

  for (const item of items) {
    const velocity = velocityByItem.get(item.itemId);
    const avg = velocity?.avgPerDay ?? 0;
    const onOrderQty = Number.isFinite(item.onOrderQty)
      ? Math.max(0, Math.floor(item.onOrderQty ?? 0))
      : 0;

    if (avg === 0) {
      // No sales history: the slow-mover rule below must not swallow this
      // case - a brand-new item has no demand signal, so fall back to its
      // reorder level as the minimum quantity (less anything on order).
      if (useFallbackForNewItems && item.reorderLevel > 0 && item.available <= item.reorderLevel) {
        const qty = Math.floor(item.reorderLevel) - onOrderQty;
        if (qty > 0) {
          candidates.push({
            itemId: item.itemId,
            name: item.name,
            avgPerDay: 0,
            daysLeft: null, // unknown: no demand rate to divide by
            suggestedQty: qty,
            estimatedCostPaise: qty * item.costPaise,
            urgency: item.available <= 0 ? "critical" : "normal",
            explanation:
              `new item - reorder level fallback (no sales history, ` +
              `${item.available} available at or below reorder level ${item.reorderLevel})`,
            cappedByShelfLife: false, // no rate to cap against
          });
        }
      }
      continue;
    }

    if (avg <= settings.slowMoverThreshold) continue;

    const daysLeft = item.available > 0 ? item.available / avg : 0;
    const horizon = settings.coverDays + item.supplierLeadTimeDays + settings.safetyDays;
    if (daysLeft > horizon) continue; // no reorder needed yet

    const targetDays = Math.min(horizon, maxDaysCover);
    const targetQty = Math.ceil(avg * targetDays * calendarFactor);
    // Subtract what is already on order so we never order the same units twice.
    let qty = Math.max(0, targetQty - item.available - onOrderQty);
    if (qty <= 0) continue;

    let cappedByShelfLife = false;
    if (item.shelfLifeDays !== null && item.shelfLifeDays > 0) {
      const maxSellable = Math.floor(avg * item.shelfLifeDays);
      if (qty > maxSellable) {
        qty = maxSellable;
        cappedByShelfLife = true;
      }
    }
    if (qty <= 0) continue;
    if (qty < item.reorderLevel && item.available > 0) {
      // Keep at least one sensible pack when reordering.
      qty = Math.min(item.reorderLevel, qty + 1);
    }

    const urgency: Urgency = daysLeft <= item.supplierLeadTimeDays ? "critical" : daysLeft <= horizon / 2 ? "high" : "normal";
    const explanation =
      `sells about ${round1(avg)} a day, ${round1(daysLeft)} day${daysLeft === 1 ? "" : "s"} left, ` +
      `supplier takes ${item.supplierLeadTimeDays} day${item.supplierLeadTimeDays === 1 ? "" : "s"}` +
      (calendarFactor !== 1 ? `, demand ×${round1(calendarFactor)} today` : "") +
      (cappedByShelfLife ? `, capped by ${item.shelfLifeDays}-day shelf life` : "");

    candidates.push({
      itemId: item.itemId,
      name: item.name,
      avgPerDay: avg,
      daysLeft,
      suggestedQty: qty,
      estimatedCostPaise: qty * item.costPaise,
      urgency,
      explanation,
      cappedByShelfLife,
    });
  }

  // Most urgent first: soonest stockout, then highest velocity.
  candidates.sort(
    (a, b) => (a.daysLeft ?? Number.POSITIVE_INFINITY) - (b.daysLeft ?? Number.POSITIVE_INFINITY) || b.avgPerDay - a.avgPerDay
  );

  let remainingBudget = settings.spendLimitPaise;
  const result: ReorderSuggestion[] = [];
  for (const candidate of candidates) {
    const cost = candidate.estimatedCostPaise;
    let qty = candidate.suggestedQty;
    let cappedByBudget = false;
    if (cost > remainingBudget) {
      const affordable = candidate.avgPerDay > 0
        ? Math.floor(remainingBudget / Math.max(1, Math.round(cost / candidate.suggestedQty)))
        : 0;
      if (affordable <= 0) {
        result.push({
          ...candidate,
          rank: result.length + 1,
          suggestedQty: 0,
          estimatedCostPaise: 0,
          cappedByBudget: true,
        });
        continue;
      }
      qty = affordable;
      cappedByBudget = true;
    }
    const estimatedCost = qty * Math.round(cost / candidate.suggestedQty);
    remainingBudget -= estimatedCost;
    result.push({
      ...candidate,
      rank: result.length + 1,
      suggestedQty: qty,
      estimatedCostPaise: estimatedCost,
      cappedByBudget,
    });
  }
  return result;
}
