import { NextResponse } from "next/server";
import { getRepositories } from "@/lib/adapters";
import { regenerateAdminRecoveryCodes } from "@/lib/admin/account";
import {
  adminSessionState,
  ADMIN_IDLE_TIMEOUT_MINUTES,
} from "@/lib/auth/admin-session-policy";
import { requireAuth } from "@/lib/auth/guard";
import { clientIp, rateLimit } from "@/lib/security/rate-limit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" };

const STATUS_BY_CODE: Record<string, number> = {
  invalid_credentials: 401,
  invalid_code: 401,
  invalid_input: 400,
  not_found: 404,
};

function limited(retryAfterSeconds: number) {
  return NextResponse.json(
    { ok: false, error: { code: "rate_limited", message: "Too many attempts. Wait a minute." } },
    { status: 429, headers: { ...NO_STORE, "Retry-After": String(retryAfterSeconds) } },
  );
}

/** Safe session summary for the Security tab. Never returns token material. */
export async function GET() {
  const guard = await requireAuth("admin");
  if (guard.error) return guard.error;

  const repos = getRepositories();
  const admin = await repos.getAdmin(guard.session.sub);
  if (!admin) {
    return NextResponse.json(
      { ok: false, error: { code: "not_found", message: "Admin account not found." } },
      { status: 404, headers: NO_STORE },
    );
  }

  const now = Date.now();
  const sessions = (await repos.listAdminSessions(admin.id))
    .filter((session) => Date.parse(session.expiresAt) > now - 7 * 24 * 60 * 60 * 1000)
    .slice(0, 30)
    .map((session) => ({
      id: session.id,
      createdAt: session.createdAt,
      lastSeenAt: session.lastSeenAt,
      expiresAt: session.expiresAt,
      revokedAt: session.revokedAt,
      ip: session.ip,
      userAgent: session.userAgent,
      state: adminSessionState(session, now),
      current: session.id === guard.session.sid,
    }));

  return NextResponse.json(
    {
      ok: true,
      data: {
        twoFactorEnabled: admin.totpEnabled,
        recoveryCodesLeft: admin.recoveryCodeHashes.length,
        idleTimeoutMinutes: ADMIN_IDLE_TIMEOUT_MINUTES,
        currentSessionId: guard.session.sid ?? null,
        sessions,
      },
    },
    { headers: NO_STORE },
  );
}

export async function POST(request: Request) {
  const ip = clientIp(request);
  const ipLimit = await rateLimit(`admin-security-ip:${ip}`, 30, 60_000);
  if (!ipLimit.allowed) return limited(ipLimit.retryAfterSeconds);

  const guard = await requireAuth("admin");
  if (guard.error) return guard.error;

  const adminLimit = await rateLimit(`admin-security:${guard.session.sub}`, 10, 60_000);
  if (!adminLimit.allowed) return limited(adminLimit.retryAfterSeconds);

  const body = (await request.json().catch(() => null)) as
    | {
        action?: unknown;
        sessionId?: unknown;
        currentPassword?: unknown;
        code?: unknown;
      }
    | null;
  const action = typeof body?.action === "string" ? body.action : "";
  const adminId = guard.session.sub;
  const repos = getRepositories();

  if (action === "revoke_session" || action === "revoke_others") {
    const currentId = guard.session.sid ?? null;
    if (action === "revoke_session") {
      const sessionId = typeof body?.sessionId === "string" ? body.sessionId : "";
      if (!sessionId) {
        return NextResponse.json(
          { ok: false, error: { code: "invalid_input", message: "Choose a session to revoke." } },
          { status: 400, headers: NO_STORE },
        );
      }
      if (sessionId === currentId) {
        return NextResponse.json(
          {
            ok: false,
            error: { code: "invalid_input", message: "Use Sign out to end the current session." },
          },
          { status: 400, headers: NO_STORE },
        );
      }
      const record = await repos.getAdminSession(sessionId);
      if (!record || record.adminId !== adminId) {
        return NextResponse.json(
          { ok: false, error: { code: "not_found", message: "That session no longer exists." } },
          { status: 404, headers: NO_STORE },
        );
      }
      const revoked = await repos.revokeAdminSession(sessionId, adminId);
      if (revoked) {
        await repos.appendAudit({
          actorId: adminId,
          actorRole: "admin",
          action: "admin_session_revoked",
          targetType: "admin_session",
          targetId: sessionId,
          detail: record.ip ?? undefined,
          ip,
        });
      }
      return NextResponse.json(
        { ok: true, data: { revoked: revoked ? 1 : 0 } },
        { headers: NO_STORE },
      );
    }

    const revoked = await repos.revokeOtherAdminSessions(adminId, currentId);
    if (revoked > 0) {
      await repos.appendAudit({
        actorId: adminId,
        actorRole: "admin",
        action: "admin_sessions_revoked",
        targetType: "admin",
        targetId: adminId,
        detail: `${revoked} other session${revoked === 1 ? "" : "s"}`,
        ip,
      });
    }
    return NextResponse.json({ ok: true, data: { revoked } }, { headers: NO_STORE });
  }

  if (action === "regenerate_recovery") {
    const result = await regenerateAdminRecoveryCodes({
      adminId,
      currentPassword:
        typeof body?.currentPassword === "string" ? body.currentPassword : "",
      code: typeof body?.code === "string" ? body.code : "",
      ip,
    });
    if (!result.ok) {
      return NextResponse.json(result, {
        status: STATUS_BY_CODE[result.error.code] ?? 400,
        headers: NO_STORE,
      });
    }
    return NextResponse.json(result, { headers: NO_STORE });
  }

  return NextResponse.json(
    { ok: false, error: { code: "invalid_input", message: "Unknown security action." } },
    { status: 400, headers: NO_STORE },
  );
}
