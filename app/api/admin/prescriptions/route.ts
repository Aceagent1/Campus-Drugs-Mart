import { NextResponse } from "next/server";
import { getRepositories } from "@/lib/adapters";
import { requireAuth } from "@/lib/auth/guard";

export const dynamic = "force-dynamic";

export async function GET() {
  const guard = await requireAuth("admin");
  if (guard.error) return guard.error;
  const repos = getRepositories();
  const [prescriptions, orders, settings] = await Promise.all([
    repos.listPrescriptions(),
    // No limit: prescriptions for older orders must still resolve their ref
    // and customer details instead of silently turning into "No order".
    repos.listOrders(),
    repos.getSettings(),
  ]);
  const orderById = new Map(orders.map((order) => [order.id, order]));
  const now = Date.now();
  const slaMinutes = Math.max(1, Number(settings.prescriptionSlaMinutes) || 15);

  const data = prescriptions.map((prescription) => {
    const order = prescription.orderId ? orderById.get(prescription.orderId) : null;
    const createdAtMs = Date.parse(prescription.createdAt);
    const ageMs = Number.isFinite(createdAtMs) ? Math.max(0, now - createdAtMs) : 0;
    const minutesWaiting = Math.floor(ageMs / 60_000);
    const dueAtMs = Number.isFinite(createdAtMs) ? createdAtMs + slaMinutes * 60_000 : null;
    const overdue = prescription.status === "pending" && dueAtMs !== null && now > dueAtMs;
    return {
      ...prescription,
      storagePath: undefined, // private: never expose the raw path to the browser
      ref: order?.ref ?? null,
      customerName: order?.customerName ?? null,
      hostelId: order?.hostelId ?? null,
      total: order?.total ?? null,
      minutesWaiting,
      dueAt: dueAtMs === null ? null : new Date(dueAtMs).toISOString(),
      overdue,
      minutesOverdue: overdue && dueAtMs !== null ? Math.floor((now - dueAtMs) / 60_000) : 0,
    };
  });

  // Pending first, oldest first, so the queue stays in SLA order. Reviewed
  // uploads follow newest first for reference.
  data.sort((a, b) => {
    const aPending = a.status === "pending" ? 0 : 1;
    const bPending = b.status === "pending" ? 0 : 1;
    if (aPending !== bPending) return aPending - bPending;
    return aPending === 0
      ? a.createdAt.localeCompare(b.createdAt)
      : b.createdAt.localeCompare(a.createdAt);
  });

  return NextResponse.json({
    ok: true,
    data: {
      prescriptions: data,
      slaMinutes,
      overdueCount: data.filter((item) => item.overdue).length,
    },
  });
}
