/**
 * Supplier message builder: plain-text order message for a PurchaseOrder,
 * plus a WhatsApp share link and an email subject/body.
 *
 * WhatsApp links only carry digits and a URL-encoded message:
 *   https://wa.me/919876543210?text=<encoded message>
 * A supplier without a phone gets whatsappUrl = null (the UI hides/blocks the
 * "Send WhatsApp" action); the email text is still produced.
 */

import { formatPaise } from "@/lib/billing/money";
import type { PurchaseOrder, Supplier } from "@/lib/inventory/types";
import { toWhatsAppNumber } from "./validation";

export interface SupplierMessage {
  whatsappText: string;
  /** Null when the supplier has no valid Indian phone number. */
  whatsappUrl: string | null;
  emailSubject: string;
  emailBody: string;
}

export interface SupplierMessageOptions {
  storeName?: string;
  storePhone?: string | null;
}

export function buildSupplierMessage(
  purchaseOrder: PurchaseOrder,
  supplier: Supplier,
  options: SupplierMessageOptions = {}
): SupplierMessage {
  const storeName = options.storeName?.trim() || "Campus Drugs Mart";
  const lines = purchaseOrder.lines.map(
    (line) =>
      `- ${line.quantity} x ${line.nameSnapshot} @ ${formatPaise(line.unitCostPaise)} = ${formatPaise(
        line.quantity * line.unitCostPaise
      )}`
  );

  const body = [
    `Hello ${supplier.name},`,
    "",
    `Please supply the following items (${purchaseOrder.poNumber}):`,
    "",
    ...lines,
    "",
    `Total: ${formatPaise(purchaseOrder.totalCostPaise)}`,
    ...(purchaseOrder.notes ? ["", `Note: ${purchaseOrder.notes}`] : []),
    "",
    "Thank you,",
    storeName,
    ...(options.storePhone ? [options.storePhone] : []),
  ].join("\n");

  const whatsappNumber = toWhatsAppNumber(supplier.phone);

  return {
    whatsappText: body,
    whatsappUrl: whatsappNumber
      ? `https://wa.me/${whatsappNumber}?text=${encodeURIComponent(body)}`
      : null,
    emailSubject: `Purchase order ${purchaseOrder.poNumber} from ${storeName}`,
    emailBody: body,
  };
}
