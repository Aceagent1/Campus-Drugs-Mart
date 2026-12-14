import { NextResponse } from "next/server";
import { getRepositories } from "@/lib/adapters";
import {
  adminSessionState,
  shouldTouchAdminSession,
} from "./admin-session-policy";
import { readSession, type Session, type SessionRole } from "./session";

export function authError(status: number, code: string, message: string): NextResponse {
  return NextResponse.json({ ok: false, error: { code, message } }, { status });
}

/**
 * Page routes under `/hub` (D-016/D-017). Admin/staff APIs do not
 * move. Layouts that redirect instead of returning
 * JSON (see `isSessionCurrent`) should use these constants:
 * unauthenticated -> that area's login; signed in with the other role ->
 * that role's home. `requireAuth` itself still returns JSON 401/403 for
 * API routes, so permission semantics are unchanged.
 *
 * The moved admin layout (`/hub/admin`) must still require a
 * TOTP-verified admin session: admin sessions are only issued by
 * `adminLoginVerify` after authenticator/recovery verification
 * (lib/services/auth.ts) and are validated here via
 * `checkAdminSession`/`isSessionCurrent`; a hub session alone never
 * satisfies this guard (D-017).
 */
export const ADMIN_HOME_PATH = "/hub/admin" as const;
export const ADMIN_LOGIN_PATH = "/hub/admin/login" as const;
export const STAFF_HOME_PATH = "/hub/delivery" as const;
export const STAFF_LOGIN_PATH = "/hub/delivery/login" as const;
export const RIDER_HOME_PATH = "/hub/delivery/rider" as const;

export type GuardArea = "admin" | "staff";

export function loginPathForArea(area: GuardArea): string {
  return area === "staff" ? STAFF_LOGIN_PATH : ADMIN_LOGIN_PATH;
}

export function loginPathForRole(role: SessionRole): string {
  return role === "staff" ? STAFF_LOGIN_PATH : ADMIN_LOGIN_PATH;
}

export function homePathForRole(role: SessionRole): string {
  return role === "staff" ? STAFF_HOME_PATH : ADMIN_HOME_PATH;
}

/**
 * Where a page layout should redirect, or null when the signed-in role
 * belongs in the area already: no session -> area login; wrong role ->
 * the session role's hub home (cross-redirect to the hub equivalent).
 */
export function guardRedirectPath(area: GuardArea, role: SessionRole | null): string | null {
  if (!role) return loginPathForArea(area);
  if (role !== area) return homePathForRole(role);
  return null;
}

type AdminSessionCheck = { ok: true } | { ok: false; idle: boolean };

/**
 * Admin tokens carry a session id; the record is checked on every request so
 * revoking a device and the sliding 30-minute idle timeout take effect at once.
 * Refreshing lastSeenAt is throttled to one write per minute.
 */
async function checkAdminSession(session: Session, touch: boolean): Promise<AdminSessionCheck> {
  const repos = getRepositories();
  const admin = await repos.getAdmin(session.sub);
  if (!admin || admin.sessionVersion !== session.ver) return { ok: false, idle: false };
  if (!session.sid) return { ok: false, idle: false };

  const record = await repos.getAdminSession(session.sid);
  if (!record || record.adminId !== admin.id) return { ok: false, idle: false };

  const state = adminSessionState(record);
  if (state !== "active") {
    if (state === "idle") await repos.revokeAdminSession(record.id, admin.id);
    return { ok: false, idle: state === "idle" };
  }

  if (touch && shouldTouchAdminSession(record)) {
    await repos.touchAdminSession(record.id, new Date().toISOString());
  }
  return { ok: true };
}

/**
 * Guards every staff/admin route. Verifies the signature, the role, the
 * account's current sessionVersion (so a password change signs out old
 * cookies immediately), and refuses disabled accounts. Admin requests also
 * check the server-side device record and idle window.
 */
export async function requireAuth(
  role: SessionRole | SessionRole[],
): Promise<{ session: Session; error: null } | { session: null; error: NextResponse }> {
  const session = await readSession();
  if (!session) {
    return { session: null, error: authError(401, "unauthenticated", "Please sign in to continue.") };
  }
  const roles = Array.isArray(role) ? role : [role];
  if (!roles.includes(session.role)) {
    return { session: null, error: authError(403, "forbidden", "This account cannot do that.") };
  }

  const repos = getRepositories();
  if (session.role === "staff") {
    const employee = await repos.getEmployee(session.sub);
    if (!employee || !employee.active || employee.sessionVersion !== session.ver) {
      return { session: null, error: authError(401, "session_expired", "Your session ended. Please sign in again.") };
    }
  } else {
    const check = await checkAdminSession(session, true);
    if (!check.ok) {
      return {
        session: null,
        error: authError(
          401,
          "session_expired",
          check.idle
            ? "Your admin session ended after 30 minutes of inactivity. Please sign in again."
            : "Your session ended. Please sign in again.",
        ),
      };
    }
  }

  return { session, error: null };
}

/** For server layouts that redirect instead of returning a JSON error. */
export async function isSessionCurrent(session: Session): Promise<boolean> {
  const repos = getRepositories();
  if (session.role === "staff") {
    const employee = await repos.getEmployee(session.sub);
    return Boolean(employee && employee.active && employee.sessionVersion === session.ver);
  }
  return (await checkAdminSession(session, true)).ok;
}
