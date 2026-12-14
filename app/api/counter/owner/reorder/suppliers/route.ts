import { NextResponse } from "next/server";
import { withCounter, counterJson } from "../../../_shared";
import { automationGate } from "../_shared";
import { getCounterServices } from "@/lib/inventory/services";
import { InventoryError } from "@/lib/inventory/types";
import { searchSuppliers } from "@/lib/suppliers/search";
import {
  validateSupplierInput,
  type SupplierInput,
} from "@/lib/suppliers/validation";

export const dynamic = "force-dynamic";

/** Owner/manager: supplier directory (optional `?q=` search). */
export async function GET(request: Request): Promise<NextResponse> {
  const disabled = automationGate();
  if (disabled) return disabled;

  return withCounter(
    request,
    "counter:stock_adjust",
    { bucket: "owner-reorder-suppliers", limit: 120 },
    async () => {
      const query = new URL(request.url).searchParams.get("q") ?? "";
      const suppliers = await getCounterServices().repo.listSuppliers();
      return counterJson({ suppliers: searchSuppliers(suppliers, query) });
    }
  );
}

/** Owner: create or update a supplier (name required, Indian phone optional, lead time 0..60). */
export async function POST(request: Request): Promise<NextResponse> {
  const disabled = automationGate();
  if (disabled) return disabled;

  return withCounter(
    request,
    "counter:settings",
    { bucket: "owner-reorder-suppliers-write", limit: 30, requireSameOrigin: true },
    async ({ actor, body }) => {
      const input = await body<SupplierInput & { id?: unknown }>();
      const result = validateSupplierInput(input);
      if (!result.ok) {
        throw new InventoryError(
          "VALIDATION_ERROR",
          400,
          Object.values(result.errors).join(" ") || "Invalid supplier.",
          { errors: result.errors }
        );
      }
      const services = getCounterServices();
      const supplier = await services.repo.saveSupplier({
        ...result.value,
        ...(typeof input.id === "string" && input.id.trim() ? { id: input.id.trim() } : {}),
      });
      await services.repo.appendAudit({
        actorId: actor.actorId,
        actorRole: actor.actorRole,
        action: "SUPPLIER_SAVED",
        entityType: "supplier",
        entityId: supplier.id,
        summary: `Supplier ${supplier.name} saved`,
        metadata: { leadTimeDays: supplier.leadTimeDays },
        ipAddress: null,
      });
      return counterJson({ supplier }, 201);
    }
  );
}
