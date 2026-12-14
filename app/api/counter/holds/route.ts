import { NextResponse } from "next/server";
import { withCounter, counterJson } from "../_shared";
import { getCounterServices } from "@/lib/inventory/services";
import { InventoryError, type HeldBill } from "@/lib/inventory/types";
import type { CounterActor } from "@/lib/security/counter/session";

export const dynamic = "force-dynamic";

/**
 * Device scope for held bills. PIN sessions carry a real deviceId; hub
 * sessions (owner/staff) have none, so they get a stable per-actor scope
 * (`hub:<actorId>`) — holds stay visible/resumable for that same hub actor
 * instead of failing with "A device session is required" (F2-B2).
 */
export function holdDeviceScope(actor: CounterActor): string {
  return actor.deviceId ?? `hub:${actor.actorId}`;
}

/** Held bills for this device/actor scope. */
export async function GET(request: Request): Promise<NextResponse> {
  return withCounter(request, "counter:hold", { bucket: "counter-holds", limit: 120 }, async ({ actor }) => {
    const holds = await getCounterServices().repo.listHeldBills(holdDeviceScope(actor));
    return counterJson({ holds });
  });
}

/** Park the current bill. */
export async function POST(request: Request): Promise<NextResponse> {
  return withCounter(
    request,
    "counter:hold",
    { bucket: "counter-holds", limit: 120, requireSameOrigin: true },
    async ({ actor, body }) => {
      const input = await body<Omit<HeldBill, "id" | "createdAt" | "deviceId">>();
      if (!Array.isArray(input.lines)) {
        throw new InventoryError("VALIDATION_ERROR", 400, "lines are required.");
      }
      const held = await getCounterServices().repo.holdBill({
        deviceId: holdDeviceScope(actor),
        label: (input.label ?? "Held bill").slice(0, 60),
        lines: input.lines,
        customerName: input.customerName ?? null,
        customerPhone: input.customerPhone ?? null,
      });
      return counterJson({ hold: held }, 201);
    }
  );
}
