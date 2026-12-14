import { NextResponse } from "next/server";
import { getRepositories } from "@/lib/adapters";
import { clientIp, rateLimit } from "@/lib/security/rate-limit";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const limit = await rateLimit(`push-unsubscribe:${clientIp(request)}`, 10, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { ok: false, error: { code: "rate_limited", message: "Too many requests. Please wait a moment and try again." } },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } },
    );
  }
  const body = (await request.json().catch(() => ({}))) as { endpoint?: string };
  const endpoint = body.endpoint?.trim() ?? "";
  if (!endpoint) {
    return NextResponse.json({ ok: false, error: { code: "invalid_endpoint", message: "Missing endpoint." } }, { status: 400 });
  }
  await getRepositories().removePushSubscription(endpoint);
  return NextResponse.json({ ok: true, data: { subscribed: false } });
}
