import { NextResponse } from "next/server";
import { withCounter, counterJson } from "../../_shared";
import { automationGate } from "./_shared";
import { getCounterServices } from "@/lib/inventory/services";
import { InventoryError } from "@/lib/inventory/types";
import {
  buildBuyList,
  deriveOnOrderQtyByItem,
  deriveStockoutDaysByItem,
  istDate,
  settingsFromQuery,
} from "@/lib/suppliers/buy-list";
import type { ReorderSettings } from "@/lib/automation/suggestions";

export const dynamic = "force-dynamic";

/**
 * Owner/manager: ranked buy list with explanations, days left, suggested
 * quantities, estimated cost and supplier info. Suggestions only - this route
 * never creates an order.
 */
export async function GET(request: Request): Promise<NextResponse> {
  const disabled = automationGate();
  if (disabled) return disabled;

  return withCounter(
    request,
    "counter:stock_adjust",
    { bucket: "owner-reorder-buy-list", limit: 120 },
    async () => {
      const params = new URL(request.url).searchParams;
      let settings: ReorderSettings;
      try {
        settings = settingsFromQuery(params);
      } catch (err) {
        throw new InventoryError(
          "VALIDATION_ERROR",
          400,
          err instanceof Error ? err.message : "Invalid reorder settings."
        );
      }

      const services = getCounterServices();
      const [items, stock, sales, suppliers, movements, purchaseOrders] =
        await Promise.all([
          services.repo.listItems({ activeOnly: true }),
          services.repo.listStock(),
          services.repo.listSales(),
          services.repo.listSuppliers(),
          services.repo.listMovements(),
          services.repo.listPurchaseOrders(),
        ]);

      const today = istDate(new Date());
      const result = buildBuyList({
        items,
        stockByItem: new Map(stock.map((level) => [level.itemId, level])),
        sales,
        suppliers,
        settings,
        today,
        // Pragmatic stockout derivation from the ledger (opening-stock
        // snapshot per day; see deriveStockoutDaysByItem for the rules).
        stockoutDaysByItem: deriveStockoutDaysByItem(movements, today),
        onOrderQtyByItem: deriveOnOrderQtyByItem(purchaseOrders),
      });
      return counterJson(result);
    }
  );
}
