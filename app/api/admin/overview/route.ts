import { NextResponse } from "next/server";
import { getRepositories } from "@/lib/adapters";
import { requireAuth } from "@/lib/auth/guard";
import { alertLateOrders, cleanupStaleOrders, lateOrderSummaries } from "@/lib/services/orders";

export const dynamic = "force-dynamic";

export async function GET() {
  const guard = await requireAuth("admin");
  if (guard.error) return guard.error;
  const repos = getRepositories();
  // Same 30-minute stale rule as placeOrder, triggered here too. Runs before
  // the reads below so this snapshot already reflects the cancellations, and
  // is best-effort: a cleanup failure must never break the overview.
  await cleanupStaleOrders().catch((error) => {
    console.error("[admin] stale-order cleanup failed", error);
  });
  const [orders, prescriptions, employees, notifications, settings, products] = await Promise.all([
    repos.listOrders({ limit: 500 }),
    repos.listPrescriptions("pending"),
    repos.listEmployees(),
    repos.listNotificationLogs(),
    repos.getSettings(),
    // includeArchived so the caller filters explicitly; avoids hiding
    // low-stock rows that sit in an inactive category.
    repos.listProducts(true),
  ]);

  // One-time admin push for orders that just went past their ETA. Push
  // problems must never fail the overview, so they are logged and swallowed.
  await alertLateOrders().catch((error) => {
    console.error("[admin] late-order alert failed", error);
  });

  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const today = orders.filter((order) => order.createdAt >= start.toISOString());
  const delivered = orders.filter((order) => order.status === "delivered");
  const late = lateOrderSummaries(orders);

  const lowStock = products
    .filter((product) => !product.archived && product.stockQty <= 5)
    .sort((a, b) => a.stockQty - b.stockQty || a.name.localeCompare(b.name))
    .map((product) => ({ id: product.id, slug: product.slug, name: product.name, stockQty: product.stockQty }));

  // Shift cash-up for delivered COD orders: what the till should hold
  // (order totals) vs what was counted (cashCollected). Per employee where
  // the order carries one; admin-delivered orders group under "Shop".
  const codDelivered = delivered.filter((order) => order.paymentMode === "cod");
  const employeeName = new Map(employees.map((employee) => [employee.id, employee.name]));
  const byEmployee = new Map<
    string,
    { employeeId: string | null; name: string; expectedPaise: number; countedPaise: number; deliveredCount: number }
  >();
  for (const order of codDelivered) {
    const key = order.employeeId ?? "shop";
    const row = byEmployee.get(key) ?? {
      employeeId: order.employeeId,
      name: order.employeeId ? (employeeName.get(order.employeeId) ?? "Unknown employee") : "Shop (admin)",
      expectedPaise: 0,
      countedPaise: 0,
      deliveredCount: 0,
    };
    row.expectedPaise += order.total;
    row.countedPaise += order.cashCollected ?? 0;
    row.deliveredCount += 1;
    byEmployee.set(key, row);
  }
  const expectedCodPaise = codDelivered.reduce((sum, order) => sum + order.total, 0);
  const countedCodPaise = codDelivered.reduce((sum, order) => sum + (order.cashCollected ?? 0), 0);
  const codCashSummary = {
    expectedPaise: expectedCodPaise,
    countedPaise: countedCodPaise,
    variancePaise: countedCodPaise - expectedCodPaise,
    deliveredCodCount: codDelivered.length,
    byEmployee: [...byEmployee.values()]
      .map((row) => ({ ...row, variancePaise: row.countedPaise - row.expectedPaise }))
      .sort((a, b) => b.expectedPaise - a.expectedPaise),
  };

  return NextResponse.json({
    ok: true,
    data: {
      todayOrders: today.length,
      todayRevenuePaise: today
        .filter(
          (order) =>
            order.paymentStatus === "paid" ||
            (order.paymentMode === "cod" && order.status === "delivered"),
        )
        .reduce((sum, order) => sum + order.total, 0),
      deliveredOrders: delivered.length,
      cashCollectedPaise: delivered.reduce(
        (sum, order) => sum + (order.paymentMode === "cod" ? (order.cashCollected ?? 0) : 0),
        0,
      ),
      pendingOrders: orders.filter((order) => order.status === "placed").length,
      pendingPayments: orders.filter((order) => order.status === "payment_pending").length,
      activeOrders: orders.filter((order) =>
        ["accepted", "packing", "out_for_delivery", "arrived"].includes(order.status),
      ).length,
      pendingPrescriptions: prescriptions.length,
      lateOrders: late.length,
      lateOrderList: late,
      employees: employees.length,
      failedNotifications: notifications.filter((log) => log.status === "failed").length,
      lowStock,
      codCashSummary,
      orderingOpen: settings.orderingOpen && !settings.maintenanceMode,
      recentOrders: orders.slice(0, 8).map((order) => ({
        id: order.id,
        ref: order.ref,
        status: order.status,
        total: order.total,
        hostelId: order.hostelId,
        createdAt: order.createdAt,
      })),
    },
  });
}
