import { NextResponse } from "next/server";
import { decodeSession, SESSION_COOKIE } from "@/lib/auth/session";
import { isSessionCurrent } from "@/lib/auth/guard";
import { getCookieValue } from "@/lib/security/counter/compat";
import {
  COUNTER_SESSION_COOKIE,
  verifyCounterSession,
} from "@/lib/security/counter/session";
import {
  parseHubSessionFromCookieHeader,
  type HubRole,
} from "@/lib/security/business/hub-session";
import { getHubOwnerStore } from "@/lib/security/business/hub-owner";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/hub/session — who is signed in at the hub gate, and how strongly?
 *
 * Resolution priority (first match wins for role/name):
 *   1. hub session (`cdm_hub_session`, lib/security/business/hub-session.ts)
 *   2. shop session (`cdm_session`, lib/auth/session decodeSession):
 *      admin -> owner, staff -> staff. Mirrors /api/admin/session, which is
 *      guarded by requireAuth("admin"): the decoded token must also be
 *      CURRENT (lib/auth/guard isSessionCurrent — account active, session
 *      version matches, and for admins the server-side device record is
 *      active/not idle). A revoked/expired shop session falls through.
 *   3. counter session (`cdm_counter_session`, verifyCounterSession):
 *      cashier/manager.
 *
 * Response (flat, like /api/counter/session; never any token):
 *   authenticated  boolean — any of the three credentials resolved
 *   actorId        string|null — winning credential's actor id
 *   role           HubRole|null — effective hub role (winner's role)
 *   hubRole        HubRole|null — role carried by the hub session itself,
 *                  or null when no valid hub session is present
 *   name           string|null — winning credential's display name
 *   adminVerified  boolean — true ONLY for a current shop admin session
 *                  (the authenticator-verified one). A hub owner session
 *                  alone never sets this (D-017: it must not open /hub/admin).
 *   staffVerified  boolean — true ONLY for a current shop staff session
 *   source         "hub-session"|"admin-session"|"staff-session"|"counter-session"|null
 *                  — the winning credential
 *   hubSource      "admin"|"staff"|"counter"|"hub-owner"|null — origin
 *                  recorded in the hub payload, when a hub session is present
 *   setupRequired  boolean — true when no hub-owner credential exists yet
 *                  (D-019: the hub shows one-time setup). Flat alongside
 *                  the fields above on EVERY response, authenticated or
 *                  401, so existing probes that ignore it keep working.
 *
 * Unauthenticated requests get the same shape with 401 and null/false fields.
 */
export async function GET(request: Request) {
  const cookieHeader = request.headers.get("cookie");

  // D-019 setup probe: true while no hub-owner credential is stored.
  // Store reads must not break the probe — an unreadable store reports
  // setup-required (the setup route itself re-checks before writing).
  let setupRequired = true;
  try {
    setupRequired = (await getHubOwnerStore().get()) === null;
  } catch {
    setupRequired = true;
  }

  const hub = parseHubSessionFromCookieHeader(cookieHeader);

  const shopSession = decodeSession(getCookieValue(cookieHeader, SESSION_COOKIE) ?? undefined);
  let shopCurrent = false;
  if (shopSession) {
    try {
      shopCurrent = await isSessionCurrent(shopSession);
    } catch {
      // Fail closed, like requireAuth rejecting the request: an unreadable
      // account/session record must not grant owner or staff.
      shopCurrent = false;
    }
  }
  const adminVerified = Boolean(shopCurrent && shopSession?.role === "admin");
  const staffVerified = Boolean(shopCurrent && shopSession?.role === "staff");

  const counterSession = verifyCounterSession(
    getCookieValue(cookieHeader, COUNTER_SESSION_COOKIE),
  );

  let body: {
    authenticated: boolean;
    actorId: string | null;
    role: HubRole | null;
    hubRole: HubRole | null;
    name: string | null;
    adminVerified: boolean;
    staffVerified: boolean;
    source: string | null;
    hubSource: string | null;
    setupRequired: boolean;
  };
  let status = 200;

  if (hub) {
    body = {
      authenticated: true,
      actorId: hub.actorId,
      role: hub.role,
      hubRole: hub.role,
      name: hub.name,
      adminVerified,
      staffVerified,
      source: "hub-session",
      hubSource: hub.source,
      setupRequired,
    };
  } else if (shopCurrent && shopSession?.role === "admin") {
    body = {
      authenticated: true,
      actorId: shopSession.sub,
      role: "owner",
      hubRole: null,
      name: shopSession.name,
      adminVerified: true,
      staffVerified: false,
      source: "admin-session",
      hubSource: null,
      setupRequired,
    };
  } else if (shopCurrent && shopSession?.role === "staff") {
    body = {
      authenticated: true,
      actorId: shopSession.sub,
      role: "staff",
      hubRole: null,
      name: shopSession.name,
      adminVerified: false,
      staffVerified: true,
      source: "staff-session",
      hubSource: null,
      setupRequired,
    };
  } else if (counterSession) {
    body = {
      authenticated: true,
      actorId: counterSession.cashierId,
      role: counterSession.role,
      hubRole: null,
      name: counterSession.name,
      adminVerified,
      staffVerified,
      source: "counter-session",
      hubSource: null,
      setupRequired,
    };
  } else {
    status = 401;
    body = {
      authenticated: false,
      actorId: null,
      role: null,
      hubRole: null,
      name: null,
      adminVerified: false,
      staffVerified: false,
      source: null,
      hubSource: null,
      setupRequired,
    };
  }

  return NextResponse.json(body, { status });
}
