import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/guard";
import { clientIp, rateLimit } from "@/lib/security/rate-limit";
import { staffDashboard } from "@/lib/services/staff";
import { alertLateOrders, cleanupStaleOrders } from "@/lib/services/orders";
import { retryFailedNotifications, whatsappConfigured } from "@/lib/notifications/whatsapp";
import { pruneOldData } from "@/lib/security/retention";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const limit = await rateLimit(`staff-dashboard:${clientIp(request)}`, 60, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { ok: false, error: { code: "rate_limited", message: "Too many requests. Please wait a minute." } },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } },
    );
  }

  const guard = await requireAuth("staff");
  if (guard.error) return guard.error;
  await pruneOldData();
  await retryFailedNotifications();
  // Retire orders nobody accepted within 30 minutes (the rule in
  // placeOrder). This dashboard polls every few seconds, so it is a steady
  // trigger even when nobody is checking out; it must never fail the load.
  await cleanupStaleOrders().catch((error) => {
    console.error("[staff] stale-order cleanup failed", error);
  });
  // Same one-time late alert as the admin overview; a no-op without push.
  await alertLateOrders().catch((error) => {
    console.error("[staff] late-order alert failed", error);
  });
  const data = await staffDashboard(guard.session.sub);
  return NextResponse.json(
    {
      ok: true,
      data: { ...data, notifications: { whatsappConfigured: whatsappConfigured() } },
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
