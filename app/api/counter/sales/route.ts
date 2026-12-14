import { NextResponse } from "next/server";
import { withCounter, counterJson } from "../_shared";
import { getCounterServices } from "@/lib/inventory/services";
import { shouldBlockTaxUnverifiedItems } from "@/lib/inventory/repository";
import { getRepositories } from "@/lib/adapters";
import { InventoryError, type SaleInput } from "@/lib/inventory/types";

export const dynamic = "force-dynamic";

/** Creates a counter sale (or returns the existing one for a repeated clientUuid). */
export async function POST(request: Request): Promise<NextResponse> {
  return withCounter(
    request,
    "counter:bill",
    { bucket: "counter-sales", limit: 60, requireSameOrigin: true },
    async ({ actor, clientIp, body }) => {
      const input = await body<SaleInput>();
      if (typeof input.clientUuid !== "string" || !Array.isArray(input.lines)) {
        throw new InventoryError("VALIDATION_ERROR", 400, "clientUuid and lines are required.");
      }
      const deviceId = input.deviceId ?? actor.deviceId;
      if (!deviceId) {
        throw new InventoryError("VALIDATION_ERROR", 400, "deviceId is required.");
      }
      if (actor.deviceId && deviceId !== actor.deviceId) {
        throw new InventoryError("PERMISSION_DENIED", 403, "You can only bill from your own device.");
      }

      // D-038: absent setting = blocked (default ON until CA clears it).
      const blockTaxUnverifiedItems = shouldBlockTaxUnverifiedItems(
        await getRepositories().getSettings()
      );
      const sale = await getCounterServices().repo.completeSale(
        { ...input, deviceId },
        {
          actorId: actor.actorId,
          actorRole: actor.actorRole,
          deviceId,
          ipAddress: clientIp,
          blockTaxUnverifiedItems,
        }
      );
      return counterJson({ sale }, 201);
    }
  );
}

/** Lists sales (owner/manager reports only). */
export async function GET(request: Request): Promise<NextResponse> {
  return withCounter(request, "counter:reports", { bucket: "counter-sales-list", limit: 60 }, async () => {
    const sales = await getCounterServices().repo.listSales();
    return counterJson({ sales: sales.slice(-200).reverse() });
  });
}
