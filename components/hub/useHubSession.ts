"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { resolveHubIdentity, type HubRole } from "./destinations";

export interface HubSessionState {
  loading: boolean;
  role: HubRole;
  /** Best known display name (hub, then real admin/staff session), else null. */
  name: string | null;
  /**
   * True only with a real TOTP-verified admin session. A hub session alone
   * never sets this — the Admin tile keeps its step-up hint until then.
   */
  adminVerified: boolean;
  /** True with a real staff (delivery) session or a hub-verified staff flag. */
  staffVerified: boolean;
  /**
   * True when a hub, admin or staff session exists. The counter session alone
   * (incl. the development auto-login) never passes the hub gate: the hub
   * always asks phone + password first (owner instruction 2026-12-13).
   */
  hubGatePassed: boolean;
  /**
   * True when GET /api/hub/session says no hub-owner credential exists yet,
   * so the gate must show first-time setup instead of sign-in (D-019).
   */
  setupRequired: boolean;
  /** Re-run every probe (e.g. right after the hub sign-in form succeeds). */
  refresh: () => Promise<void>;
}

async function fetchJson(path: string): Promise<unknown> {
  try {
    const res = await fetch(path);
    return await res.json().catch(() => null);
  } catch {
    return null;
  }
}

interface HubSessionBody {
  authenticated?: unknown;
  role?: unknown;
  name?: unknown;
  adminVerified?: unknown;
  staffVerified?: unknown;
  setupRequired?: unknown;
  ok?: unknown;
  data?: HubSessionBody;
}

/** Unwrap a hub-session body whether it is flat or nested under `data`. */
function unwrapHubBody(body: HubSessionBody | null): HubSessionBody | null {
  if (!body || typeof body !== "object") return null;
  const data = body.data && typeof body.data === "object" ? body.data : null;
  return data ?? body;
}

/**
 * Probe every sign-in system this project has, in parallel:
 *  - GET /api/hub/session — the hub phone+password session; returns
 *    { authenticated, role, name, adminVerified, staffVerified, source }
 *    (also accepted nested under `data`).
 *  - GET /api/counter/session — counter PIN/admin session; returns
 *    { authenticated, actorId, role: owner|manager|cashier, deviceId, source }
 *    or 401 { authenticated: false } (404 when COUNTER_ENABLED is off).
 *  - GET /api/admin/session — the real storefront session (lib/auth, cookie
 *    cdm_session) behind requireAuth("admin"); returns { ok, data: session }.
 *  - GET /api/staff/session — same real session behind requireAuth("staff");
 *    returns { ok, data: { session, employee } }.
 * resolveHubIdentity folds the answers into one hub role + name with the
 * priority hub > real admin > counter > staff; the two *Verified flags are
 * kept separate so a hub login never masquerades as an admin step-up.
 * Any probe failing (network, 401/403/404) simply contributes nothing.
 */
export function useHubSession(): HubSessionState {
  const [state, setState] = useState<Omit<HubSessionState, "refresh">>({
    loading: true,
    role: "anonymous",
    name: null,
    adminVerified: false,
    staffVerified: false,
    hubGatePassed: false,
    setupRequired: false,
  });
  const generation = useRef(0);

  const refresh = useCallback(async () => {
    const mine = ++generation.current;
    const [hubBodyRaw, counterBody, adminBody, staffBody] = await Promise.all([
      fetchJson("/api/hub/session"),
      fetchJson("/api/counter/session"),
      fetchJson("/api/admin/session"),
      fetchJson("/api/staff/session"),
    ]);
    if (generation.current !== mine) return;

    const hubRaw = hubBodyRaw as HubSessionBody | null;
    const hub = unwrapHubBody(hubRaw);
    // `setupRequired` may sit on the wrapper or under `data` — accept either.
    const setupRequired = hub?.setupRequired === true || hubRaw?.setupRequired === true;
    const hubAuthenticated =
      hub?.authenticated === true ||
      (hub !== null && hub.authenticated === undefined && hub.ok === true);
    const counter = counterBody as { authenticated?: unknown; role?: unknown } | null;
    const admin = adminBody as { ok?: unknown; data?: { role?: unknown; name?: unknown } } | null;
    const staff = staffBody as
      | { ok?: unknown; data?: { session?: { name?: unknown }; employee?: { name?: unknown } } }
      | null;

    const adminSessionOk = admin?.ok === true && admin.data?.role === "admin";
    const staffSessionOk = staff?.ok === true;
    const adminVerified = adminSessionOk || hub?.adminVerified === true;
    const staffVerified = staffSessionOk || hub?.staffVerified === true;

    const identity = resolveHubIdentity({
      hubAuthenticated: hubAuthenticated || undefined,
      hubRole: hubAuthenticated ? hub?.role : null,
      hubName: hubAuthenticated && typeof hub?.name === "string" ? hub.name : null,
      counterRole: counter?.authenticated === true ? counter.role : null,
      adminName:
        adminSessionOk && typeof admin.data?.name === "string" ? admin.data.name : null,
      adminVerified,
      staffName: staffSessionOk
        ? typeof staff.data?.employee?.name === "string"
          ? staff.data.employee.name
          : typeof staff.data?.session?.name === "string"
            ? staff.data.session.name
            : null
        : null,
      staffVerified,
    });
    const hubGatePassed = hubAuthenticated || adminSessionOk || staffSessionOk;
    setState({
      loading: false,
      role: identity.role,
      name: identity.name,
      adminVerified,
      staffVerified,
      hubGatePassed,
      setupRequired,
    });
  }, []);

  useEffect(() => {
    void refresh();
    return () => {
      generation.current += 1;
    };
  }, [refresh]);

  return { ...state, refresh };
}
