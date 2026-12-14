import { NextResponse } from "next/server";
import { signPrescriptionUploadToken, PRESCRIPTION_TOKEN_TTL_MS } from "@/lib/security/app-tokens";
import { clientIp, rateLimit } from "@/lib/security/rate-limit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const KEY_PATTERN = /^[A-Za-z0-9_-]{16,80}$/;

/**
 * Issues a short-lived proof for a prescription upload. The token is bound to
 * the checkout attempt key, and the order later accepts the prescription only
 * when that key matches its own idempotency key. Rate limiting and the file
 * checks on the upload route remain in place.
 */
export async function POST(request: Request) {
  const limit = await rateLimit(`rx-token:${clientIp(request)}`, 20, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { ok: false, error: { code: "rate_limited", message: "Too many upload attempts. Wait a minute." } },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } },
    );
  }

  const body = (await request.json().catch(() => null)) as { key?: unknown } | null;
  const key = typeof body?.key === "string" ? body.key.trim() : "";
  if (!KEY_PATTERN.test(key)) {
    return NextResponse.json(
      {
        ok: false,
        error: { code: "invalid_checkout_key", message: "Reload the checkout page and try again." },
      },
      { status: 400 },
    );
  }

  const token = signPrescriptionUploadToken(key);
  return NextResponse.json(
    {
      ok: true,
      data: {
        token,
        expiresAt: new Date(Date.now() + PRESCRIPTION_TOKEN_TTL_MS).toISOString(),
      },
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
