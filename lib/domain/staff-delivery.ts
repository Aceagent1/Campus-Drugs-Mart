import type { PaymentStatus } from "@/types";

/** The order fields the delivery-completion body depends on. */
export type DeliveryCashOrder = {
  total: number;
  paymentStatus: PaymentStatus;
};

export type DeliveredActionBody = {
  action: "delivered";
  cashPaise: number;
};

/**
 * Cash the delivery person must hand over when completing an order.
 * Mirrors the server rule: the exact order total for COD, nothing when the
 * order was already paid online. Any other payment state is not collectable;
 * the API rejects it, so send zero rather than inventing an amount.
 */
export function cashToCollect(order: DeliveryCashOrder): number {
  if (order.paymentStatus === "paid") return 0;
  if (order.paymentStatus === "cod_due") return order.total;
  return 0;
}

/** Exact request body for POST /api/staff/orders/:id/action when delivering. */
export function deliveredActionBody(order: DeliveryCashOrder): DeliveredActionBody {
  return { action: "delivered", cashPaise: cashToCollect(order) };
}
