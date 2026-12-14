import { NextResponse } from "next/server";
import { getRepositories } from "@/lib/adapters";
import { requireAuth } from "@/lib/auth/guard";
import { sha256Hex } from "@/lib/security/crypto";
import { isAllowedPushEndpoint } from "@/lib/security/push-endpoint";
import { clientIp, rateLimit } from "@/lib/security/rate-limit";
import type { PushTopic } from "@/types";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Body = {
  subscription?: { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
  orderToken?: string;
  topics?: string[];
};

export async function POST(request: Request) {
  const limit = await rateLimit(`push:${clientIp(request)}`, 10, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { ok: false, error: { code: "rate_limited", message: "Too many requests. Please wait a minute." } },
      { status: 429 },
    );
  }

  const body = (await request.json().catch(() => ({}))) as Body;
  const endpoint = body.subscription?.endpoint?.trim() ?? "";
  const p256dh = body.subscription?.keys?.p256dh?.trim() ?? "";
  const auth = body.subscription?.keys?.auth?.trim() ?? "";
  if (!isAllowedPushEndpoint(endpoint) || p256dh.length < 10 || auth.length < 10) {
    return NextResponse.json({ ok: false, error: { code: "invalid_subscription", message: "Invalid push subscription." } }, { status: 400 });
  }

  const requested = (body.topics ?? ["order"]).filter(
    (topic): topic is PushTopic => topic === "order" || topic === "deals" || topic === "admin",
  );
  // `admin` is an operational channel: only a signed-in admin device may opt
  // into it, so a customer opt-in can never receive admin alerts.
  let topics: PushTopic[] = requested.filter((topic) => topic !== "admin");
  if (requested.includes("admin")) {
    const admin = await requireAuth("admin");
    if (!admin.error) topics = [...topics, "admin"];
  }
  let orderId: string | null = null;
  const token = body.orderToken?.trim() ?? "";
  if (/^[A-Za-z0-9_-]{32,64}$/.test(token)) {
    const order = await getRepositories().findOrderByTrackingHash(sha256Hex(token));
    orderId = order?.id ?? null;
  }

  await getRepositories().upsertPushSubscription({
    endpoint,
    keys: { p256dh, auth },
    orderId,
    topics: topics.length ? topics : ["order"],
    userAgent: request.headers.get("user-agent")?.slice(0, 200) ?? null,
  });

  return NextResponse.json({ ok: true, data: { subscribed: true, orderLinked: Boolean(orderId) } });
}
