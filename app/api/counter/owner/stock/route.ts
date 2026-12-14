import { NextResponse } from "next/server";
import { withCounter, counterJson } from "../../_shared";
import { getCounterServices } from "@/lib/inventory/services";
import { InventoryError } from "@/lib/inventory/types";

export const dynamic = "force-dynamic";

interface StockBody {
  itemId?: string;
  barcode?: string;
  mode?: "receive" | "adjust" | "count";
  /** Units received/adjusted (positive) or the counted quantity for mode=count. */
  quantity?: number;
  reason?: string;
  unitCostPaise?: number;
}

/**
 * Owner/manager stock operations on the ledger:
 *  receive – goods received (positive)
 *  adjust  – manual correction (signed), reason required
 *  count   – stock count: posts the difference to the expected quantity
 * All are append-only movements; nothing is deleted.
 */
export async function POST(request: Request): Promise<NextResponse> {
  return withCounter(
    request,
    "counter:stock_adjust",
    // D-034: every stock mode (receive/adjust/count) needs a recent step-up
    // for password-derived actors; counter PIN managers are exempt.
    { bucket: "owner-stock", limit: 60, requireSameOrigin: true, requireStepUp: true },
    async ({ actor, body }) => {
      const input = await body<StockBody>();
      const services = getCounterServices();

      const item = input.itemId
        ? await services.repo.getItem(input.itemId)
        : input.barcode
          ? await services.repo.getItemByBarcode(input.barcode)
          : null;
      if (!item) throw new InventoryError("ITEM_NOT_FOUND", 404, "Item not found for that id/barcode.");
      if (typeof input.quantity !== "number" || !Number.isInteger(input.quantity)) {
        throw new InventoryError("INVALID_QUANTITY", 400, "quantity must be an integer.");
      }

      let delta: number;
      let type: "goods_received" | "adjustment" | "stock_count";
      if (input.mode === "receive") {
        if (input.quantity <= 0 || input.quantity > 10000) {
          throw new InventoryError("INVALID_QUANTITY", 400, "Receive quantity must be 1..10000.");
        }
        delta = input.quantity;
        type = "goods_received";
      } else if (input.mode === "adjust") {
        if (input.quantity === 0 || Math.abs(input.quantity) > 10000) {
          throw new InventoryError("INVALID_QUANTITY", 400, "Adjustment must be non-zero, max 10000.");
        }
        if (!input.reason?.trim()) {
          throw new InventoryError("VALIDATION_ERROR", 400, "A reason is required for an adjustment.");
        }
        delta = input.quantity;
        type = "adjustment";
      } else if (input.mode === "count") {
        if (input.quantity < 0 || input.quantity > 1_000_000) {
          throw new InventoryError("INVALID_QUANTITY", 400, "Counted quantity is invalid.");
        }
        const stock = await services.repo.getStock(item.id);
        delta = input.quantity - stock.onHand;
        // delta === 0 still posts a zero-delta stock_count movement below:
        // it is the verification marker that clears `unverified`.
        type = "stock_count";
      } else {
        throw new InventoryError("VALIDATION_ERROR", 400, "mode must be receive, adjust or count.");
      }

      const movement = await services.repo.applyMovement({
        itemId: item.id,
        type,
        quantityDelta: delta,
        reason:
          type === "stock_count"
            ? `Stock count: expected ${input.quantity - delta}, counted ${input.quantity}`
            : (input.reason ?? null),
        unitCostPaise: input.unitCostPaise ?? null,
        refType: "owner_screen",
        refId: null,
        actorId: actor.actorId,
      });
      const stock = await services.repo.getStock(item.id);
      return counterJson({ movement, stock });
    }
  );
}
