import { NextResponse } from "next/server";
import { decodeSession, SESSION_COOKIE } from "@/lib/auth/session";
import { isSessionCurrent } from "@/lib/auth/guard";
import { getCookieValue } from "@/lib/security/counter/compat";
import { clientIp, rateLimit } from "@/lib/security/rate-limit";
import {
  buildHubSessionCookie,
  signHubSession,
} from "@/lib/security/business/hub-session";
import {
  assertStrongHubPassword,
  createHubOwnerRecord,
  getHubOwnerStore,
  normalizePhone,
} from "@/lib/security/business/hub-owner";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * POST /api/hub/setup { phone, password, confirmPassword } — one-time
 * hub-owner setup (D-019). Stores a scrypt hash (never plaintext) via
 * lib/security/business/hub-owner and mints a hub session (role owner,
 * source "hub-owner"); the admin panel still needs its own TOTP-verified
 * shop session, exactly as for every other hub login.
 *
 * Gating, checked in this order:
 *   1. rate limit (`hub-setup:<ip>`, same budget as hub login);
 *   2. validation (valid phone, strong password, confirm matches)
 *      -> 400 VALIDATION_ERROR;
 *   3. a hub owner already exists -> 409 SETUP_ALREADY_DONE. Password
 *      changes deliberately do NOT go through here — they happen via
 *      the admin panel / a later change flow;
 *   4. otherwise setup is allowed ONLY with a TOTP-verified admin shop
 *      session (decodeSession + isSessionCurrent + role "admin", the
 *      same seam GET /api/hub/session uses) OR outside production
 *      (NODE_ENV !== "production"). In production without that session
 *      -> 403 SETUP_LOCKED.
 *
 * Error bodies follow the hub-login envelope
 * ({ ok:false, error:{ code, message } }) and also carry the code at
 * top level (`code`) so either shape can be read.
 *
 * Persistence caveat: the store is in-memory until the lead-owned
 * production table lands (see hub-owner.ts header), so in production
 * this endpoint stays reachable only behind a verified admin session.
 */

interface HubSetupBody {
  phone?: unknown;
  password?: unknown;
  confirmPassword?: unknown;
}

function errorResponse(status: number, code: string, message: string): NextResponse {
  return NextResponse.json(
    { ok: false, code, error: { code, message } },
    { status },
  );
}

/**
 * True only for a current, TOTP-verified shop admin session cookie —
 * the same decode + currency check /api/hub/session performs. A hub
 * session alone never counts (it is not an admin session).
 */
async function hasVerifiedAdminSession(request: Request): Promise<boolean> {
  const cookieHeader = request.headers.get("cookie");
  const shopSession = decodeSession(getCookieValue(cookieHeader, SESSION_COOKIE) ?? undefined);
  if (!shopSession || shopSession.role !== "admin") return false;
  try {
    return await isSessionCurrent(shopSession);
  } catch {
    return false;
  }
}

export async function POST(request: Request) {
  const ip = clientIp(request);
  const limit = await rateLimit(`hub-setup:${ip}`, 10, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      {
        ok: false,
        code: "rate_limited",
        error: { code: "rate_limited", message: "Too many setup attempts. Wait a minute." },
      },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } },
    );
  }

  const body = (await request.json().catch(() => null)) as HubSetupBody | null;
  const phoneDigits = normalizePhone(body?.phone);
  if (!phoneDigits) {
    return errorResponse(400, "VALIDATION_ERROR", "Enter a valid 10-digit mobile number.");
  }
  const password = typeof body?.password === "string" ? body.password : "";
  try {
    assertStrongHubPassword(password);
  } catch (err) {
    return errorResponse(
      400,
      "VALIDATION_ERROR",
      err instanceof Error ? err.message : "Choose a stronger password.",
    );
  }
  const confirmPassword =
    typeof body?.confirmPassword === "string" ? body.confirmPassword : "";
  if (password !== confirmPassword) {
    return errorResponse(400, "VALIDATION_ERROR", "Passwords do not match.");
  }

  const store = getHubOwnerStore();
  if (await store.get()) {
    return errorResponse(
      409,
      "SETUP_ALREADY_DONE",
      "Hub owner is already set up. Change the password from the admin panel.",
    );
  }

  if (process.env.NODE_ENV === "production" && !(await hasVerifiedAdminSession(request))) {
    return errorResponse(
      403,
      "SETUP_LOCKED",
      "Hub setup is locked. Sign in to the admin panel first.",
    );
  }

  // Hashes sync inside createHubOwnerRecord; plaintext is never stored.
  await store.set(createHubOwnerRecord(phoneDigits, password));

  const token = signHubSession({
    actorId: phoneDigits,
    name: "Owner",
    role: "owner",
    source: "hub-owner",
  });
  const response = NextResponse.json({
    ok: true,
    role: "owner",
    data: {
      authenticated: true,
      actorId: phoneDigits,
      role: "owner",
      hubRole: "owner",
      name: "Owner",
      // A hub-owner session is password-only: adminVerified stays false
      // until the real authenticator-verified admin login sets cdm_session.
      adminVerified: false,
      staffVerified: false,
      source: "hub-session",
      hubSource: "hub-owner",
    },
  });
  response.headers.append("Set-Cookie", buildHubSessionCookie(token));
  return response;
}
