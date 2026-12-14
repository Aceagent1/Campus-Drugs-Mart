import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/guard";
import { clientIp, rateLimit } from "@/lib/security/rate-limit";
import {
  advanceOrder,
  claimOrder,
  markDelivered,
  setEta,
  verifyDeliveryOtp,
} from "@/lib/services/staff";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Body = {
  action?: string;
  minutes?: number;
  code?: string;
  cashPaise?: number;
};

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ip = clientIp(request);
  const limit = await rateLimit(`staff-action:${ip}`, 30, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { ok: false, error: { code: "rate_limited", message: "Too many requests. Please wait a minute." } },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } },
    );
  }

  const guard = await requireAuth("staff");
  if (guard.error) return guard.error;
  const { id } = await params;
  const body = (await request.json().catch(() => ({}))) as Body;
  const employeeId = guard.session.sub;

  let result;
  switch (body.action) {
    case "claim":
      result = await claimOrder(id, employeeId, ip);
      break;
    case "packing":
    case "out_for_delivery":
    case "arrived":
      result = await advanceOrder(id, body.action, employeeId, ip);
      break;
    case "set_eta":
      result = await setEta(id, Number(body.minutes), employeeId, ip);
      break;
    case "verify_otp":
      result = await verifyDeliveryOtp(id, String(body.code ?? ""), employeeId, ip);
      break;
    case "delivered":
      result = await markDelivered(id, Number(body.cashPaise), employeeId, ip);
      break;
    default:
      return NextResponse.json(
        { ok: false, error: { code: "invalid_action", message: "Unknown staff action." } },
        { status: 400 },
      );
  }

  if (!result.ok) {
    const status =
      result.error.code === "forbidden"
        ? 403
        : result.error.code === "not_found"
          ? 404
          : result.error.code === "otp_locked"
            ? 429
            : result.error.code === "conflict" || result.error.code === "otp_required"
              ? 409
              : 400;
    return NextResponse.json(result, { status });
  }
  return NextResponse.json(result);
}
