import { NextResponse } from "next/server";
import { withCounter, counterJson } from "../../../_shared";
import { getCounterServices } from "@/lib/inventory/services";
import { InventoryError } from "@/lib/inventory/types";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/** Partial/full return against a finalized sale → credit note + stock back. */
export async function POST(request: Request, context: RouteContext): Promise<NextResponse> {
  return withCounter(
    request,
    "counter:return",
    { bucket: "counter-return", limit: 30, requireSameOrigin: true },
    async ({ actor, clientIp, body }) => {
      const { id } = await context.params;
      const input = await body<{
        returns?: Array<{ itemId: string; quantity: number }>;
        reason?: string;
      }>();
      if (!Array.isArray(input.returns) || input.returns.length === 0) {
        throw new InventoryError("VALIDATION_ERROR", 400, "returns are required.");
      }
      if (!input.reason?.trim()) {
        throw new InventoryError("VALIDATION_ERROR", 400, "reason is required.");
      }
      const creditNote = await getCounterServices().repo.createCreditNote(
        id,
        input.returns,
        input.reason,
        { actorId: actor.actorId, actorRole: actor.actorRole, deviceId: actor.deviceId ?? "owner", ipAddress: clientIp }
      );
      return counterJson({ creditNote }, 201);
    }
  );
}
