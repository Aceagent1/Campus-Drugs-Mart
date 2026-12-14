import { NextResponse } from "next/server";
import { withCounter, counterJson } from "../../../_shared";
import { getCounterServices } from "@/lib/inventory/services";
import { InventoryError } from "@/lib/inventory/types";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * Reserved lines for one online order (pack verification).
 * Derived from the append-only ledger: net reservedDelta per item for the
 * order reference. Items fully released/converted drop out automatically.
 */
export async function GET(request: Request, context: RouteContext): Promise<NextResponse> {
  return withCounter(request, "counter:bill", { bucket: "counter-pack-lines", limit: 120 }, async () => {
    const { id } = await context.params;
    if (!id?.trim()) throw new InventoryError("VALIDATION_ERROR", 400, "order id is required.");

    const repo = getCounterServices().repo;
    const movements = await repo.listMovements();
    const byItem = new Map<string, number>();
    for (const movement of movements) {
      if (movement.refType !== "online_order" || movement.refId !== id) continue;
      byItem.set(movement.itemId, (byItem.get(movement.itemId) ?? 0) + movement.reservedDelta);
    }

    const lines: Array<{ itemId: string; name: string; quantity: number; barcode: string | null }> = [];
    for (const [itemId, quantity] of byItem) {
      if (quantity <= 0) continue;
      const item = await repo.getItem(itemId);
      lines.push({
        itemId,
        name: item?.name ?? "Unknown item",
        quantity,
        barcode: item?.barcodes[0]?.code ?? null,
      });
    }
    lines.sort((a, b) => a.name.localeCompare(b.name));
    return counterJson({ orderId: id, lines, totalUnits: lines.reduce((s, l) => s + l.quantity, 0) });
  });
}
