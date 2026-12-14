import { NextResponse } from "next/server";
import { withCounter, counterJson } from "../../_shared";
import { getCounterServices } from "@/lib/inventory/services";
import { InventoryError } from "@/lib/inventory/types";
import { assertValidPin, createCashier } from "@/lib/security/counter/pin";
import { hashPassword } from "@/lib/security/counter/compat";

export const dynamic = "force-dynamic";

/** Owner: list cashiers of this deployment (no hashes/secrets). */
export async function GET(request: Request): Promise<NextResponse> {
  return withCounter(request, "counter:settings", { bucket: "owner-cashiers", limit: 60 }, async () => {
    const cashiers = await getCounterServices().cashiers.list();
    return counterJson({
      cashiers: cashiers.map((c) => ({
        id: c.id,
        name: c.name,
        role: c.role,
        isActive: c.isActive,
        lockedUntil: c.lockedUntil,
        createdAt: c.createdAt,
      })),
    });
  });
}

/**
 * Owner: manage the counter team.
 *  { action: "create", name, role: "manager"|"cashier", pin }
 *  { action: "reset-pin", cashierId, pin }
 *  { action: "set-active", cashierId, isActive }
 * This is the handover surface: the client's team and PINs are changed here,
 * not in code.
 */
export async function POST(request: Request): Promise<NextResponse> {
  return withCounter(
    request,
    "counter:settings",
    // D-034: create / reset-pin (and set-active on this same POST) are
    // owner-level PIN mutations — recent step-up required (password actors).
    { bucket: "owner-cashiers-write", limit: 30, requireSameOrigin: true, requireStepUp: true },
    async ({ body }) => {
      const input = await body<{
        action?: string;
        cashierId?: string;
        name?: string;
        role?: "manager" | "cashier";
        pin?: string;
        isActive?: boolean;
      }>();
      const services = getCounterServices();

      if (input.action === "create") {
        if (!input.name || !input.pin) {
          throw new InventoryError("VALIDATION_ERROR", 400, "name and pin are required.");
        }
        try {
          assertValidPin(input.pin);
        } catch (err) {
          throw new InventoryError("VALIDATION_ERROR", 400, err instanceof Error ? err.message : "Invalid PIN.");
        }
        const cashier = await createCashier({
          name: input.name,
          role: input.role === "manager" ? "manager" : "cashier",
          pin: input.pin,
        });
        await services.cashiers.save(cashier);
        return counterJson({ cashier: { id: cashier.id, name: cashier.name, role: cashier.role } }, 201);
      }

      if (input.action === "reset-pin" || input.action === "set-active") {
        const target = input.cashierId ? await services.cashiers.get(input.cashierId) : null;
        if (!target) throw new InventoryError("VALIDATION_ERROR", 404, "Cashier not found.");
        if (input.action === "reset-pin") {
          if (!input.pin) throw new InventoryError("VALIDATION_ERROR", 400, "pin is required.");
          try {
            assertValidPin(input.pin);
          } catch (err) {
            throw new InventoryError("VALIDATION_ERROR", 400, err instanceof Error ? err.message : "Invalid PIN.");
          }
          await services.cashiers.save({
            ...target,
            pinHash: await hashPassword(input.pin),
            failedAttempts: 0,
            lockedUntil: null,
          });
        } else {
          await services.cashiers.save({ ...target, isActive: Boolean(input.isActive) });
        }
        return counterJson({ ok: true });
      }

      throw new InventoryError("VALIDATION_ERROR", 400, "Unknown action.");
    }
  );
}
