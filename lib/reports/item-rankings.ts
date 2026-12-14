/**
 * Top / slow item rankings by quantity and revenue.
 *
 * Revenue is the tax-inclusive line value (`SaleLine.lineTotalPaise`), i.e.
 * what the customer paid for that line after discounts. Only finalized sales
 * inside the IST date range are counted; voided bills are ignored.
 *
 * When a catalogue (`items`) is supplied, items with no sales are included in
 * the slow lists with zero quantity and revenue, which is what an owner wants
 * to see for "never sold" stock. The lists are capped by `limit` (default 10).
 */

import type { Item, Paise, Sale } from "@/lib/inventory/types";
import { inIstRange, type IstDateRange } from "./ist";

export interface ItemSalesAggregate {
  itemId: string;
  /** Latest name snapshot seen in the sales, or the catalogue name. */
  name: string;
  quantity: number;
  revenuePaise: Paise;
  billCount: number;
}

export interface ItemRankingOptions {
  range?: IstDateRange;
  /** Maximum entries per list. Default 10. */
  limit?: number;
  /** Catalogue to include zero-movers in the slow lists. */
  items?: readonly Item[];
}

export interface ItemRanking {
  topByRevenue: ItemSalesAggregate[];
  topByQuantity: ItemSalesAggregate[];
  slowByRevenue: ItemSalesAggregate[];
  slowByQuantity: ItemSalesAggregate[];
}

interface MutableAggregate {
  itemId: string;
  name: string;
  quantity: number;
  revenuePaise: number;
  saleIds: Set<string>;
}

function toAggregate(entry: MutableAggregate): ItemSalesAggregate {
  return {
    itemId: entry.itemId,
    name: entry.name,
    quantity: entry.quantity,
    revenuePaise: entry.revenuePaise,
    billCount: entry.saleIds.size,
  };
}

/** Rank items of finalized sales in an IST date range. */
export function rankItems(
  sales: readonly Sale[],
  options: ItemRankingOptions = {}
): ItemRanking {
  const { range = {}, limit = 10, items } = options;
  const aggregates = new Map<string, MutableAggregate>();
  for (const sale of sales) {
    if (sale.status !== "finalized" || !inIstRange(sale.createdAt, range)) continue;
    for (const line of sale.lines) {
      const entry = aggregates.get(line.itemId) ?? {
        itemId: line.itemId,
        name: line.nameSnapshot,
        quantity: 0,
        revenuePaise: 0,
        saleIds: new Set<string>(),
      };
      entry.name = line.nameSnapshot;
      entry.quantity += line.quantity;
      entry.revenuePaise += line.lineTotalPaise;
      entry.saleIds.add(sale.id);
      aggregates.set(line.itemId, entry);
    }
  }
  if (items) {
    for (const item of items) {
      if (aggregates.has(item.id)) continue;
      aggregates.set(item.id, {
        itemId: item.id,
        name: item.name,
        quantity: 0,
        revenuePaise: 0,
        saleIds: new Set<string>(),
      });
    }
  }

  const sold = [...aggregates.values()]
    .filter((entry) => entry.saleIds.size > 0)
    .map(toAggregate);
  const all = [...aggregates.values()].map(toAggregate);
  const cap = Math.max(0, limit);
  const byRevenue = [...sold].sort(
    (a, b) =>
      b.revenuePaise - a.revenuePaise ||
      b.quantity - a.quantity ||
      a.name.localeCompare(b.name)
  );
  const byQuantity = [...sold].sort(
    (a, b) =>
      b.quantity - a.quantity ||
      b.revenuePaise - a.revenuePaise ||
      a.name.localeCompare(b.name)
  );
  // Slow lists may include catalogue zero-movers; top lists only real sellers.
  const slowByRevenue = [...all].sort(
    (a, b) =>
      a.revenuePaise - b.revenuePaise ||
      a.quantity - b.quantity ||
      a.name.localeCompare(b.name)
  );
  const slowByQuantity = [...all].sort(
    (a, b) =>
      a.quantity - b.quantity ||
      a.revenuePaise - b.revenuePaise ||
      a.name.localeCompare(b.name)
  );
  return {
    topByRevenue: byRevenue.slice(0, cap),
    topByQuantity: byQuantity.slice(0, cap),
    slowByRevenue: slowByRevenue.slice(0, cap),
    slowByQuantity: slowByQuantity.slice(0, cap),
  };
}
