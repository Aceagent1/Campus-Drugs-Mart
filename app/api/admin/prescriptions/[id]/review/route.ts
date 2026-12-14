import { NextResponse } from "next/server";
import { getRepositories } from "@/lib/adapters";
import { requireAuth } from "@/lib/auth/guard";
import { STATUS_LABELS } from "@/lib/domain/order-state";
import { notifyOrderStatus } from "@/lib/notifications/web-push";
import { clientIp } from "@/lib/security/rate-limit";
import { refundReferralCredit, reverseReferralOnCancel } from "@/lib/services/referrals";
import { confirmOrderIfNeeded } from "@/lib/services/order-confirmation";
import { reviewSchema } from "@/lib/validation/admin";
import type { Order } from "@/types";

export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireAuth("admin");
  if (guard.error) return guard.error;
  const { id } = await params;
  const parsed = reviewSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: { code: "invalid_input", message: "Choose approve or reject." } }, { status: 400 });
  }
  const notes = parsed.data.notes?.trim() ?? "";
  if (parsed.data.status === "rejected" && notes.length < 3) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: "invalid_reason",
          message: "Record a short reason so the customer can see why the prescription was rejected.",
        },
      },
      { status: 400 },
    );
  }

  const repos = getRepositories();
  const prescription = await repos.getPrescription(id);
  if (!prescription) {
    return NextResponse.json({ ok: false, error: { code: "not_found", message: "Prescription not found." } }, { status: 404 });
  }
  if (prescription.status !== "pending") {
    return NextResponse.json({ ok: false, error: { code: "conflict", message: "This prescription was already reviewed." } }, { status: 409 });
  }

  const order = prescription.orderId ? await repos.getOrderById(prescription.orderId) : null;
  if (order && order.status !== "prescription_review") {
    const message =
      order.status === "payment_pending"
        ? "This order is still awaiting online payment. Review the prescription after the payment is confirmed."
        : `This order is already "${STATUS_LABELS[order.status]}" and is no longer waiting for prescription review.`;
    return NextResponse.json(
      { ok: false, error: { code: "conflict", message } },
      { status: 409 },
    );
  }

  // Move the order first. The status guard is atomic, so two reviewers cannot
  // both approve/reject the same order. The prescription is only updated after
  // that succeeds; a failed transition must leave it pending so it can be
  // retried instead of becoming permanently stuck.
  let reviewedOrder: Order | null = order;
  if (order) {
    const outcome = await repos.transitionOrder({
      orderId: order.id,
      from: "prescription_review",
      to: parsed.data.status === "approved" ? "placed" : "rejected",
      actor: "admin",
      actorId: guard.session.sub,
      note: `${parsed.data.status === "approved" ? "Approved" : "Rejected"} prescription${notes ? `: ${notes}` : ""}`,
      patch:
        parsed.data.status === "rejected"
          ? { cancelReason: notes || "Prescription could not be verified." }
          : undefined,
    });
    if (!outcome.ok) {
      return NextResponse.json(
        { ok: false, error: { code: "conflict", message: "The order changed while reviewing. Refresh and retry." } },
        { status: 409 },
      );
    }
    reviewedOrder = outcome.order;
  }

  const reviewed = await repos.reviewPrescription(
    id,
    parsed.data.status,
    guard.session.sub,
    notes || null,
  );
  if (!reviewed) {
    return NextResponse.json(
      { ok: false, error: { code: "not_found", message: "Prescription not found. Refresh and retry." } },
      { status: 404 },
    );
  }

  await repos.appendAudit({
    actorId: guard.session.sub,
    actorRole: "admin",
    action: `prescription_${parsed.data.status}`,
    targetType: "prescription",
    targetId: id,
    detail: notes,
    ip: clientIp(request),
  });

  if (parsed.data.status === "approved") {
    if (reviewedOrder) {
      // Approval puts the order back in the queue. In the default flow it is
      // confirmed immediately instead of waiting for a delivery partner.
      reviewedOrder = (await confirmOrderIfNeeded(reviewedOrder.id)) ?? reviewedOrder;
      void notifyOrderStatus(reviewedOrder).catch((error) =>
        console.error("[push] prescription approval alert failed", error),
      );
    }
    return NextResponse.json({ ok: true, data: { prescription: reviewed } });
  }

  if (!reviewedOrder) {
    return NextResponse.json({ ok: true, data: { prescription: reviewed } });
  }

  // Rejection ends the order. Reverse referral rewards exactly like a
  // cancellation would. The shop is cash on delivery, so there is nothing to
  // refund through the app.
  await refundReferralCredit(reviewedOrder);
  await reverseReferralOnCancel(reviewedOrder);

  void notifyOrderStatus(reviewedOrder).catch((error) =>
    console.error("[push] prescription rejection alert failed", error),
  );
  return NextResponse.json({ ok: true, data: { prescription: reviewed, order: reviewedOrder } });
}
