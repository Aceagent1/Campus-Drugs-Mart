import { NextResponse } from "next/server";
import { withCounter, counterJson } from "../../../_shared";
import { automationGate } from "../_shared";
import { getCounterServices } from "@/lib/inventory/services";
import { buildSupplierMessage, type SupplierMessage } from "@/lib/suppliers/messages";
import type { PurchaseOrder, Supplier } from "@/lib/inventory/types";

export const dynamic = "force-dynamic";

interface PurchaseOrderWithMessage {
  purchaseOrder: PurchaseOrder;
  supplier: Supplier | null;
  message: SupplierMessage | null;
}

/** Owner/manager: purchase orders with ready-to-share supplier messages. */
export async function GET(request: Request): Promise<NextResponse> {
  const disabled = automationGate();
  if (disabled) return disabled;

  return withCounter(
    request,
    "counter:stock_adjust",
    { bucket: "owner-reorder-purchase-orders", limit: 120 },
    async () => {
      const services = getCounterServices();
      const [purchaseOrders, suppliers] = await Promise.all([
        services.repo.listPurchaseOrders(),
        services.repo.listSuppliers(),
      ]);
      const supplierById = new Map(suppliers.map((supplier) => [supplier.id, supplier]));
      const orders: PurchaseOrderWithMessage[] = purchaseOrders
        .map((purchaseOrder) => {
          const supplier = supplierById.get(purchaseOrder.supplierId) ?? null;
          return {
            purchaseOrder,
            supplier,
            message: supplier ? buildSupplierMessage(purchaseOrder, supplier) : null,
          };
        })
        .sort(
          (a, b) =>
            Date.parse(b.purchaseOrder.createdAt) - Date.parse(a.purchaseOrder.createdAt)
        );
      return counterJson({ purchaseOrders: orders });
    }
  );
}
