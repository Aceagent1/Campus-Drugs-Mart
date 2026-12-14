import { NextResponse } from "next/server";
import { normalisePhone } from "@/lib/domain/referrals";
import { clientIp, rateLimit } from "@/lib/security/rate-limit";
import { validateReferralCode } from "@/lib/services/referrals";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const limit = await rateLimit(`referral-validate:${clientIp(request)}`, 20, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { ok: false, error: { code: "rate_limited", message: "Too many referral checks. Please wait a minute." } },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } },
    );
  }

  const body = (await request.json().catch(() => ({}))) as { code?: string; phone?: string };
  const phone = normalisePhone(String(body.phone ?? ""));
  if (phone.length !== 10) {
    return NextResponse.json({ ok: false, error: { code: "invalid_phone", message: "Enter your mobile number first." } }, { status: 400 });
  }
  const result = await validateReferralCode(String(body.code ?? ""), phone);
  return NextResponse.json({ ok: true, data: result });
}
