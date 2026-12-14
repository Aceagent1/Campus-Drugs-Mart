/**
 * Gross profit per item.
 *
 * FORMULA / ASSUMPTIONS (documented for the CA review):
 * - Revenue is taken NET OF GST: `SaleLine.taxablePaise` (MRP is tax-inclusive
 *   and the GST engine already split tax out of each line).
 * - Cost is `Item.costPaise × quantity`, because `Item.costPaise` is defined as
 *   the ex-tax purchase cost per unit.
 * - Gross profit = revenue ex-tax − cost. This is the standard trading margin
 *   before expenses; it is not net profit.
 * - Bill round-off is ignored (it is a rounding artefact, not margin), and
 *   credit notes are not netted because the frozen `CreditNote` contract has
 *   no per-line GST split or cost recovery. Returns should be reviewed with
 *   the sales summary.
 * - Only finalized sales inside the IST date range are counted. If a sold item
 *   is missing from the catalogue its cost is treated as 0 and `costKnown` is
 *   false so the report can flag it instead of silently overstating profit.
 */

import type { Item, Paise, Sale } from "@/lib/inventory/types";
import { inIstRange, type IstDateRange } from "./ist";

export interface ItemGrossProfit {
  itemId: string;
  name: string;
  quantitySold: number;
  revenueExTaxPaise: Paise;
  costPaise: Paise;
  grossProfitPaise: Paise;
  costKnown: boolean;
}

export interface GrossProfitReport {
  items: ItemGrossProfit[];
  totalRevenueExTaxPaise: Paise;
  totalCostPaise: Paise;
  totalGrossProfitPaise: Paise;
}

export interface GrossProfitOptions {
  range?: IstDateRange;
}

/** Gross profit per item for finalized sales in an IST date range. */
export function grossProfitByItem(
  sales: readonly Sale[],
  items: readonly Item[],
  options: GrossProfitOptions = {}
): GrossProfitReport {
  const { range = {} } = options;
  const costByItem = new Map(items.map((item) => [item.id, item.costPaise] as const));
  const rows = new Map<
    string,
    { name: string; quantity: number; revenue: number; cost: number; costKnown: boolean }
  >();

  for (const sale of sales) {
    if (sale.status !== "finalized" || !inIstRange(sale.createdAt, range)) continue;
    for (const line of sale.lines) {
      const cost = costByItem.get(line.itemId);
      const row = rows.get(line.itemId) ?? {
        name: line.nameSnapshot,
        quantity: 0,
        revenue: 0,
        cost: 0,
        costKnown: cost !== undefined,
      };
      row.name = line.nameSnapshot;
      row.quantity += line.quantity;
      row.revenue += line.taxablePaise;
      row.cost += (cost ?? 0) * line.quantity;
      row.costKnown = row.costKnown && cost !== undefined;
      rows.set(line.itemId, row);
    }
  }

  const result: ItemGrossProfit[] = [...rows.entries()]
    .map(([itemId, row]) => ({
      itemId,
      name: row.name,
      quantitySold: row.quantity,
      revenueExTaxPaise: row.revenue,
      costPaise: row.cost,
      grossProfitPaise: row.revenue - row.cost,
      costKnown: row.costKnown,
    }))
    .sort((a, b) => b.grossProfitPaise - a.grossProfitPaise || a.name.localeCompare(b.name));

  return {
    items: result,
    totalRevenueExTaxPaise: result.reduce((sum, row) => sum + row.revenueExTaxPaise, 0),
    totalCostPaise: result.reduce((sum, row) => sum + row.costPaise, 0),
    totalGrossProfitPaise: result.reduce((sum, row) => sum + row.grossProfitPaise, 0),
  };
}
