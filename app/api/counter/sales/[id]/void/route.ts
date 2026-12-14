import { NextResponse } from "next/server";
import { withCounter, counterJson } from "../../../_shared";
import { getCounterServices } from "@/lib/inventory/services";
import { InventoryError } from "@/lib/inventory/types";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/** Voids a finalized sale (owner/manager only) with reversing stock movements. */
export async function POST(request: Request, context: RouteContext): Promise<NextResponse> {
  return withCounter(
    request,
    "counter:void_sale",
    { bucket: "counter-void", limit: 20, requireSameOrigin: true },
    async ({ actor, clientIp, body }) => {
      const { id } = await context.params;
      const input = await body<{ reason?: string }>();
      if (!input.reason?.trim()) {
        throw new InventoryError("VALIDATION_ERROR", 400, "reason is required.");
      }
      const sale = await getCounterServices().repo.voidSale(id, input.reason, {
        actorId: actor.actorId,
        actorRole: actor.actorRole,
        deviceId: actor.deviceId ?? "owner",
        ipAddress: clientIp,
      });
      return counterJson({ sale });
    }
  );
}
