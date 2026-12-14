import { NextResponse } from "next/server";
import { adminLoginStart } from "@/lib/services/auth";
import { clientIp, rateLimit } from "@/lib/security/rate-limit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Step 1: phone + password -> short-lived second-factor challenge. */
export async function POST(request: Request) {
  const ip = clientIp(request);
  const limit = await rateLimit(`admin-login:${ip}`, 10, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { ok: false, error: { code: "rate_limited", message: "Too many sign-in attempts. Wait a minute." } },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } },
    );
  }

  const body = (await request.json().catch(() => null)) as { phone?: unknown; password?: unknown } | null;
  const result = await adminLoginStart(
    typeof body?.phone === "string" ? body.phone : "",
    typeof body?.password === "string" ? body.password : "",
    ip,
  );
  if (!result.ok) {
    const status = result.error.code === "account_locked" ? 429 : 401;
    return NextResponse.json(result, { status });
  }
  return NextResponse.json(result);
}
