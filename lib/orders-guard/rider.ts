/**
 * Rider-board payload shaping (A6): pure helpers that turn the EXISTING
 * staff dashboard payload (GET /api/staff/dashboard) into the simple card
 * model the /delivery rider screen renders.
 *
 * No new endpoints and no new actions: every card's next action is one of
 * the actions POST /api/staff/orders/:id/action already accepts
 * (claim / packing / out_for_delivery / arrived / verify_otp / delivered),
 * and the cash amount reuses deliveredActionBody from
 * lib/domain/staff-delivery, which mirrors the server rule in
 * lib/services/staff.ts markDelivered (exact total for COD, 0 when paid).
 *
 * Fields the staff APIs cannot support (setting ETA, starting a shift)
 * stay read-only/in the full /staff console; see BUILD/mailbox/ORCHESTRATOR.md.
 */

import { STATUS_LABELS } from "@/lib/domain/order-state";
import { cashToCollect, deliveredActionBody, type DeliveredActionBody } from "@/lib/domain/staff-delivery";
import { formatPaise } from "@/lib/money";
import type { OrderStatus, PaymentStatus } from "@/types";

/** Structural subset of the staff order view the rider screen needs. */
export interface RiderOrderLike {
  id: string;
  ref: string;
  status: OrderStatus;
  hostelId: string;
  handoff: "gate" | "room";
  floor?: number | null;
  room?: string | null;
  customerName: string;
  customerPhone: string;
  items: readonly { name: string; qty: number }[];
  /** order total in paise */
  total: number;
  paymentStatus: PaymentStatus;
  etaMinutes?: number | null;
  etaDueAt?: string | null;
  isLate?: boolean;
  otpRequired?: boolean;
  otpVerified?: boolean;
  otpOverrideBy?: string | null;
  otpOverrideReason?: string | null;
  employeeId?: string | null;
}

export type RiderNextAction =
  | "claim"
  | "packing"
  | "out_for_delivery"
  | "arrived"
  | "verify_otp"
  | "delivered";

export interface RiderCard {
  orderId: string;
  ref: string;
  hostelId: string;
  handoffLabel: string;
  customerName: string;
  customerPhone: string;
  itemsSummary: string;
  /** order total in paise */
  totalPaise: number;
  /** cash the rider must collect to complete this order (0 when prepaid) */
  cashToCollectPaise: number;
  status: OrderStatus;
  statusLabel: string;
  isLate: boolean;
  etaMinutes: number | null;
  etaDueAt: string | null;
  paymentStatus: PaymentStatus;
  needsOtp: boolean;
  /** true when the order cannot legally be handed over yet */
  paymentBlocked: boolean;
  nextAction: RiderNextAction | null;
  primaryActionLabel: string | null;
}

/** Subset of the staff dashboard payload. The real StaffDashboard fits. */
export interface RiderDashboardLike {
  unassigned: readonly RiderOrderLike[];
  mine: readonly RiderOrderLike[];
  recentDelivered?: readonly RiderOrderLike[];
  deliveredToday?: number;
  todayTotalPaise?: number;
}

export interface RiderBoard {
  available: RiderCard[];
  mine: RiderCard[];
  /** Sum of cash still to collect on my open orders, in paise. */
  cashToCollectPaise: number;
  deliveredToday: number;
  todayTotalPaise: number;
}

export function riderHandoffLabel(
  order: Pick<RiderOrderLike, "handoff" | "floor" | "room">,
): string {
  if (order.handoff !== "room") return "Hostel gate";
  if (order.room && order.floor !== null && order.floor !== undefined) {
    return `Room ${order.room} · Floor ${order.floor}`;
  }
  if (order.room) return `Room ${order.room}`;
  return "Room delivery";
}

export function riderItemsSummary(order: Pick<RiderOrderLike, "items">): string {
  if (order.items.length === 0) return "No items listed";
  return order.items.map((item) => `${item.qty}× ${item.name}`).join(", ");
}

/** Mirrors the staff console: only paid/COD orders may be handed over. */
export function isPaymentBlocked(order: Pick<RiderOrderLike, "paymentStatus">): boolean {
  return order.paymentStatus !== "paid" && order.paymentStatus !== "cod_due";
}

/** The handover code still gates this order (same rule as the staff console). */
export function riderNeedsOtp(order: RiderOrderLike): boolean {
  const hasOverride = Boolean(order.otpOverrideBy && order.otpOverrideReason);
  return Boolean(order.otpRequired && !order.otpVerified && !hasOverride);
}

/**
 * The single primary action for a card, following the real staff workflow
 * (lib/services/staff.ts advanceOrder: accepted -> packing -> out ->
 * arrived -> delivered; OTP verify only in `arrived`).
 */
export function riderNextAction(
  order: RiderOrderLike,
  bucket: "available" | "mine",
): RiderNextAction | null {
  if (bucket === "available") return "claim";
  switch (order.status) {
    case "accepted":
      return "packing";
    case "packing":
      return "out_for_delivery";
    case "out_for_delivery":
      return "arrived";
    case "arrived":
      return riderNeedsOtp(order) ? "verify_otp" : "delivered";
    default:
      return null;
  }
}

function primaryActionLabel(order: RiderOrderLike, action: RiderNextAction): string {
  switch (action) {
    case "claim":
      return "Accept order";
    case "packing":
      return "Start packing";
    case "out_for_delivery":
      return "Out for delivery";
    case "arrived":
      return "I've arrived";
    case "verify_otp":
      return "Enter handover code";
    case "delivered":
      if (isPaymentBlocked(order)) return "Payment pending";
      if (order.paymentStatus === "paid") return "Complete delivery";
      return `Collect ${formatPaise(order.total)} · Complete`;
  }
}

export function toRiderCard(order: RiderOrderLike, bucket: "available" | "mine"): RiderCard {
  const nextAction = riderNextAction(order, bucket);
  return {
    orderId: order.id,
    ref: order.ref,
    hostelId: order.hostelId,
    handoffLabel: riderHandoffLabel(order),
    customerName: order.customerName,
    customerPhone: order.customerPhone,
    itemsSummary: riderItemsSummary(order),
    totalPaise: order.total,
    cashToCollectPaise: cashToCollect(order),
    status: order.status,
    statusLabel: STATUS_LABELS[order.status],
    isLate: Boolean(order.isLate),
    etaMinutes: order.etaMinutes ?? null,
    etaDueAt: order.etaDueAt ?? null,
    paymentStatus: order.paymentStatus,
    needsOtp: riderNeedsOtp(order),
    paymentBlocked: isPaymentBlocked(order),
    nextAction,
    primaryActionLabel: nextAction ? primaryActionLabel(order, nextAction) : null,
  };
}

/**
 * Shape the staff dashboard payload into the rider board. `available`
 * re-applies the server's own unassigned rule (status placed, or accepted
 * with no employee assigned) defensively, so a stray assigned order can
 * never be offered as claimable.
 */
export function shapeRiderBoard(dashboard: RiderDashboardLike): RiderBoard {
  const available = dashboard.unassigned
    .filter(
      (order) =>
        (order.status === "placed" || order.status === "accepted") &&
        (order.status === "placed" || !order.employeeId),
    )
    .map((order) => toRiderCard(order, "available"));
  const mine = dashboard.mine.map((order) => toRiderCard(order, "mine"));
  const recentDelivered = dashboard.recentDelivered ?? [];
  return {
    available,
    mine,
    cashToCollectPaise: mine.reduce((sum, card) => sum + card.cashToCollectPaise, 0),
    deliveredToday: dashboard.deliveredToday ?? recentDelivered.length,
    todayTotalPaise:
      dashboard.todayTotalPaise ??
      recentDelivered.reduce((sum, order) => sum + order.total, 0),
  };
}

export type RiderActionBody =
  | { action: "claim" }
  | { action: "packing" }
  | { action: "out_for_delivery" }
  | { action: "arrived" }
  | { action: "verify_otp"; code: string }
  | DeliveredActionBody;

/**
 * Exact body for POST /api/staff/orders/:id/action. Returns null for a
 * verify_otp action without a well-formed 4-digit code, so the UI can
 * never send a malformed attempt (the server also validates and locks).
 */
export function riderActionBody(
  action: RiderNextAction,
  order: Pick<RiderOrderLike, "total" | "paymentStatus">,
  code?: string,
): RiderActionBody | null {
  switch (action) {
    case "claim":
      return { action: "claim" };
    case "packing":
      return { action: "packing" };
    case "out_for_delivery":
      return { action: "out_for_delivery" };
    case "arrived":
      return { action: "arrived" };
    case "verify_otp":
      if (!code || !/^\d{4}$/.test(code)) return null;
      return { action: "verify_otp", code };
    case "delivered":
      return deliveredActionBody(order);
  }
}
