import { getRepositories } from "@/lib/adapters";
import { sendAdminPush } from "@/lib/notifications/web-push";
import { makeId } from "@/lib/domain/refs";
import type { AdminUser } from "@/types";
import { createSession, SESSION_TTL_MS, type Session } from "./session";

export interface AdminSessionMeta {
  ip: string | null;
  userAgent: string | null;
}

function clean(value: string | null | undefined, max: number): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed.slice(0, max) : null;
}

/**
 * Creates the server-side record first, then returns the signed cookie value.
 * If the write fails the admin never gets a token that the guard cannot find.
 */
export async function issueAdminSession(
  admin: AdminUser,
  meta: AdminSessionMeta,
  nowMs = Date.now(),
): Promise<Session> {
  const id = makeId("asess");
  const now = new Date(nowMs).toISOString();
  await getRepositories().createAdminSession({
    id,
    adminId: admin.id,
    createdAt: now,
    lastSeenAt: now,
    expiresAt: new Date(nowMs + SESSION_TTL_MS).toISOString(),
    revokedAt: null,
    ip: clean(meta.ip, 64),
    userAgent: clean(meta.userAgent, 300),
  });
  return createSession(
    {
      sub: admin.id,
      role: "admin",
      name: admin.name,
      ver: admin.sessionVersion,
      sid: id,
    },
    nowMs,
  );
}

/**
 * Owner alert on every successful admin sign-in. Push is best-effort: login
 * must still work when no device is subscribed or VAPID is not configured.
 * The push payload never contains the password, TOTP secret or recovery codes.
 */
export async function notifyNewAdminLogin(
  admin: Pick<AdminUser, "name">,
  session: Session,
  meta: AdminSessionMeta,
): Promise<void> {
  try {
    const time = new Date().toLocaleString("en-IN", {
      timeZone: "Asia/Kolkata",
      dateStyle: "medium",
      timeStyle: "short",
    });
    const from = meta.ip ? ` from ${meta.ip}` : "";
    await sendAdminPush({
      title: "New admin sign-in",
      body: `${admin.name} signed in at ${time} IST${from}. If this wasn't you, open Security and revoke the session.`,
      url: "/hub/admin",
      tag: "admin-login",
      dedupeKey: `web_push:admin-login:${session.sid ?? session.exp}`,
    });
  } catch (error) {
    console.error("[auth] admin login alert failed", error);
  }
}
