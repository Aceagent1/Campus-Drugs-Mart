import { NextResponse } from "next/server";
import { getOrderByToken } from "@/lib/services/orders";
import { clientIp, rateLimit } from "@/lib/security/rate-limit";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  // Same limiter family as the /live sibling (F6-3): the token itself is
  // unguessable, this caps probing/log noise per IP.
  const limit = await rateLimit(`order-token:${clientIp(request)}`, 30, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { ok: false, error: { code: "rate_limited", message: "Too many requests. Please retry shortly." } },
      {
        status: 429,
        headers: { "Cache-Control": "no-store", "Retry-After": String(limit.retryAfterSeconds) },
      },
    );
  }
  const { token } = await params;
  const result = await getOrderByToken(token);
  return NextResponse.json(result, {
    status: result.ok ? 200 : result.error.code === "not_found" ? 404 : 400,
    headers: { "Cache-Control": "no-store" },
  });
}
