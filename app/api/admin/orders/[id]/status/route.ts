import { NextResponse } from "next/server";
import { getRepositories } from "@/lib/adapters";
import { requireAuth } from "@/lib/auth/guard";
import { mayMarkDelivered, STATUS_LABELS } from "@/lib/domain/order-state";
import { notifyOrderStatus } from "@/lib/notifications/web-push";
import { omit } from "@/lib/omit";
import { clientIp } from "@/lib/security/rate-limit";
import { awardStreakForDelivery } from "@/lib/services/referrals";
import type { OrderPatch } from "@/lib/adapters/types";
import type { OrderStatus } from "@/types";

export const dynamic = "force-dynamic";

type AdminOrderAction = "accept" | "packing" | "out_for_delivery" | "arrived" | "delivered";

/**
 * The owner can drive the same delivery pipeline as the staff app when an
 * employee is unavailable. The step graph matches the staff workflow: only the
 * next status is reachable, so an admin cannot skip packing or delivery steps.
 * Cancellation stays on /cancel because it also has to reverse payments and
 * referral credit.
 */
const STEPS: Record<
  AdminOrderAction,
  { from: OrderStatus; to: OrderStatus; note: string; label: string }
> = {
  accept: { from: "placed", to: "accepted", note: "Accepted by the shop owner", label: "Accepted" },
  packing: { from: "accepted", to: "packing", note: "Packing the order (admin)", label: "Packing" },
  out_for_delivery: {
    from: "packing",
    to: "out_for_delivery",
    note: "Left the shop (admin)",
    label: "Out for delivery",
  },
  arrived: {
    from: "out_for_delivery",
    to: "arrived",
    note: "Arrived at the hostel (admin)",
    label: "Arrived",
  },
  delivered: {
    from: "arrived",
    to: "delivered",
    note: "Delivered by the shop owner",
    label: "Delivered",
  },
};

function fail(code: string, message: string) {
  return NextResponse.json({ ok: false, error: { code, message } }, { status: 409 });
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireAuth("admin");
  if (guard.error) return guard.error;

  const { id } = await params;
  const body = (await request.json().catch(() => ({}))) as {
    action?: string;
    /** Optional counted cash (paise) for a COD delivery; defaults to the order total for older clients. */
    cashCollectedPaise?: unknown;
  };
  const action = body.action as AdminOrderAction | undefined;
  const countedCash =
    typeof body.cashCollectedPaise === "number" &&
    Number.isInteger(body.cashCollectedPaise) &&
    body.cashCollectedPaise >= 0
      ? body.cashCollectedPaise
      : body.cashCollectedPaise === undefined
        ? undefined
        : null;
  if (countedCash === null) {
    return NextResponse.json(
      {
        ok: false,
        error: { code: "invalid_input", message: "Counted cash must be an amount of 0 or more." },
      },
      { status: 400 },
    );
  }
  if (!action || !(action in STEPS)) {
    return NextResponse.json(
      { ok: false, error: { code: "invalid_action", message: "Unknown order action." } },
      { status: 400 },
    );
  }

  const repos = getRepositories();
  const [order, settings] = await Promise.all([repos.getOrderById(id), repos.getSettings()]);
  if (!order) {
    return NextResponse.json(
      { ok: false, error: { code: "not_found", message: "Order not found." } },
      { status: 404 },
    );
  }

  const step = STEPS[action];
  if (order.status !== step.from) {
    return fail(
      "conflict",
      `This order is "${STATUS_LABELS[order.status]}". It can only be marked "${STATUS_LABELS[step.from]}" before this step.`,
    );
  }

  const patch: OrderPatch = {};
  const now = new Date().toISOString();
  if (action === "delivered") {
    // Same rule as the staff app: the delivery code is required when the owner
    // has switched it on and this order was created with a code.
    if (settings.requireDeliveryOtp && order.otpHash && !mayMarkDelivered(order)) {
      return fail(
        "otp_required",
        "Verify the customer's delivery code (or record an admin override) before completing this order.",
      );
    }
    if (order.paymentStatus === "paid") {
      patch.cashCollected = 0;
      patch.cashCollectedAt = now;
    } else if (order.paymentStatus === "cod_due") {
      // The admin is handing the order over and collecting the cash. The
      // admin UI sends the counted amount; older clients omit it and keep
      // the previous default of the full order total.
      patch.cashCollected = countedCash ?? order.total;
      patch.cashCollectedAt = now;
      patch.paymentStatus = "paid";
      patch.paidAt = now;
    } else {
      return fail(
        "payment_pending",
        "Payment is not confirmed yet. Confirm the online payment before delivering this order.",
      );
    }
  }

  const outcome = await repos.transitionOrder({
    orderId: id,
    from: step.from,
    to: step.to,
    actor: "admin",
    actorId: guard.session.sub,
    note: step.note,
    patch: Object.keys(patch).length > 0 ? patch : undefined,
  });
  if (!outcome.ok) {
    return fail("conflict", "The order changed while you were working. Refresh and retry.");
  }

  await repos.appendAudit({
    actorId: guard.session.sub,
    actorRole: "admin",
    action: `order_admin_${action}`,
    targetType: "order",
    targetId: id,
    detail: action === "delivered" ? `Cash collected: ${patch.cashCollected ?? 0} paise` : step.note,
    ip: clientIp(request),
  });

  if (action === "delivered") {
    await awardStreakForDelivery(outcome.order);
  }
  void notifyOrderStatus(outcome.order).catch((error) =>
    console.error("[push] order alert failed", error),
  );

  return NextResponse.json({
    ok: true,
    data: {
      order: omit(outcome.order, ["otpHash", "otpSealed", "trackingTokenHash", "idempotencyKey"]),
    },
  });
}
