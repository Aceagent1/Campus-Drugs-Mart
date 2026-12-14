import { NextResponse } from "next/server";
import { setSessionCookie } from "@/lib/auth/session";
import { rateLimit, clientIp } from "@/lib/security/rate-limit";
import { staffLogin } from "@/lib/services/auth";
import {
  buildRememberDeviceCookie,
  registerRememberedDevice,
  signRememberDeviceToken,
} from "@/lib/security/business/remember-device";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  const ip = clientIp(request);
  const limit = await rateLimit(`staff-login:${ip}`, 10, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { ok: false, error: { code: "rate_limited", message: "Too many sign-in attempts. Wait a minute." } },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } },
    );
  }

  const body = (await request.json().catch(() => null)) as {
    phone?: unknown;
    pin?: unknown;
    rememberDevice?: unknown;
    deviceId?: unknown;
  } | null;
  const result = await staffLogin(
    typeof body?.phone === "string" ? body.phone : "",
    typeof body?.pin === "string" ? body.pin : "",
    ip,
  );

  if (!result.ok) {
    const status = result.error.code === "account_locked" ? 429 : result.error.code === "invalid_credentials" ? 401 : 400;
    return NextResponse.json(result, { status });
  }

  await setSessionCookie(result.data.session);
  const response = NextResponse.json({ ok: true, data: { name: result.data.session.name, role: "staff" } });
  if (body?.rememberDevice === true && typeof body.deviceId === "string" && body.deviceId.trim()) {
    const deviceId = body.deviceId.trim();
    registerRememberedDevice({ deviceId, actorId: result.data.session.sub, role: "staff" });
    response.headers.append(
      "Set-Cookie",
      buildRememberDeviceCookie(
        signRememberDeviceToken({ deviceId, actorId: result.data.session.sub, role: "staff" })
      )
    );
  }
  return response;
}
