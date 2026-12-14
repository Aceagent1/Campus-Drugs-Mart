import { getRepositories } from "@/lib/adapters";
import { notifyOrderStatus } from "@/lib/notifications/web-push";
import { awardStreakForDelivery } from "@/lib/services/referrals";
import { isLate, mayMarkDelivered } from "@/lib/domain/order-state";
import { omit } from "@/lib/omit";
import { verifyOtp } from "@/lib/security/crypto";
import type { ApiErr, ApiResult, Order, OrderStatus, Settings, StaffOrder } from "@/types";

const MAX_OTP_ATTEMPTS = 5;
const OTP_LOCK_MS = 15 * 60 * 1000;

function fail(code: string, message: string): ApiErr {
  return { ok: false, error: { code, message } };
}

/** Staff projection plus whether this particular order actually has a code. */
export type StaffOrderView = StaffOrder & { otpRequired: boolean };

export function toStaffOrder(order: Order, requireDeliveryOtp = false): StaffOrderView {
  const safe = omit(order, ["otpHash", "otpSealed", "trackingTokenHash"]);
  return {
    ...safe,
    otpVerified: Boolean(order.otpVerifiedAt),
    isLate: isLate(order),
    otpRequired: requireDeliveryOtp && Boolean(order.otpHash),
  };
}

export interface StaffDashboard {
  unassigned: StaffOrderView[];
  mine: StaffOrderView[];
  recentDelivered: StaffOrderView[];
  activeCount: number;
  acceptedCount: number;
  deliveredToday: number;
  todayTotalPaise: number;
  shiftActive: boolean;
  settings: Pick<
    Settings,
    "requireDeliveryOtp" | "requireDeliveryAcceptance" | "minEtaMinutes" | "etaOptions" | "phone"
  >;
}

export async function staffDashboard(employeeId: string): Promise<StaffDashboard> {
  const repos = getRepositories();
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  // Query by status instead of taking the newest 100 assignments. A limit
  // silently hides an older open order (and under-counts today's deliveries)
  // once an employee has handled more than 100 orders.
  const [waiting, open, deliveredToday, shift, settings] = await Promise.all([
    // Auto-confirmed orders are already "accepted" but still need a delivery
    // partner, so they belong in the same unassigned queue as new orders.
    repos.listOrders({ status: ["placed", "accepted"] }),
    repos.listOrders({
      employeeId,
      status: ["accepted", "packing", "out_for_delivery", "arrived"],
    }),
    repos.listOrders({
      employeeId,
      status: "delivered",
      from: startOfToday.toISOString(),
    }),
    repos.activeShift(employeeId),
    repos.getSettings(),
  ]);
  const view = (order: Order) => toStaffOrder(order, settings.requireDeliveryOtp);
  const unassigned = waiting.filter(
    (order) => order.status === "placed" || !order.employeeId,
  );

  return {
    unassigned: unassigned.map(view),
    mine: open.map(view),
    recentDelivered: deliveredToday.slice(0, 8).map(view),
    activeCount: open.length,
    acceptedCount: open.filter((order) => order.status === "accepted").length,
    deliveredToday: deliveredToday.length,
    todayTotalPaise: deliveredToday.reduce((sum, order) => sum + order.total, 0),
    shiftActive: Boolean(shift),
    settings: {
      requireDeliveryOtp: settings.requireDeliveryOtp,
      requireDeliveryAcceptance: settings.requireDeliveryAcceptance,
      minEtaMinutes: settings.minEtaMinutes,
      etaOptions: settings.etaOptions,
      phone: settings.phone,
    },
  };
}

/** Atomic claim: two employees racing for the same order cannot both win. */
export async function claimOrder(
  orderId: string,
  employeeId: string,
  ip: string | null,
): Promise<ApiResult<StaffOrder>> {
  const repos = getRepositories();
  const current = await repos.getOrderById(orderId);
  if (!current) return fail("not_found", "Order not found.");
  if (current.employeeId) {
    return fail("conflict", "That order has already been taken by another employee.");
  }

  let claimed: Order | null = null;
  if (current.status === "placed") {
    const outcome = await repos.transitionOrder({
      orderId,
      from: "placed",
      to: "accepted",
      actor: "staff",
      actorId: employeeId,
      note: "Accepted by delivery employee",
      patch: { employeeId },
    });
    if (outcome.ok) claimed = outcome.order;
  } else if (current.status === "accepted") {
    // The order was already confirmed automatically; this is just an
    // assignment. The repository check is atomic.
    claimed = await repos.assignOrder(orderId, employeeId);
  }
  if (!claimed) {
    return fail("conflict", "That order has already been taken by another employee.");
  }

  await repos.appendAudit({
    actorId: employeeId,
    actorRole: "staff",
    action: "order_accepted",
    targetType: "order",
    targetId: orderId,
    ip,
  });
  void notifyOrderStatus(claimed).catch((error) => console.error("[push] order alert failed", error));
  return { ok: true, data: toStaffOrder(claimed) };
}

const ADVANCES: Record<string, { from: OrderStatus; to: OrderStatus; note: string }> = {
  packing: { from: "accepted", to: "packing", note: "Packing the order" },
  out_for_delivery: { from: "packing", to: "out_for_delivery", note: "Left the shop" },
  arrived: { from: "out_for_delivery", to: "arrived", note: "Arrived at the hostel" },
};

export async function advanceOrder(
  orderId: string,
  action: keyof typeof ADVANCES,
  employeeId: string,
  ip: string | null,
): Promise<ApiResult<StaffOrder>> {
  const rule = ADVANCES[action];
  if (!rule) return fail("invalid_action", "Unknown action.");
  const repos = getRepositories();
  const order = await repos.getOrderById(orderId);
  if (!order) return fail("not_found", "Order not found.");
  if (order.employeeId !== employeeId) {
    return fail("forbidden", "This order belongs to a different employee.");
  }

  const outcome = await repos.transitionOrder({
    orderId,
    from: rule.from,
    to: rule.to,
    actor: "staff",
    actorId: employeeId,
    note: rule.note,
  });
  if (!outcome.ok) return fail("conflict", "The order changed while you were working. Refresh and retry.");
  await repos.appendAudit({
    actorId: employeeId,
    actorRole: "staff",
    action: `order_${action}`,
    targetType: "order",
    targetId: orderId,
    ip,
  });
  void notifyOrderStatus(outcome.order).catch((error) => console.error("[push] order alert failed", error));
  return { ok: true, data: toStaffOrder(outcome.order) };
}

export async function setEta(
  orderId: string,
  minutes: number,
  employeeId: string,
  ip: string | null,
): Promise<ApiResult<StaffOrder>> {
  const repos = getRepositories();
  const settings = await repos.getSettings();
  const minEta = Math.max(1, Math.round(Number(settings.minEtaMinutes) || 30));
  // Presets are only suggestions: any whole minute value at or above the
  // configured minimum is valid, including custom durations.
  if (!Number.isInteger(minutes) || minutes < minEta || minutes > 24 * 60) {
    return fail(
      "invalid_eta",
      `Enter a whole number of minutes, at least ${minEta}.`,
    );
  }
  const order = await repos.getOrderById(orderId);
  if (!order || order.employeeId !== employeeId) return fail("forbidden", "Order not available.");
  if (order.status !== "accepted") return fail("conflict", "ETA can only be set right after acceptance.");

  const now = new Date();
  const updated = await repos.updateOrder(orderId, {
    etaMinutes: minutes,
    etaSetAt: now.toISOString(),
    etaDueAt: new Date(now.getTime() + minutes * 60_000).toISOString(),
  });
  if (!updated) return fail("not_found", "Order not found.");
  await repos.appendAudit({
    actorId: employeeId,
    actorRole: "staff",
    action: "order_eta_set",
    targetType: "order",
    targetId: orderId,
    detail: `${minutes} minutes`,
    ip,
  });
  return { ok: true, data: toStaffOrder(updated) };
}

/**
 * Verifies the customer's code without ever returning it. Staff get a boolean.
 * After five wrong attempts the code entry is locked for 15 minutes; an admin
 * can then record a verified override with a reason.
 */
export async function verifyDeliveryOtp(
  orderId: string,
  code: string,
  employeeId: string,
  ip: string | null,
): Promise<ApiResult<{ verified: boolean; attemptsLeft: number }>> {
  const repos = getRepositories();
  const [order, settings] = await Promise.all([repos.getOrderById(orderId), repos.getSettings()]);
  if (!order || order.employeeId !== employeeId) return fail("forbidden", "Order not available.");
  if (order.status !== "arrived") return fail("conflict", "The order is not at the hostel yet.");
  if (!settings.requireDeliveryOtp || !order.otpHash) {
    return fail("otp_not_required", "A delivery code is not required for this order.");
  }
  if (order.otpVerifiedAt) return { ok: true, data: { verified: true, attemptsLeft: 0 } };
  if (order.otpLockedAt && Date.parse(order.otpLockedAt) > Date.now()) {
    return fail("otp_locked", "Code entry is locked. Ask the admin for an override.");
  }
  if (!/^\d{4}$/.test(code)) return fail("invalid_code", "Enter the 4-digit code.");

  const fresh = await repos.getOrderById(orderId);
  if (!fresh) return fail("not_found", "Order not found.");
  if (fresh.otpLockedAt && Date.parse(fresh.otpLockedAt) > Date.now()) {
    return fail("otp_locked", "Code entry is locked. Ask the admin for an override.");
  }
  if (verifyOtp(code, fresh.otpHash)) {
    await repos.updateOrder(orderId, {
      otpVerifiedAt: new Date().toISOString(),
      otpAttempts: fresh.otpAttempts,
      otpLockedAt: null,
    });
    await repos.appendAudit({
      actorId: employeeId,
      actorRole: "staff",
      action: "otp_verified",
      targetType: "order",
      targetId: orderId,
      ip,
    });
    return { ok: true, data: { verified: true, attemptsLeft: 0 } };
  }

  // Atomic check + increment, so concurrent wrong guesses cannot lose an
  // increment or push the stored count beyond the five-attempt cap.
  const outcome = await repos.recordDeliveryOtpFailure(orderId, MAX_OTP_ATTEMPTS, OTP_LOCK_MS);
  await repos.appendAudit({
    actorId: employeeId,
    actorRole: "staff",
    action: "otp_failed",
    targetType: "order",
    targetId: orderId,
    ip,
  });
  if (!outcome) return fail("not_found", "Order not found.");
  if (outcome.locked) {
    return fail("otp_locked", "Code entry is locked. Ask the admin for an override.");
  }
  return {
    ok: true,
    data: { verified: false, attemptsLeft: Math.max(0, MAX_OTP_ATTEMPTS - outcome.attempts) },
  };
}

export async function overrideOtp(
  orderId: string,
  reason: string,
  adminId: string,
  ip: string | null,
): Promise<ApiResult<StaffOrder>> {
  const repos = getRepositories();
  const order = await repos.getOrderById(orderId);
  if (!order) return fail("not_found", "Order not found.");
  if (reason.trim().length < 3) return fail("invalid_reason", "Record a short reason for the override.");
  if (["delivered", "cancelled", "rejected"].includes(order.status)) {
    return fail("conflict", "This order is already finished.");
  }
  const updated = await repos.updateOrder(orderId, {
    otpOverrideBy: adminId,
    otpOverrideReason: reason.trim(),
  });
  if (!updated) return fail("not_found", "Order not found.");
  await repos.appendAudit({
    actorId: adminId,
    actorRole: "admin",
    action: "otp_override",
    targetType: "order",
    targetId: orderId,
    detail: reason.trim(),
    ip,
  });
  return { ok: true, data: toStaffOrder(updated) };
}

export async function markDelivered(
  orderId: string,
  cashPaise: number,
  employeeId: string,
  ip: string | null,
): Promise<ApiResult<StaffOrder>> {
  const repos = getRepositories();
  const [order, settings] = await Promise.all([repos.getOrderById(orderId), repos.getSettings()]);
  if (!order || order.employeeId !== employeeId) return fail("forbidden", "Order not available.");
  if (order.status !== "arrived") return fail("conflict", "Mark the order as arrived first.");
  // Codes only gate completion when the owner has switched them on and this
  // order was placed with one. Older orders without a code still complete.
  const otpRequired = settings.requireDeliveryOtp && Boolean(order.otpHash);
  if (otpRequired && !mayMarkDelivered(order)) {
    return fail("otp_required", "Verify the customer's code (or get an admin override) first.");
  }
  if (!Number.isInteger(cashPaise) || cashPaise < 0) {
    return fail("invalid_amount", "Enter the cash collected in paise.");
  }
  const paidOnline = order.paymentStatus === "paid";
  if (paidOnline) {
    if (cashPaise !== 0) {
      return fail("amount_mismatch", "This order is already paid online. Do not collect cash.");
    }
  } else {
    if (order.paymentStatus !== "cod_due") {
      return fail("payment_pending", "Payment is not confirmed yet. Do not hand over the order.");
    }
    if (cashPaise !== order.total) {
      return fail("amount_mismatch", `Collect exactly ₹${(order.total / 100).toFixed(2)} before completing.`);
    }
  }

  const outcome = await repos.transitionOrder({
    orderId,
    from: "arrived",
    to: "delivered",
    actor: "staff",
    actorId: employeeId,
    note: paidOnline ? "Delivered - paid online" : "Cash collected on delivery",
    patch: {
      cashCollected: paidOnline ? 0 : cashPaise,
      cashCollectedAt: new Date().toISOString(),
    },
  });
  if (!outcome.ok) return fail("conflict", "The order changed. Refresh and retry.");
  await repos.appendAudit({
    actorId: employeeId,
    actorRole: "staff",
    action: "order_delivered",
    targetType: "order",
    targetId: orderId,
    detail: paidOnline ? "Delivered - paid online" : `${cashPaise} paise collected`,
    ip,
  });
  await awardStreakForDelivery(outcome.order);
  void notifyOrderStatus(outcome.order).catch((error) => console.error("[push] order alert failed", error));
  return { ok: true, data: toStaffOrder(outcome.order) };
}
