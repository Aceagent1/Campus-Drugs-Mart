import { NextResponse } from "next/server";
import { withCounter, counterJson } from "../../../_shared";
import { automationGate } from "../_shared";
import { getCounterServices } from "@/lib/inventory/services";
import {
  InventoryError,
  type PurchaseOrderLine,
} from "@/lib/inventory/types";
import { DEFAULT_REORDER_SETTINGS } from "@/lib/automation/suggestions";

export const dynamic = "force-dynamic";

interface ApproveRow {
  itemId?: unknown;
  quantity?: unknown;
}

interface ApproveBody {
  supplierId?: unknown;
  rows?: unknown;
  spendLimitPaise?: unknown;
  notes?: unknown;
}

/**
 * Owner/manager: approve selected buy-list rows for one supplier. Creates a
 * DRAFT purchase order only - nothing is sent to the supplier automatically
 * (the owner shares the WhatsApp/email message from the reorder screen).
 */
export async function POST(request: Request): Promise<NextResponse> {
  const disabled = automationGate();
  if (disabled) return disabled;

  return withCounter(
    request,
    "counter:reorder_approve",
    // D-034: PO approval is owner-level — recent step-up required.
    { bucket: "owner-reorder-approve", limit: 30, requireSameOrigin: true, requireStepUp: true },
    async ({ actor, body }) => {
      const input = await body<ApproveBody>();
      const services = getCounterServices();

      const supplierId = typeof input.supplierId === "string" ? input.supplierId.trim() : "";
      if (!supplierId) {
        throw new InventoryError("VALIDATION_ERROR", 400, "supplierId is required.");
      }
      const suppliers = await services.repo.listSuppliers();
      const supplier = suppliers.find((s) => s.id === supplierId);
      if (!supplier) {
        throw new InventoryError("VALIDATION_ERROR", 404, "Supplier not found.");
      }
      if (!supplier.isActive) {
        throw new InventoryError("VALIDATION_ERROR", 400, "Supplier is inactive.");
      }

      if (!Array.isArray(input.rows) || input.rows.length === 0) {
        throw new InventoryError("VALIDATION_ERROR", 400, "Select at least one row to approve.");
      }
      if (input.rows.length > 100) {
        throw new InventoryError("VALIDATION_ERROR", 400, "Too many rows (max 100).");
      }

      const spendLimitPaise =
        input.spendLimitPaise === undefined || input.spendLimitPaise === null
          ? DEFAULT_REORDER_SETTINGS.spendLimitPaise
          : input.spendLimitPaise;
      if (
        typeof spendLimitPaise !== "number" ||
        !Number.isSafeInteger(spendLimitPaise) ||
        spendLimitPaise < 0
      ) {
        throw new InventoryError("VALIDATION_ERROR", 400, "spendLimitPaise must be a non-negative integer.");
      }

      const seen = new Set<string>();
      const lines: PurchaseOrderLine[] = [];
      for (const raw of input.rows as ApproveRow[]) {
        if (!raw || typeof raw !== "object") {
          throw new InventoryError("VALIDATION_ERROR", 400, "Each row needs an itemId and quantity.");
        }
        const itemId = typeof raw.itemId === "string" ? raw.itemId.trim() : "";
        if (!itemId) {
          throw new InventoryError("VALIDATION_ERROR", 400, "Each row needs an itemId.");
        }
        if (seen.has(itemId)) {
          throw new InventoryError("VALIDATION_ERROR", 400, "The same item appears twice.");
        }
        seen.add(itemId);
        if (
          typeof raw.quantity !== "number" ||
          !Number.isInteger(raw.quantity) ||
          raw.quantity <= 0 ||
          raw.quantity > 100_000
        ) {
          throw new InventoryError("INVALID_QUANTITY", 400, "Quantity must be a whole number between 1 and 100000.");
        }
        const item = await services.repo.getItem(itemId);
        if (!item || !item.isActive) {
          throw new InventoryError("ITEM_NOT_FOUND", 404, "Item not found or inactive.");
        }
        lines.push({
          itemId: item.id,
          nameSnapshot: item.name,
          quantity: raw.quantity,
          unitCostPaise: item.costPaise,
        });
      }

      const totalCostPaise = lines.reduce(
        (sum, line) => sum + line.quantity * line.unitCostPaise,
        0
      );
      if (!Number.isSafeInteger(totalCostPaise)) {
        throw new InventoryError("VALIDATION_ERROR", 400, "Order total is too large.");
      }
      if (totalCostPaise > spendLimitPaise) {
        throw new InventoryError(
          "VALIDATION_ERROR",
          400,
          `Order total ${totalCostPaise} paise exceeds the spend limit of ${spendLimitPaise} paise.`
        );
      }

      const purchaseOrder = await services.repo.savePurchaseOrder({
        supplierId: supplier.id,
        status: "draft",
        lines,
        totalCostPaise,
        createdBy: actor.actorId,
        approvedBy: actor.actorId,
        notes:
          typeof input.notes === "string" && input.notes.trim()
            ? input.notes.trim()
            : "Created from the reorder buy list.",
      });

      await services.repo.appendAudit({
        actorId: actor.actorId,
        actorRole: actor.actorRole,
        action: "PURCHASE_ORDER_DRAFTED",
        entityType: "purchase_order",
        entityId: purchaseOrder.id,
        summary: `Draft ${purchaseOrder.poNumber} for ${supplier.name} (${lines.length} lines)`,
        metadata: { totalCostPaise, supplierId: supplier.id },
        ipAddress: null,
      });

      return counterJson({ purchaseOrder, autoSent: false }, 201);
    }
  );
}
