import { NextResponse } from "next/server";
import { getRepositories } from "@/lib/adapters";
import { requireAuth } from "@/lib/auth/guard";
import { clientIp } from "@/lib/security/rate-limit";

export const dynamic = "force-dynamic";

/**
 * Cash reconciliation for a delivered COD order. Online payments and gateway
 * refunds no longer exist; the shop is cash on delivery only.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireAuth("admin");
  if (guard.error) return guard.error;

  const { id } = await params;
  const body = (await request.json().catch(() => ({}))) as {
    action?: string;
    /** Optional counted cash (paise); defaults to the order total for older clients. */
    cashCollectedPaise?: unknown;
  };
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
      { ok: false, error: { code: "invalid_input", message: "Counted cash must be an amount of 0 or more." } },
      { status: 400 },
    );
  }
  if (body.action !== "mark_cod_collected") {
    return NextResponse.json(
      { ok: false, error: { code: "invalid_input", message: "Unknown payment action." } },
      { status: 400 },
    );
  }

  const repos = getRepositories();
  const order = await repos.getOrderById(id);
  if (!order) {
    return NextResponse.json(
      { ok: false, error: { code: "not_found", message: "Order not found." } },
      { status: 404 },
    );
  }
  if (order.paymentMode !== "cod") {
    return NextResponse.json(
      { ok: false, error: { code: "conflict", message: "Only a cash-on-delivery order can be reconciled here." } },
      { status: 409 },
    );
  }
  if (order.paymentStatus !== "cod_due") {
    return NextResponse.json(
      { ok: false, error: { code: "conflict", message: "Cash for this order is already marked as collected." } },
      { status: 409 },
    );
  }
  if (order.status !== "delivered") {
    return NextResponse.json(
      { ok: false, error: { code: "conflict", message: "Complete the delivery before recording the cash." } },
      { status: 409 },
    );
  }

  const now = new Date().toISOString();
  const collectedPaise = countedCash ?? order.total;
  const updated = await repos.updateOrder(order.id, {
    paymentStatus: "paid",
    cashCollected: collectedPaise,
    cashCollectedAt: order.cashCollectedAt ?? now,
    paidAt: now,
  });
  if (!updated) {
    return NextResponse.json(
      { ok: false, error: { code: "not_found", message: "Order not found." } },
      { status: 404 },
    );
  }
  await repos.appendAudit({
    actorId: guard.session.sub,
    actorRole: "admin",
    action: "payment.cod_collected",
    targetType: "order",
    targetId: order.id,
    detail: `Recorded ${collectedPaise} paise cash for ${order.ref}.`,
    ip: clientIp(request),
  });
  return NextResponse.json({ ok: true, data: { order: updated } });
}
