import { NextResponse } from "next/server";
import { getRepositories } from "@/lib/adapters";
import { requireAuth } from "@/lib/auth/guard";
import { pushConfigured } from "@/lib/notifications/web-push";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const guard = await requireAuth("admin");
  if (guard.error) return guard.error;
  const repos = getRepositories();
  const [subscriptions, logs] = await Promise.all([
    repos.listPushSubscriptions(),
    repos.listNotificationLogs().then((rows) => rows.filter((row) => row.channel === "web_push").slice(0, 8)),
  ]);
  return NextResponse.json({
    ok: true,
    data: {
      configured: pushConfigured(),
      total: subscriptions.length,
      orderSubscribers: subscriptions.filter((item) => item.topics.includes("order")).length,
      adminSubscribers: subscriptions.filter((item) => item.topics.includes("admin")).length,
      recent: logs,
    },
  });
}


