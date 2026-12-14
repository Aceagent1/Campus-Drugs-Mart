import { NextResponse } from "next/server";
import { getRepositories } from "@/lib/adapters";
import { requireAuth } from "@/lib/auth/guard";
import { clientIp } from "@/lib/security/rate-limit";
import { isTerminal } from "@/lib/domain/order-state";
import { notifyOrderStatus } from "@/lib/notifications/web-push";
import { refundReferralCredit, reverseReferralOnCancel } from "@/lib/services/referrals";

export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireAuth("admin");
  if (guard.error) return guard.error;
  const { id } = await params;
  const body = (await request.json().catch(() => ({}))) as { reason?: string };
  const reason = (body.reason ?? "").trim();
  if (reason.length < 3) {
    return NextResponse.json({ ok: false, error: { code: "invalid_reason", message: "Record a cancellation reason." } }, { status: 400 });
  }
  const repos = getRepositories();
  const order = await repos.getOrderById(id);
  if (!order) {
    return NextResponse.json({ ok: false, error: { code: "not_found", message: "Order not found." } }, { status: 404 });
  }
  if (isTerminal(order.status)) {
    return NextResponse.json({ ok: false, error: { code: "conflict", message: "This order is already finished." } }, { status: 409 });
  }

  const outcome = await repos.transitionOrder({
    orderId: id,
    from: order.status,
    to: "cancelled",
    actor: "admin",
    actorId: guard.session.sub,
    note: reason,
    patch: {
      cancelReason: reason,
      ...(order.paymentStatus === "pending" ? { paymentStatus: "failed" as const } : {}),
    },
  });
  if (!outcome.ok) {
    return NextResponse.json({ ok: false, error: { code: "conflict", message: "The order changed. Refresh and retry." } }, { status: 409 });
  }
  await repos.appendAudit({
    actorId: guard.session.sub,
    actorRole: "admin",
    action: "order_cancelled",
    targetType: "order",
    targetId: id,
    detail: reason,
    ip: clientIp(request),
  });
  await refundReferralCredit(outcome.order);
  await reverseReferralOnCancel(outcome.order);

  // Cash-on-delivery only: there is no online payment to refund. If a
  // historical order was paid online, the refund is handled outside the app
  // and recorded in the order notes/audit log.
  void notifyOrderStatus(outcome.order).catch((error) => console.error("[push] order alert failed", error));
  return NextResponse.json({ ok: true, data: { order: outcome.order } });
}
