import { NextResponse } from "next/server";
import { getRepositories } from "@/lib/adapters";
import { referralOverview } from "@/lib/services/referrals";
import { normalisePhone } from "@/lib/domain/referrals";
import { verifyReferralToken } from "@/lib/security/app-tokens";
import { sha256Hex } from "@/lib/security/crypto";
import { clientIp, rateLimit } from "@/lib/security/rate-limit";

export const dynamic = "force-dynamic";

function bearer(request: Request): string | null {
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match?.[1] ?? null;
}

/**
 * Own referral code, spendable credit and Campus Coins streak for a phone.
 *
 * A bare phone number is no longer enough: the caller must present either the
 * signed referral token issued when an order was placed, or the raw tracking
 * token of an order belonging to that phone. The response still contains no
 * name, address or order details.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const phone = normalisePhone(url.searchParams.get("phone") ?? "");
  if (phone.length !== 10) {
    return NextResponse.json(
      { ok: false, error: { code: "invalid_phone", message: "Enter a 10-digit mobile number." } },
      { status: 400 },
    );
  }

  const ipLimit = await rateLimit(`ref-ip:${clientIp(request)}`, 20, 60_000);
  const phoneLimit = await rateLimit(`ref-phone:${phone}`, 10, 60_000);
  if (!ipLimit.allowed || !phoneLimit.allowed) {
    return NextResponse.json(
      { ok: false, error: { code: "rate_limited", message: "Too many lookups. Please wait a minute." } },
      { status: 429 },
    );
  }

  const signed =
    request.headers.get("x-referral-token")?.trim() || bearer(request) || null;
  let authorised = false;
  if (signed) {
    const claims = verifyReferralToken(signed);
    authorised = claims?.phone === phone;
  }

  if (!authorised) {
    const orderToken = url.searchParams.get("orderToken")?.trim() ?? "";
    if (orderToken) {
      const order = await getRepositories().findOrderByTrackingHash(sha256Hex(orderToken));
      authorised = Boolean(order && order.customerPhone === phone);
    }
  }

  if (!authorised) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: "lookup_unauthorized",
          message:
            "Open your latest order link or place an order to see your Campus Coins.",
        },
      },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }

  const data = await referralOverview(phone);
  return NextResponse.json(
    { ok: true, data },
    { headers: { "Cache-Control": "no-store" } },
  );
}
