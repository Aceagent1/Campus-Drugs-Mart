/**
 * Stock valuation: `available × cost` per item.
 *
 * `available` is `onHand − reserved` from `StockLevel`, i.e. only stock the
 * counter/storefront can actually sell is valued. `costPaise` is the ex-tax
 * purchase cost from the item master. Rows for unknown items are valued at 0
 * and flagged with `costKnown: false` rather than dropped.
 */

import type { Item, Paise, StockLevel } from "@/lib/inventory/types";

export interface StockValuationLine {
  itemId: string;
  name: string;
  onHand: number;
  reserved: number;
  available: number;
  costPaise: Paise;
  valuePaise: Paise;
  costKnown: boolean;
}

export interface StockValuation {
  lines: StockValuationLine[];
  totalAvailableUnits: number;
  totalValuePaise: Paise;
}

/** Value every stock row at the catalogue cost per available unit. */
export function valueStock(
  stock: readonly StockLevel[],
  items: readonly Item[]
): StockValuation {
  const byId = new Map(items.map((item) => [item.id, item] as const));
  const lines = stock
    .map((level): StockValuationLine => {
      const item = byId.get(level.itemId);
      const costPaise = item?.costPaise ?? 0;
      return {
        itemId: level.itemId,
        name: item?.name ?? "(unknown item)",
        onHand: level.onHand,
        reserved: level.reserved,
        available: level.available,
        costPaise,
        valuePaise: level.available * costPaise,
        costKnown: item !== undefined,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name) || a.itemId.localeCompare(b.itemId));
  return {
    lines,
    totalAvailableUnits: lines.reduce((sum, line) => sum + line.available, 0),
    totalValuePaise: lines.reduce((sum, line) => sum + line.valuePaise, 0),
  };
}
