import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { getRepositories } from "@/lib/adapters";
import { hashPassword } from "@/lib/auth/credentials";
import { passwordStrengthIssues } from "@/lib/auth/password-strength";
import { hashRecoveryCode } from "@/lib/auth/recovery";
import { generateTotpSecret, totpUri } from "@/lib/auth/totp";
import { generateRecoveryCodes } from "@/lib/admin/setup";
import { makeId } from "@/lib/domain/refs";
import { clientIp, rateLimit } from "@/lib/security/rate-limit";
import type { AdminUser } from "@/types";

export const dynamic = "force-dynamic";

/**
 * One-time website admin setup.
 *
 * Enforcement is entirely server-side:
 *  - the caller must present ADMIN_SETUP_CODE (server env only, never in
 *    client code), compared in constant time;
 *  - creation goes through the adapter's atomic createAdminIfNone, so at
 *    most one admin can ever be created this way — after that every caller,
 *    correct code or not, gets 409;
 *  - attempts are rate-limited per IP.
 *
 * The page at /hub/admin/setup is not linked from anywhere public; reaching
 * it only shows the form. The returned authenticator secret and recovery
 * codes are shown exactly once, in this response.
 */

function json(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

function configuredSetupCode(): string {
  return (process.env.ADMIN_SETUP_CODE ?? "").trim();
}

function codesMatch(a: string, b: string): boolean {
  // Hash both sides first so timingSafeEqual always sees equal lengths.
  const da = createHash("sha256").update(a).digest();
  const db = createHash("sha256").update(b).digest();
  return timingSafeEqual(da, db);
}

export async function GET() {
  const repos = getRepositories();
  const [admins] = await Promise.all([repos.listAdmins()]);
  return json({
    ok: true,
    data: {
      setupAvailable: admins.length === 0 && configuredSetupCode().length >= 16,
    },
  });
}

export async function POST(request: Request) {
  const expectedCode = configuredSetupCode();
  if (expectedCode.length < 16) {
    return json(
      { ok: false, error: { code: "setup_disabled", message: "Admin setup is not enabled on this server." } },
      503,
    );
  }

  const limit = await rateLimit(`admin-setup:${clientIp(request)}`, 5, 600_000);
  if (!limit.allowed) {
    return json(
      { ok: false, error: { code: "rate_limited", message: "Too many setup attempts. Please wait and try again." } },
      429,
    );
  }

  let body: { setupCode?: unknown; phone?: unknown; password?: unknown } = {};
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return json({ ok: false, error: { code: "invalid_input", message: "Send the setup code, phone number and password." } }, 400);
  }

  const setupCode = typeof body.setupCode === "string" ? body.setupCode : "";
  if (!setupCode || !codesMatch(setupCode, expectedCode)) {
    return json({ ok: false, error: { code: "bad_setup_code", message: "That setup code is not correct." } }, 403);
  }

  const phone = typeof body.phone === "string" ? body.phone.replace(/\D/g, "").slice(-10) : "";
  if (!/^[6-9]\d{9}$/.test(phone)) {
    return json(
      { ok: false, error: { code: "invalid_phone", message: "Enter a 10-digit Indian mobile number starting with 6, 7, 8 or 9." } },
      400,
    );
  }

  const password = typeof body.password === "string" ? body.password : "";
  const issues = passwordStrengthIssues(password);
  if (issues.length > 0) {
    return json({ ok: false, error: { code: "weak_password", message: issues[0] } }, 400);
  }

  const repos = getRepositories();
  if ((await repos.listAdmins()).length > 0) {
    return json(
      { ok: false, error: { code: "already_setup", message: "An admin account already exists. Setup is finished." } },
      409,
    );
  }

  const secret = generateTotpSecret();
  const recoveryCodes = generateRecoveryCodes();
  const now = new Date().toISOString();
  const admin: AdminUser = {
    id: makeId("adm"),
    email: "admin@campusdrugsmart.local",
    name: "Shop owner",
    phone,
    passwordHash: hashPassword(password),
    totpSecret: secret,
    totpEnabled: true,
    recoveryCodeHashes: recoveryCodes.map(hashRecoveryCode),
    failedAttempts: 0,
    lockedUntil: null,
    lastLoginAt: null,
    sessionVersion: 0,
    createdAt: now,
  };

  // Atomic create-if-none inside the adapter write lock / version CAS:
  // exactly one caller can ever win, even with the correct code replayed.
  const created = await repos.createAdminIfNone(admin);
  if (!created) {
    return json(
      { ok: false, error: { code: "already_setup", message: "An admin account already exists. Setup is finished." } },
      409,
    );
  }

  await repos
    .appendAudit({
      actorId: created.id,
      actorRole: "admin",
      action: "admin_setup",
      targetType: "admin",
      targetId: created.id,
      detail: "First admin created through one-time website setup.",
      ip: clientIp(request),
    })
    .catch(() => undefined);

  return json({
    ok: true,
    data: {
      phone,
      totpSecret: secret,
      otpauthUri: totpUri(secret, phone),
      recoveryCodes,
    },
  });
}
