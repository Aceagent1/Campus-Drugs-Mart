/**
 * Counter session tokens and actor resolution.
 *
 * Three ways to be authenticated at the counter, in priority order
 * (first valid credential wins — see resolveCounterActor):
 *  1. owner/manager: the existing admin session cookie (`cdm_session`,
 *     signed upstream, TOTP-verified) from lib/security/crypto.ts.
 *  2. owner/manager/cashier: the hub session cookie (`cdm_hub_session`,
 *     lib/security/business/hub-session.ts, D-017/D-020). The hub owner
 *     already proved the owner password at the hub gate, so hub sessions
 *     sit above the counter PIN; the counter PIN remains the
 *     device-scoped path (deviceId-bound, below).
 *  3. cashier/manager: a counter session cookie (`cdm_counter_session`) issued
 *    after a successful PIN login, bound to the enrolled device.
 *
 * The token is HMAC-signed with APP_SESSION_SECRET and has its own claim set
 * (do not overload the storefront SessionPayload roles).
 */

import crypto from "node:crypto";
import {
  ADMIN_SESSION_COOKIE,
  buildSessionCookieHeader,
  clearSessionCookieHeader,
  getCookieValue,
  getRuntimeSecret,
  verifySessionToken,
} from "@/lib/security/counter/compat";
import { parseHubSessionFromCookieHeader } from "@/lib/security/business/hub-session";
import { InventoryError } from "@/lib/inventory/types";
import type { CounterRole } from "./permissions";

export const COUNTER_SESSION_COOKIE = "cdm_counter_session";
const COUNTER_TTL_SECONDS = 12 * 60 * 60;

export interface CounterSession {
  cashierId: string;
  name: string;
  role: Extract<CounterRole, "manager" | "cashier">;
  deviceId: string;
  iat: number;
  exp: number;
}

function sign(body: string): string {
  return crypto
    .createHmac("sha256", getRuntimeSecret("APP_SESSION_SECRET"))
    .update(body, "utf8")
    .digest("base64url");
}

export function signCounterSession(
  input: Omit<CounterSession, "iat" | "exp">,
  ttlSeconds = COUNTER_TTL_SECONDS
): string {
  if (!Number.isFinite(ttlSeconds) || ttlSeconds <= 0) throw new Error("Invalid TTL");
  const nowSec = Math.floor(Date.now() / 1000);
  const payload: CounterSession = { ...input, iat: nowSec, exp: nowSec + ttlSeconds };
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return `${body}.${sign(body)}`;
}

export function verifyCounterSession(token: string | null | undefined): CounterSession | null {
  if (!token) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const expected = sign(body);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as CounterSession;
    if (typeof parsed.exp !== "number" || parsed.exp < Math.floor(Date.now() / 1000)) return null;
    if (parsed.role !== "manager" && parsed.role !== "cashier") return null;
    if (typeof parsed.cashierId !== "string" || typeof parsed.deviceId !== "string") return null;
    return parsed;
  } catch {
    return null;
  }
}

export function counterSessionCookie(token: string): string {
  return buildSessionCookieHeader(COUNTER_SESSION_COOKIE, token, COUNTER_TTL_SECONDS);
}

export function clearCounterSessionCookie(): string {
  return clearSessionCookieHeader(COUNTER_SESSION_COOKIE);
}

export interface CounterActor {
  actorId: string;
  actorRole: CounterRole;
  deviceId: string | null;
  source: "admin-session" | "hub-session" | "counter-session";
  /**
   * When this actor last completed the TOTP authenticator step-up, as epoch
   * ms (D-034), or null when they have not (e.g. a password-only hub
   * session, or a counter PIN session). Sourced from the admin token's
   * `iat` — see resolveCounterActor.
   */
  stepUpAt: number | null;
}

/** D-034: a step-up older than this no longer authorises owner-level counter APIs. */
export const STEP_UP_MAX_AGE_MS = 15 * 60_000;

export const STEP_UP_REQUIRED_MESSAGE =
  "Open the admin panel and complete the authenticator step-up, then retry.";

/** True when the actor's TOTP step-up happened within STEP_UP_MAX_AGE_MS of nowMs. */
export function hasRecentStepUp(actor: CounterActor, nowMs: number = Date.now()): boolean {
  return (
    actor.stepUpAt !== null &&
    actor.stepUpAt <= nowMs &&
    nowMs - actor.stepUpAt <= STEP_UP_MAX_AGE_MS
  );
}

/**
 * Throw STEP_UP_REQUIRED (403) unless the actor has a recent step-up.
 * Applies only to password-derived sources (hub/admin sessions); counter
 * PIN sessions are exempt because the manager/cashier PIN login is the
 * device credential itself (dev auto-login likewise arrives as a
 * counter-session, and only in non-production).
 */
export function assertStepUp(actor: CounterActor, nowMs: number = Date.now()): void {
  if (actor.source !== "hub-session" && actor.source !== "admin-session") return;
  if (!hasRecentStepUp(actor, nowMs)) {
    throw new InventoryError("STEP_UP_REQUIRED", 403, STEP_UP_REQUIRED_MESSAGE);
  }
}

/**
 * Resolve who is calling a counter endpoint from the request cookies.
 *
 * Priority: admin TOTP session > hub session > counter PIN session.
 * A credential that is absent, expired or tampered simply yields no actor
 * from its branch and resolution falls through to the next one; none of
 * the fall-throughs ever grant access on their own.
 */
export function resolveCounterActor(request: Request): CounterActor | null {
  const cookieHeader = request.headers.get("cookie");

  const adminToken = getCookieValue(cookieHeader, ADMIN_SESSION_COOKIE);
  const admin = verifySessionToken(adminToken);
  if (admin && (admin.role === "admin" || admin.role === "pharmacist")) {
    // Admin sessions must be TOTP-verified for the owner-level counter
    // role, exactly as before: a TOTP-unverified admin gets NO admin
    // actor (null from this branch). It does not short-circuit the
    // request either — a valid hub/counter credential may still
    // authenticate on its own merits below (D-020: a hub owner already
    // proved the owner password at the hub gate). The admin panel
    // itself still requires the TOTP step-up; a hub session never
    // grants it (D-017).
    if (admin.role === "admin" && !admin.totpVerified) {
      // fall through to the hub / counter checks
    } else {
      return {
        actorId: admin.profileId,
        actorRole: admin.role === "admin" ? "owner" : "manager",
        deviceId: null,
        source: "admin-session",
        stepUpAt: admin.totpVerified ? admin.iat * 1000 : null,
      };
    }
  }

  // Hub session (not device-bound, like the admin session): hub owner ->
  // counter owner; hub staff -> counter cashier, i.e. bill/hold
  // permissions ONLY. The permission matrix (permissions.ts, enforced by
  // _shared.ts `can()`) gives hub staff NO discount, void, return,
  // stock-adjust or settings rights via this mapping. Hub manager /
  // cashier roles (when present in the hub payload) pass through.
  const hub = parseHubSessionFromCookieHeader(cookieHeader);
  if (hub) {
    let actorRole: CounterRole;
    if (hub.role === "owner") actorRole = "owner";
    else if (hub.role === "staff") actorRole = "cashier";
    else actorRole = hub.role; // "manager" | "cashier" pass through
    return {
      actorId: hub.actorId,
      actorRole,
      deviceId: null,
      source: "hub-session",
      // D-034: the hub session alone is password-only (stepUpAt null). If
      // the browser ALSO carries a TOTP-verified admin cookie (decoded with
      // the same compat verify as the admin branch above), its `iat` counts
      // as the step-up time even when that cookie did not itself win actor
      // resolution (e.g. a non-admin/pharmacist role token).
      stepUpAt: admin?.totpVerified ? admin.iat * 1000 : null,
    };
  }
  // Expired/tampered hub token: parseHubSessionFromCookieHeader returned
  // null, so resolution falls through to the counter-session check.

  const counter = verifyCounterSession(getCookieValue(cookieHeader, COUNTER_SESSION_COOKIE));
  if (!counter) return null;
  return {
    actorId: counter.cashierId,
    actorRole: counter.role,
    deviceId: counter.deviceId,
    source: "counter-session",
    // PIN/device credential: exempt from the D-034 step-up (see assertStepUp).
    stepUpAt: null,
  };
}
