import { NextResponse } from "next/server";
import { getRepositories } from "@/lib/adapters";
import { requireAuth } from "@/lib/auth/guard";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const guard = await requireAuth("admin");
  if (guard.error) return guard.error;
  const url = new URL(request.url);
  const days = Math.min(90, Math.max(1, Number(url.searchParams.get("days") ?? 30) || 30));
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const repos = getRepositories();
  const [orders, notifications] = await Promise.all([
    repos.listOrders({ from: since, limit: 1000 }),
    repos.listNotificationLogs(),
  ]);

  const byStatus: Record<string, number> = {};
  const byHostel: Record<string, number> = {};
  const byProduct = new Map<string, { name: string; qty: number; revenue: number }>();
  const byDay = new Map<string, { orders: number; revenue: number }>();

  const recognized = (order: (typeof orders)[number]) =>
    order.paymentStatus === "paid" ||
    (order.paymentMode === "cod" && order.status === "delivered");

  for (const order of orders) {
    byStatus[order.status] = (byStatus[order.status] ?? 0) + 1;
    byHostel[order.hostelId] = (byHostel[order.hostelId] ?? 0) + 1;
    const day = order.createdAt.slice(0, 10);
    const bucket = byDay.get(day) ?? { orders: 0, revenue: 0 };
    bucket.orders += 1;
    if (recognized(order)) bucket.revenue += order.total;
    byDay.set(day, bucket);
    if (!recognized(order)) continue;
    for (const item of order.items) {
      const row = byProduct.get(item.productId) ?? { name: item.name, qty: 0, revenue: 0 };
      row.qty += item.qty;
      row.revenue += item.lineTotal;
      byProduct.set(item.productId, row);
    }
  }

  return NextResponse.json({
    ok: true,
    data: {
      days,
      totalOrders: orders.length,
      grossPaise: orders.filter(recognized).reduce((sum, order) => sum + order.total, 0),
      cashCollectedPaise: orders.reduce(
        (sum, order) => sum + (order.paymentMode === "cod" ? (order.cashCollected ?? 0) : 0),
        0,
      ),
      cancelled: byStatus.cancelled ?? 0,
      delivered: byStatus.delivered ?? 0,
      byStatus,
      byHostel,
      byDay: [...byDay.entries()].sort((a, b) => a[0].localeCompare(b[0])),
      topProducts: [...byProduct.values()].sort((a, b) => b.revenue - a.revenue).slice(0, 10),
      notificationFailures: notifications.filter((log) => log.status === "failed").length,
    },
  });
}
