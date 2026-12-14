import { NextResponse } from "next/server";
import { setSessionCookie } from "@/lib/auth/session";
import { adminLoginVerify } from "@/lib/services/auth";
import { clientIp, rateLimit } from "@/lib/security/rate-limit";
import {
  buildRememberDeviceCookie,
  registerRememberedDevice,
  signRememberDeviceToken,
} from "@/lib/security/business/remember-device";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Step 2: authenticator TOTP or recovery code -> signed session cookie. */
export async function POST(request: Request) {
  const ip = clientIp(request);
  const limit = await rateLimit(`admin-otp:${ip}`, 10, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { ok: false, error: { code: "rate_limited", message: "Too many code attempts. Wait a minute." } },
      { status: 429 },
    );
  }

  const body = (await request.json().catch(() => null)) as {
    challengeId?: unknown;
    code?: unknown;
    otp?: unknown;
    rememberDevice?: unknown;
    deviceId?: unknown;
  } | null;
  const result = await adminLoginVerify(
    typeof body?.challengeId === "string" ? body.challengeId : "",
    typeof body?.code === "string"
      ? body.code
      : typeof body?.otp === "string"
        ? body.otp
        : "",
    ip,
    request.headers.get("user-agent"),
  );
  if (!result.ok) {
    const status = ["otp_locked", "otp_expired"].includes(result.error.code) ? 429 : 401;
    return NextResponse.json(result, { status });
  }

  await setSessionCookie(result.data.session);
  const response = NextResponse.json({ ok: true, data: { name: result.data.session.name, role: "admin" } });
  if (body?.rememberDevice === true && typeof body.deviceId === "string" && body.deviceId.trim()) {
    const deviceId = body.deviceId.trim();
    registerRememberedDevice({ deviceId, actorId: result.data.session.sub, role: "admin" });
    response.headers.append(
      "Set-Cookie",
      buildRememberDeviceCookie(
        signRememberDeviceToken({ deviceId, actorId: result.data.session.sub, role: "admin" })
      )
    );
  }
  return response;
}
