import { NextResponse } from "next/server";
import { placeOrder } from "@/lib/services/orders";
import { clientIp, orderRateLimitPerMinute, rateLimit } from "@/lib/security/rate-limit";

export const dynamic = "force-dynamic";

const STATUS_BY_CODE: Record<string, number> = {
  invalid_input: 400,
  missing_idempotency_key: 400,
  hostel_invalid: 400,
  floor_invalid: 400,
  room_invalid: 400,
  room_not_allowed: 400,
  prescription_required: 400,
  prescription_invalid: 400,
  prescription_used: 409,
  phone_blocked: 403,
  cart_invalid: 409,
  shop_closed: 409,
  delivery_window_closed: 409,
  idempotency_conflict: 409,
  online_payment_unavailable: 409,
  too_many_open_orders: 429,
  cod_unavailable: 400,
  maintenance: 503,
};

export async function POST(request: Request) {
  // Defence in depth against CSRF: reject cross-origin browser requests.
  const origin = request.headers.get("origin");
  if (origin) {
    const host = request.headers.get("host");
    let originHost: string | null = null;
    try { originHost = new URL(origin).host; } catch { originHost = null; }
    if (!host || originHost !== host) {
      return NextResponse.json(
        { ok: false, error: { code: "forbidden", message: "This request is not allowed." } },
        { status: 403 },
      );
    }
  }

  const limit = await rateLimit(`orders:${clientIp(request)}`, orderRateLimitPerMinute(), 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: "rate_limited",
          message: "Too many checkout attempts. Please wait a moment and try again.",
        },
      },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } },
    );
  }

  let body: unknown = null;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: { code: "invalid_json", message: "Could not read the order details." } },
      { status: 400 },
    );
  }

  const result = await placeOrder(body, {
    idempotencyKey: request.headers.get("idempotency-key"),
  });

  if (!result.ok) {
    return NextResponse.json(result, { status: STATUS_BY_CODE[result.error.code] ?? 400 });
  }

  return NextResponse.json(result, {
    status: result.data.duplicate ? 200 : 201,
    headers: { "Cache-Control": "no-store" },
  });
}
