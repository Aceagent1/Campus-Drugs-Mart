import { NextResponse } from "next/server";
import { getRepositories } from "@/lib/adapters";
import {
  changeAdminPassword,
  changeAdminPhone,
  regenerateAdminRecoveryCodes,
} from "@/lib/admin/account";
import { requireAuth } from "@/lib/auth/guard";
import { createSession, setSessionCookie } from "@/lib/auth/session";
import { clientIp, rateLimit } from "@/lib/security/rate-limit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" };

const STATUS_BY_CODE: Record<string, number> = {
  invalid_credentials: 401,
  invalid_code: 401,
  invalid_phone: 400,
  invalid_input: 400,
  weak_password: 400,
  phone_in_use: 409,
  not_found: 404,
};

function limited(retryAfterSeconds: number) {
  return NextResponse.json(
    { ok: false, error: { code: "rate_limited", message: "Too many attempts. Wait a minute." } },
    { status: 429, headers: { ...NO_STORE, "Retry-After": String(retryAfterSeconds) } },
  );
}

/** Safe account summary for the "My account" page. */
export async function GET() {
  const guard = await requireAuth("admin");
  if (guard.error) return guard.error;
  const admin = await getRepositories().getAdmin(guard.session.sub);
  if (!admin) {
    return NextResponse.json(
      { ok: false, error: { code: "not_found", message: "Admin account not found." } },
      { status: 404, headers: NO_STORE },
    );
  }
  return NextResponse.json(
    {
      ok: true,
      data: {
        phone: admin.phone,
        totpEnabled: admin.totpEnabled,
        recoveryCodesLeft: admin.recoveryCodeHashes.length,
      },
    },
    { headers: NO_STORE },
  );
}

/**
 * One endpoint for the three sensitive account actions. Every action requires
 * the current password plus a current authenticator/recovery code, and is
 * rate-limited per IP and per admin.
 */
export async function POST(request: Request) {
  const ip = clientIp(request);
  const ipLimit = await rateLimit(`admin-account-ip:${ip}`, 10, 60_000);
  if (!ipLimit.allowed) return limited(ipLimit.retryAfterSeconds);

  const guard = await requireAuth("admin");
  if (guard.error) return guard.error;

  const adminLimit = await rateLimit(`admin-account:${guard.session.sub}`, 5, 60_000);
  if (!adminLimit.allowed) return limited(adminLimit.retryAfterSeconds);

  const body = (await request.json().catch(() => null)) as
    | {
        action?: unknown;
        currentPassword?: unknown;
        code?: unknown;
        newPhone?: unknown;
        newPassword?: unknown;
        confirmPassword?: unknown;
      }
    | null;

  const action = typeof body?.action === "string" ? body.action : "";
  const currentPassword = typeof body?.currentPassword === "string" ? body.currentPassword : "";
  const code = typeof body?.code === "string" ? body.code : "";
  const adminId = guard.session.sub;

  if (action === "change_phone") {
    const result = await changeAdminPhone({
      adminId,
      currentPassword,
      code,
      newPhone: typeof body?.newPhone === "string" ? body.newPhone : "",
      ip,
    });
    if (!result.ok) {
      return NextResponse.json(result, {
        status: STATUS_BY_CODE[result.error.code] ?? 400,
        headers: NO_STORE,
      });
    }
    await setSessionCookie(
      createSession({
        sub: result.data.admin.id,
        role: "admin",
        name: result.data.admin.name,
        ver: result.data.admin.sessionVersion,
        sid: guard.session.sid,
      }),
    );
    if (guard.session.sid) {
      await getRepositories().revokeOtherAdminSessions(adminId, guard.session.sid);
    }
    return NextResponse.json(
      { ok: true, data: { phone: result.data.admin.phone } },
      { headers: NO_STORE },
    );
  }

  if (action === "change_password") {
    const result = await changeAdminPassword({
      adminId,
      currentPassword,
      code,
      newPassword: typeof body?.newPassword === "string" ? body.newPassword : "",
      confirmPassword: typeof body?.confirmPassword === "string" ? body.confirmPassword : "",
      ip,
    });
    if (!result.ok) {
      return NextResponse.json(result, {
        status: STATUS_BY_CODE[result.error.code] ?? 400,
        headers: NO_STORE,
      });
    }
    await setSessionCookie(
      createSession({
        sub: result.data.admin.id,
        role: "admin",
        name: result.data.admin.name,
        ver: result.data.admin.sessionVersion,
        sid: guard.session.sid,
      }),
    );
    if (guard.session.sid) {
      await getRepositories().revokeOtherAdminSessions(adminId, guard.session.sid);
    }
    return NextResponse.json({ ok: true, data: { changed: true } }, { headers: NO_STORE });
  }

  if (action === "regenerate_recovery") {
    const result = await regenerateAdminRecoveryCodes({ adminId, currentPassword, code, ip });
    if (!result.ok) {
      return NextResponse.json(result, {
        status: STATUS_BY_CODE[result.error.code] ?? 400,
        headers: NO_STORE,
      });
    }
    return NextResponse.json(result, { headers: NO_STORE });
  }

  return NextResponse.json(
    { ok: false, error: { code: "invalid_input", message: "Unknown account action." } },
    { status: 400, headers: NO_STORE },
  );
}
