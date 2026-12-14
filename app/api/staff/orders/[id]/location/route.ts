import { NextResponse } from "next/server";
import { getRepositories } from "@/lib/adapters";
import { requireAuth } from "@/lib/auth/guard";
import { canShareLiveLocation } from "@/lib/domain/location-sharing";
import { clientIp, rateLimit } from "@/lib/security/rate-limit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Body = { lat?: unknown; lng?: unknown; accuracy?: unknown };

/** Staff pushes the delivery employee's current GPS position for one active order. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ip = clientIp(request);
  const ipLimit = await rateLimit(`staff-location-ip:${ip}`, 60, 60_000);
  if (!ipLimit.allowed) {
    return NextResponse.json(
      { ok: false, error: { code: "rate_limited", message: "Too many requests. Please wait a minute." } },
      { status: 429, headers: { "Retry-After": String(ipLimit.retryAfterSeconds) } },
    );
  }

  const guard = await requireAuth("staff");
  if (guard.error) return guard.error;
  const { id } = await params;

  const body = (await request.json().catch(() => ({}))) as Body;
  const lat = Number(body.lat);
  const lng = Number(body.lng);
  const accuracyRaw = Number(body.accuracy);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
    return NextResponse.json(
      { ok: false, error: { code: "invalid_location", message: "Invalid location coordinates." } },
      { status: 400 },
    );
  }
  const accuracy =
    Number.isFinite(accuracyRaw) && accuracyRaw >= 0 && accuracyRaw < 100_000
      ? Math.round(accuracyRaw)
      : null;

  const repos = getRepositories();
  const order = await repos.getOrderById(id);
  if (!order) {
    return NextResponse.json(
      { ok: false, error: { code: "not_found", message: "Order not found." } },
      { status: 404 },
    );
  }
  if (order.employeeId !== guard.session.sub) {
    return NextResponse.json(
      { ok: false, error: { code: "forbidden", message: "This order belongs to another employee." } },
      { status: 403 },
    );
  }
  if (!canShareLiveLocation(order.status)) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: "conflict",
          message: "Location can only be shared while the order is out for delivery.",
        },
      },
      { status: 409 },
    );
  }

  const limit = await rateLimit(`staff-location:${id}:${guard.session.sub}`, 2, 10_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { ok: false, error: { code: "rate_limited", message: "Location updated too often." } },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } },
    );
  }

  const at = new Date().toISOString();
  await repos.updateOrder(id, {
    liveLocation: { lat, lng, accuracy, at, employeeId: guard.session.sub },
  });
  await repos.appendAudit({
    actorId: guard.session.sub,
    actorRole: "staff",
    action: "location_shared",
    targetType: "order",
    targetId: id,
    detail: `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
    ip,
  });

  return NextResponse.json({ ok: true, data: { at, shared: true } });
}
