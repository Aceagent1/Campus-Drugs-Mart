import { NextResponse } from "next/server";
import { getRepositories } from "@/lib/adapters";
import { requireAuth } from "@/lib/auth/guard";
import { clientIp, rateLimit } from "@/lib/security/rate-limit";
import { toStaffOrder } from "@/lib/services/staff";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const limit = await rateLimit(`staff-order:${clientIp(request)}`, 60, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { ok: false, error: { code: "rate_limited", message: "Too many requests. Please wait a minute." } },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } },
    );
  }

  const guard = await requireAuth("staff");
  if (guard.error) return guard.error;
  const { id } = await params;
  const repos = getRepositories();
  const [order, settings] = await Promise.all([repos.getOrderById(id), repos.getSettings()]);
  if (!order) {
    return NextResponse.json({ ok: false, error: { code: "not_found", message: "Order not found." } }, { status: 404 });
  }
  // Staff may read the shared unassigned queue and their own assignments, but
  // not another employee's customer details or delivery state.
  if (order.employeeId !== guard.session.sub && order.status !== "placed") {
    return NextResponse.json(
      { ok: false, error: { code: "forbidden", message: "This order belongs to another employee." } },
      { status: 403 },
    );
  }
  return NextResponse.json({
    ok: true,
    data: { order: toStaffOrder(order, settings.requireDeliveryOtp) },
  });
}
