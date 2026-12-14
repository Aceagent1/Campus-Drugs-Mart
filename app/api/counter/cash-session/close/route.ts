import { NextResponse } from "next/server";
import { withCounter, counterJson } from "../../_shared";
import { getCounterServices } from "@/lib/inventory/services";
import { InventoryError } from "@/lib/inventory/types";

export const dynamic = "force-dynamic";

/** Day/shift close: counted cash vs expected, variance is kept for audit. */
export async function POST(request: Request): Promise<NextResponse> {
  return withCounter(
    request,
    "counter:cash_close",
    { bucket: "counter-cash-close", limit: 20, requireSameOrigin: true },
    async ({ actor, body }) => {
      const input = await body<{
        sessionId?: string;
        countedCashPaise?: number;
        notes?: string | null;
      }>();
      if (!input.sessionId || typeof input.countedCashPaise !== "number") {
        throw new InventoryError("VALIDATION_ERROR", 400, "sessionId and countedCashPaise are required.");
      }
      const session = await getCounterServices().repo.closeCashSession({
        sessionId: input.sessionId,
        countedCashPaise: input.countedCashPaise,
        actorId: actor.actorId,
        notes: input.notes ?? null,
      });
      return counterJson({ session });
    }
  );
}
