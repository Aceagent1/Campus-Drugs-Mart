import type { ActorKind, Order, OrderStatus } from "@/types";

export const STATUS_LABELS: Record<OrderStatus, string> = {
  payment_pending: "Payment pending",
  prescription_review: "Prescription review",
  placed: "Placed",
  accepted: "Accepted",
  packing: "Packing",
  out_for_delivery: "Out for delivery",
  arrived: "Arrived",
  delivered: "Delivered",
  cancelled: "Cancelled",
  rejected: "Rejected",
};

/** The six steps shown on the customer stepper. */
export const STEPPER_STATUSES: OrderStatus[] = [
  "placed",
  "accepted",
  "packing",
  "out_for_delivery",
  "arrived",
  "delivered",
];

export const TERMINAL_STATUSES: OrderStatus[] = ["delivered", "cancelled", "rejected"];

const RULES: Partial<Record<OrderStatus, Partial<Record<OrderStatus, ActorKind[]>>>> = {
  payment_pending: {
    placed: ["system", "admin"],
    prescription_review: ["system", "admin"],
    cancelled: ["customer", "admin", "system"],
  },
  prescription_review: {
    placed: ["admin"],
    rejected: ["admin"],
    cancelled: ["customer", "admin"],
  },
  placed: {
    accepted: ["staff", "system"],
    cancelled: ["customer", "admin"],
    rejected: ["admin"],
  },
  accepted: {
    packing: ["staff"],
    cancelled: ["admin"],
  },
  packing: {
    out_for_delivery: ["staff"],
    cancelled: ["admin"],
  },
  out_for_delivery: {
    arrived: ["staff"],
    cancelled: ["admin"],
  },
  arrived: {
    delivered: ["staff"],
    cancelled: ["admin"],
  },
};

export function canTransition(from: OrderStatus, to: OrderStatus, actor: ActorKind): boolean {
  const allowed = RULES[from]?.[to];
  if (!allowed) return false;
  return allowed.includes(actor);
}

export function isTerminal(status: OrderStatus): boolean {
  return TERMINAL_STATUSES.includes(status);
}

/** Column that records when the order entered `status`. */
export function timestampFieldFor(status: OrderStatus): keyof Order | null {
  switch (status) {
    case "payment_pending":
      return "paymentPendingAt";
    case "placed":
      return "placedAt";
    case "accepted":
      return "acceptedAt";
    case "packing":
      return "packingAt";
    case "out_for_delivery":
      return "outForDeliveryAt";
    case "arrived":
      return "arrivedAt";
    case "delivered":
      return "deliveredAt";
    case "cancelled":
    case "rejected":
      return "cancelledAt";
    default:
      return null;
  }
}

export function isLate(order: Order, now: Date = new Date()): boolean {
  if (!order.etaDueAt) return false;
  if (order.status === "delivered" || order.status === "cancelled" || order.status === "rejected") {
    return false;
  }
  return new Date(order.etaDueAt).getTime() < now.getTime();
}

/**
 * Delivery is only allowed when the customer OTP was verified, or an admin
 * override was recorded with a reason.
 */
export function mayMarkDelivered(order: Order): boolean {
  if (order.otpVerifiedAt) return true;
  return Boolean(order.otpOverrideBy && order.otpOverrideReason);
}
