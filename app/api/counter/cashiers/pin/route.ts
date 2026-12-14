import { NextResponse } from "next/server";
import { withCounter, counterJson } from "../../_shared";
import { getCounterServices } from "@/lib/inventory/services";
import { InventoryError } from "@/lib/inventory/types";
import { assertValidPin, loginWithPin } from "@/lib/security/counter/pin";
import { hashPassword } from "@/lib/security/counter/compat";

export const dynamic = "force-dynamic";

/**
 * Change your own PIN (any signed-in counter user): requires the current PIN.
 * Owners may reset any PIN via /api/counter/owner/cashiers instead.
 */
export async function POST(request: Request): Promise<NextResponse> {
  return withCounter(
    request,
    "counter:bill",
    { bucket: "cashier-pin-change", limit: 10, requireSameOrigin: true },
    async ({ actor, body }) => {
      if (actor.source !== "counter-session") {
        throw new InventoryError("VALIDATION_ERROR", 400, "Sign in with a cashier PIN to change it.");
      }
      const input = await body<{ currentPin?: string; newPin?: string }>();
      if (!input.currentPin || !input.newPin) {
        throw new InventoryError("VALIDATION_ERROR", 400, "currentPin and newPin are required.");
      }
      if (input.currentPin === input.newPin) {
        throw new InventoryError("VALIDATION_ERROR", 400, "The new PIN must be different.");
      }
      try {
        assertValidPin(input.newPin);
      } catch (err) {
        throw new InventoryError("VALIDATION_ERROR", 400, err instanceof Error ? err.message : "Invalid PIN.");
      }

      const services = getCounterServices();
      const check = await loginWithPin(services.cashiers, actor.actorId, input.currentPin);
      if (!check.ok) {
        throw new InventoryError("PERMISSION_DENIED", 403, "Current PIN is not correct.");
      }
      await services.cashiers.save({
        ...check.cashier,
        pinHash: await hashPassword(input.newPin),
        failedAttempts: 0,
        lockedUntil: null,
      });
      return counterJson({ ok: true });
    }
  );
}
