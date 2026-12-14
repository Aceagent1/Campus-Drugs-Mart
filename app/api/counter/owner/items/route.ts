import { NextResponse } from "next/server";
import { withCounter, counterJson } from "../../_shared";
import { getCounterServices } from "@/lib/inventory/services";
import { InventoryError, type ItemInput } from "@/lib/inventory/types";
import { can } from "@/lib/security/counter/permissions";
import { assertStepUp } from "@/lib/security/counter/session";

export const dynamic = "force-dynamic";

/** Owner/manager: list items (search, low stock) for the inventory screens. */
export async function GET(request: Request): Promise<NextResponse> {
  return withCounter(request, "counter:stock_adjust", { bucket: "owner-items", limit: 120 }, async () => {
    const params = new URL(request.url).searchParams;
    const services = getCounterServices();
    const items = await services.repo.listItems({
      query: params.get("q") ?? undefined,
      activeOnly: params.get("all") !== "true",
      lowStockOnly: params.get("lowStock") === "true",
    });
    const withStock = await Promise.all(
      items.slice(0, 500).map(async (item) => ({ item, stock: await services.repo.getStock(item.id) }))
    );
    return counterJson({ items: withStock });
  });
}

/**
 * Owner: create or update an item (name, barcodes, MRP, GST, HSN, reorder level…).
 * Manager (D-032): CREATE-only via counter:item_create (the counter scan-add
 * popup) — sending an existing id (an update) still requires owner settings.
 * D-034: updates additionally need a recent TOTP step-up for password-derived
 * actors (assertStepUp below); CREATE is deliberately NOT step-up gated —
 * a hub owner creating an item has manager-create parity (D-032), and PIN
 * managers create without any step-up by design.
 */
export async function POST(request: Request): Promise<NextResponse> {
  return withCounter(
    request,
    "counter:item_create",
    { bucket: "owner-items-write", limit: 40, requireSameOrigin: true },
    async ({ actor, body }) => {
      const input = await body<ItemInput>();
      if (!input || typeof input.name !== "string" || !Array.isArray(input.barcodes)) {
        throw new InventoryError("VALIDATION_ERROR", 400, "name and barcodes are required.");
      }
      const isUpdate = typeof input.id === "string" && input.id.length > 0;
      if (isUpdate && !can(actor.actorRole, "counter:settings")) {
        throw new InventoryError("PERMISSION_DENIED", 403, "Only the owner can edit existing items.");
      }
      // Updates only: route-level requireStepUp stays OFF so creates pass.
      if (isUpdate) assertStepUp(actor);
      const item = await getCounterServices().repo.saveItem(isUpdate ? input : { ...input, id: undefined });
      return counterJson({ item }, 201);
    }
  );
}
