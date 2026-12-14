import type { AdminSession } from "@/types";

/**
 * Admin sessions have two clocks:
 *  - the signed cookie's hard 12-hour expiry (SESSION_TTL_MS), and
 *  - this sliding 30-minute idle window, so an unattended admin tab cannot
 *    keep a session alive indefinitely.
 *
 * The policy is pure so it can be tested without cookies or a database.
 */
export const ADMIN_IDLE_TIMEOUT_MINUTES = 30;
export const ADMIN_IDLE_TIMEOUT_MS = ADMIN_IDLE_TIMEOUT_MINUTES * 60 * 1000;

/** Do not write lastSeenAt on every single request; once a minute is enough. */
export const ADMIN_SESSION_TOUCH_MS = 60 * 1000;

export type AdminSessionState = "active" | "revoked" | "expired" | "idle";

export function adminSessionState(
  session: Pick<AdminSession, "expiresAt" | "lastSeenAt" | "revokedAt">,
  nowMs = Date.now(),
): AdminSessionState {
  if (session.revokedAt) return "revoked";
  const expiresAt = Date.parse(session.expiresAt);
  if (!Number.isFinite(expiresAt) || expiresAt <= nowMs) return "expired";
  const lastSeenAt = Date.parse(session.lastSeenAt);
  if (!Number.isFinite(lastSeenAt) || nowMs - lastSeenAt >= ADMIN_IDLE_TIMEOUT_MS) return "idle";
  return "active";
}

export function shouldTouchAdminSession(
  session: Pick<AdminSession, "lastSeenAt">,
  nowMs = Date.now(),
): boolean {
  const lastSeenAt = Date.parse(session.lastSeenAt);
  return !Number.isFinite(lastSeenAt) || nowMs - lastSeenAt >= ADMIN_SESSION_TOUCH_MS;
}
