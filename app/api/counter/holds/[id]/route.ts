import { NextResponse } from "next/server";
import { withCounter, counterJson } from "../../_shared";
import { holdDeviceScope } from "../route";
import { getCounterServices } from "@/lib/inventory/services";
import { InventoryError } from "@/lib/inventory/types";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * Resume a held bill (removes it from the hold list and returns it).
 * Ownership: the hold must belong to the caller's device/actor scope —
 * another device's (or hub actor's) hold is a 404, never resumable (F2-B2).
 */
export async function POST(request: Request, context: RouteContext): Promise<NextResponse> {
  return withCounter(
    request,
    "counter:hold",
    { bucket: "counter-holds", limit: 120, requireSameOrigin: true },
    async ({ actor }) => {
      const { id } = await context.params;
      const services = getCounterServices();
      const mine = await services.repo.listHeldBills(holdDeviceScope(actor));
      if (!mine.some((hold) => hold.id === id)) {
        throw new InventoryError("VALIDATION_ERROR", 404, "Held bill not found.");
      }
      const held = await services.repo.resumeBill(id);
      if (!held) throw new InventoryError("VALIDATION_ERROR", 404, "Held bill not found.");
      return counterJson({ hold: held });
    }
  );
}

/** Discard a held bill (own scope only; foreign ids 404). */
export async function DELETE(request: Request, context: RouteContext): Promise<NextResponse> {
  return withCounter(
    request,
    "counter:hold",
    { bucket: "counter-holds", limit: 120, requireSameOrigin: true },
    async ({ actor }) => {
      const { id } = await context.params;
      const services = getCounterServices();
      const mine = await services.repo.listHeldBills(holdDeviceScope(actor));
      if (!mine.some((hold) => hold.id === id)) {
        throw new InventoryError("VALIDATION_ERROR", 404, "Held bill not found.");
      }
      await services.repo.discardHeldBill(id);
      return counterJson({ ok: true });
    }
  );
}
