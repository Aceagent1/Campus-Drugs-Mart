import { NextResponse } from "next/server";
import { withCounter, counterJson } from "../_shared";
import { getCounterServices } from "@/lib/inventory/services";
import { shouldBlockTaxUnverifiedItems } from "@/lib/inventory/repository";
import { getRepositories } from "@/lib/adapters";
import { InventoryError, type SaleInput } from "@/lib/inventory/types";

export const dynamic = "force-dynamic";

/**
 * Offline sync: accepts a batch of sales queued on the counter device.
 * Each sale is idempotent by clientUuid, so the same batch can be resent
 * safely after a dropped connection. Partial success is reported per sale.
 */
export async function POST(request: Request): Promise<NextResponse> {
  return withCounter(
    request,
    "counter:bill",
    { bucket: "counter-sync", limit: 30, requireSameOrigin: true },
    async ({ actor, clientIp, body }) => {
      const input = await body<{ deviceId?: string; sales?: SaleInput[] }>();
      const deviceId = input.deviceId ?? actor.deviceId;
      if (!deviceId) throw new InventoryError("VALIDATION_ERROR", 400, "deviceId is required.");
      if (actor.deviceId && deviceId !== actor.deviceId) {
        throw new InventoryError("PERMISSION_DENIED", 403, "You can only sync your own device.");
      }
      const sales = input.sales ?? [];
      if (!Array.isArray(sales) || sales.length === 0 || sales.length > 50) {
        throw new InventoryError("VALIDATION_ERROR", 400, "sales must contain 1-50 queued sales.");
      }

      const repo = getCounterServices().repo;
      // D-038: absent setting = blocked (default ON until CA clears it).
      const blockTaxUnverifiedItems = shouldBlockTaxUnverifiedItems(
        await getRepositories().getSettings()
      );
      const results: Array<{ clientUuid: string; ok: boolean; saleId?: string; error?: string; code?: string }> = [];
      for (const sale of sales) {
        try {
          if (typeof sale.clientUuid !== "string" || !Array.isArray(sale.lines)) {
            throw new InventoryError("VALIDATION_ERROR", 400, "Malformed queued sale.");
          }
          const saved = await repo.completeSale(
            { ...sale, deviceId },
            {
              actorId: actor.actorId,
              actorRole: actor.actorRole,
              deviceId,
              ipAddress: clientIp,
              blockTaxUnverifiedItems,
            }
          );
          results.push({ clientUuid: sale.clientUuid, ok: true, saleId: saved.id });
        } catch (err) {
          const known = err instanceof InventoryError;
          results.push({
            clientUuid: typeof sale.clientUuid === "string" ? sale.clientUuid : "unknown",
            ok: false,
            error: known ? err.message : "Sale could not be synced.",
            code: known ? err.code : "INTERNAL_ERROR",
          });
        }
      }
      return counterJson({ results });
    }
  );
}
