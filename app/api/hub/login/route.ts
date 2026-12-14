import { NextResponse } from "next/server";
import { getRepositories } from "@/lib/adapters";
import { setSessionCookie } from "@/lib/auth/session";
import { adminLoginStart, staffLogin } from "@/lib/services/auth";
import { clientIp, rateLimit } from "@/lib/security/rate-limit";
import {
  buildRememberDeviceCookie,
  registerRememberedDevice,
  signRememberDeviceToken,
  type BusinessRole,
} from "@/lib/security/business/remember-device";
import {
  buildHubSessionCookie,
  signHubSession,
  type HubRole,
  type HubSource,
} from "@/lib/security/business/hub-session";
import {
  getHubOwnerStore,
  verifyHubOwnerPassword,
} from "@/lib/security/business/hub-owner";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Hub gate (D-017, D-019): phone + password ONLY — no OTP/TOTP step and no
 * challengeId for the hub itself.
 *
 * Order matters (D-019): a configured hub-owner credential
 * (lib/security/business/hub-owner, set up once via /api/hub/setup) is
 * tried FIRST, but only when the submitted phone matches its record.
 * A matching phone with a wrong or locked-out password returns the
 * generic 401 immediately — it must NOT fall through to the admin/staff
 * attempts below, or the same wrong password would be re-graded by
 * three counters and the different lockout timing would leak which
 * credential the phone belongs to. A differing phone (or no record yet)
 * falls through untouched: hub-owner attempts are not counted.
 *
 * Next, the owner is tried via the existing
 * `adminLoginStart` (step 1 of the admin panel login). On success we mint a
 * hub-only session (role "owner") and deliberately do NOT set `cdm_session`:
 * /hub/admin still requires the full authenticator-verified admin login.
 * The challenge `adminLoginStart` created server-side is intentionally
 * unused here — it is never returned to the client, never used as an actor
 * id, and simply expires unused after 5 minutes.
 *
 * Failing that, the password is tried as a staff PIN via `staffLogin`. On
 * success we ALSO set the real staff session cookie (so the delivery
 * step-up is satisfied) and mint a hub session (role "staff").
 *
 * Every failure returns the same generic 401 so the response never reveals
 * whether the phone, the password/PIN, or the account type was wrong; the
 * underlying services still apply their own attempt counters/lockouts.
 *
 * Same-origin/CSRF for this POST follows the project proxy (already global
 * for /api/*) — no extra per-route check, mirroring the admin/staff logins.
 *
 * 429 shape: matches app/api/admin/login and app/api/staff/login —
 * { ok:false, error:{ code:"rate_limited", message } } + Retry-After.
 */

interface HubLoginBody {
  phone?: unknown;
  password?: unknown;
  rememberDevice?: unknown;
  deviceId?: unknown;
}

function invalidCredentials(): NextResponse {
  return NextResponse.json(
    {
      ok: false,
      error: { code: "invalid_credentials", message: "Incorrect phone number or password." },
    },
    { status: 401 },
  );
}

function appendRememberDevice(
  response: NextResponse,
  body: HubLoginBody,
  actor: { actorId: string; role: BusinessRole },
): void {
  if (body.rememberDevice !== true) return;
  if (typeof body.deviceId !== "string" || !body.deviceId.trim()) return;
  const deviceId = body.deviceId.trim();
  registerRememberedDevice({ deviceId, actorId: actor.actorId, role: actor.role });
  response.headers.append(
    "Set-Cookie",
    buildRememberDeviceCookie(
      signRememberDeviceToken({ deviceId, actorId: actor.actorId, role: actor.role }),
    ),
  );
}

function hubSuccessResponse(input: {
  actorId: string;
  name: string;
  role: HubRole;
  source: HubSource;
  staffVerified: boolean;
  body: HubLoginBody;
}): NextResponse {
  const token = signHubSession({
    actorId: input.actorId,
    name: input.name,
    role: input.role,
    source: input.source,
  });
  const response = NextResponse.json({
    ok: true,
    data: {
      authenticated: true,
      actorId: input.actorId,
      role: input.role,
      hubRole: input.role,
      name: input.name,
      // A hub owner session is password-only: adminVerified stays false
      // until the real authenticator-verified admin login sets cdm_session.
      adminVerified: false,
      staffVerified: input.staffVerified,
      source: "hub-session",
      hubSource: input.source,
    },
  });
  response.headers.append("Set-Cookie", buildHubSessionCookie(token));
  // remember-device accepts the counter/shop role spellings; hub "owner"
  // and "staff" map straight onto its BusinessRole union.
  appendRememberDevice(response, input.body, {
    actorId: input.actorId,
    role: input.role === "owner" ? "owner" : "staff",
  });
  return response;
}

export async function POST(request: Request) {
  const ip = clientIp(request);
  const limit = await rateLimit(`hub-login:${ip}`, 10, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      {
        ok: false,
        error: { code: "rate_limited", message: "Too many sign-in attempts. Wait a minute." },
      },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } },
    );
  }

  const body = (await request.json().catch(() => null)) as HubLoginBody | null;
  const phone = typeof body?.phone === "string" ? body.phone : "";
  const password = typeof body?.password === "string" ? body.password : "";
  const safeBody: HubLoginBody = body ?? {};

  // 0) Hub owner (D-019), first and only when a record exists and the
  //    phone matches it. Matching phone + wrong/locked password stops
  //    here with the generic 401 (no fall-through, see header); "unset"
  //    and "wrong_phone" fall through to the existing paths unchanged.
  const hubOwnerResult = await verifyHubOwnerPassword(getHubOwnerStore(), phone, password);
  if (hubOwnerResult.ok) {
    return hubSuccessResponse({
      actorId: hubOwnerResult.record.phoneDigits,
      name: "Owner",
      role: "owner",
      source: "hub-owner",
      staffVerified: false,
      body: safeBody,
    });
  }
  if (hubOwnerResult.reason === "invalid" || hubOwnerResult.reason === "locked") {
    return invalidCredentials();
  }

  // 1) Owner: existing admin password check (step 1 only — no TOTP here).
  const adminResult = await adminLoginStart(phone, password, ip);
  if (adminResult.ok) {
    // adminLoginStart returns only a challenge id, not the admin identity,
    // and that id must never reach the client. Look the (already
    // password-verified) admin up by phone for the hub payload instead.
    // Fallback keeps the gate working if the lookup races/fails: the phone
    // itself is the id the caller just proved knowledge of.
    let actorId = phone.replace(/\D/g, "").slice(-10);
    let name = "Owner";
    try {
      const admin = await getRepositories().getAdminByPhone(actorId);
      if (admin) {
        actorId = admin.id;
        name = admin.name;
      }
    } catch {
      // Fall through with the fallback identity above.
    }
    return hubSuccessResponse({
      actorId,
      name,
      role: "owner",
      source: "admin",
      staffVerified: false,
      body: safeBody,
    });
  }

  // 2) Staff: the same password field is tried as the 6-digit staff PIN.
  const staffResult = await staffLogin(phone, password, ip);
  if (staffResult.ok) {
    // Real staff session first, so delivery step-up checks pass too.
    await setSessionCookie(staffResult.data.session);
    return hubSuccessResponse({
      actorId: staffResult.data.session.sub,
      name: staffResult.data.session.name,
      role: "staff",
      source: "staff",
      staffVerified: true,
      body: safeBody,
    });
  }

  // 3) Neither matched: one generic answer for every reason (bad phone,
  //    bad password/PIN, inactive, locked) — attempt counters and lockouts
  //    were already applied by the two services above.
  return invalidCredentials();
}
