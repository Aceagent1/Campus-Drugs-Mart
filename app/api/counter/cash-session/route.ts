import { NextResponse } from "next/server";
import { withCounter, counterJson } from "../_shared";
import { getCounterServices } from "@/lib/inventory/services";
import { InventoryError } from "@/lib/inventory/types";

export const dynamic = "force-dynamic";

/** Current open cash session for the device (or ?deviceId= for owners). */
export async function GET(request: Request): Promise<NextResponse> {
  return withCounter(request, "counter:bill", { bucket: "counter-cash-get", limit: 120 }, async ({ actor }) => {
    const deviceId = new URL(request.url).searchParams.get("deviceId") ?? actor.deviceId;
    if (!deviceId) throw new InventoryError("VALIDATION_ERROR", 400, "deviceId is required.");
    if (actor.deviceId && deviceId !== actor.deviceId) {
      throw new InventoryError("PERMISSION_DENIED", 403, "Not your device.");
    }
    const session = await getCounterServices().repo.getOpenCashSession(deviceId);
    return counterJson({ session });
  });
}

/** Opens the cash drawer session for the day/shift. */
export async function POST(request: Request): Promise<NextResponse> {
  return withCounter(
    request,
    "counter:cash_open",
    { bucket: "counter-cash-open", limit: 20, requireSameOrigin: true },
    async ({ actor, body }) => {
      const input = await body<{ deviceId?: string; openingCashPaise?: number }>();
      const deviceId = input.deviceId ?? actor.deviceId;
      if (!deviceId) throw new InventoryError("VALIDATION_ERROR", 400, "deviceId is required.");
      if (actor.deviceId && deviceId !== actor.deviceId) {
        throw new InventoryError("PERMISSION_DENIED", 403, "Not your device.");
      }
      const session = await getCounterServices().repo.openCashSession({
        deviceId,
        cashierId: actor.actorId,
        openingCashPaise: input.openingCashPaise ?? 0,
      });
      return counterJson({ session }, 201);
    }
  );
}
