import { getRepositories } from "@/lib/adapters";
import { omit } from "@/lib/omit";
import { verifyPassword, verifyPin } from "@/lib/auth/credentials";
import { createSession, type Session } from "@/lib/auth/session";
import { issueAdminSession, notifyNewAdminLogin } from "@/lib/auth/admin-sessions";
import { verifyTotp } from "@/lib/auth/totp";
import { makeId } from "@/lib/domain/refs";
import { hashRecoveryCode, normaliseRecoveryCode } from "@/lib/auth/recovery";
import { openTotpSecret } from "@/lib/security/crypto";
import type { ApiErr, ApiResult, Employee, PublicEmployee } from "@/types";

const MAX_ATTEMPTS = 5;
const LOCK_MS = 15 * 60 * 1000;

function fail(code: string, message: string): ApiErr {
  return { ok: false, error: { code, message } };
}

function locked(until: string | null): boolean {
  return Boolean(until && Date.parse(until) > Date.now());
}

/** An expired lock resets the counter, otherwise one wrong try re-locks forever. */
function effectiveAttempts(row: { failedAttempts: number; lockedUntil: string | null }): number {
  if (!locked(row.lockedUntil) && row.failedAttempts >= MAX_ATTEMPTS) return 0;
  return row.failedAttempts;
}

export function publicEmployee(employee: Employee): PublicEmployee {
  return omit(employee, ["pinHash"]);
}

export async function staffLogin(
  phone: string,
  pin: string,
  ip: string | null,
): Promise<ApiResult<{ session: Session }>> {
  const repos = getRepositories();
  const digits = phone.replace(/\D/g, "").slice(-10);
  if (!/^[6-9]\d{9}$/.test(digits)) {
    return fail("invalid_phone", "Enter the 10-digit mobile number registered with the shop.");
  }
  if (!/^\d{6}$/.test(pin)) return fail("invalid_pin", "PIN must be exactly 6 digits.");

  const employee = await repos.getEmployeeByPhone(digits);
  if (!employee || !employee.active) {
    return fail("invalid_credentials", "These staff credentials are not active.");
  }
  if (locked(employee.lockedUntil)) {
    return fail("account_locked", "Too many failed attempts. Try again in 15 minutes.");
  }

  if (!verifyPin(pin, employee.pinHash)) {
    const attempts = effectiveAttempts(employee) + 1;
    await repos.updateLoginState("staff", employee.id, {
      failedAttempts: attempts,
      lockedUntil: attempts >= MAX_ATTEMPTS ? new Date(Date.now() + LOCK_MS).toISOString() : null,
    });
    await repos.appendAudit({
      actorId: employee.id,
      actorRole: "staff",
      action: "login_failed",
      targetType: "employee",
      targetId: employee.id,
      ip,
    });
    return fail("invalid_credentials", "Incorrect PIN.");
  }

  await repos.updateLoginState("staff", employee.id, {
    failedAttempts: 0,
    lockedUntil: null,
    lastLoginAt: new Date().toISOString(),
  });
  await repos.appendAudit({
    actorId: employee.id,
    actorRole: "staff",
    action: "login",
    targetType: "employee",
    targetId: employee.id,
    ip,
  });

  return {
    ok: true,
    data: {
      session: createSession({
        sub: employee.id, role: "staff", name: employee.name, ver: employee.sessionVersion,
      }),
    },
  };
}

/**
 * Admin sign-in, step 1: registered phone + password. On success a short-lived
 * challenge is stored. No OTP is generated and no SMS is sent: step 2 checks
 * the admin's authenticator TOTP or a one-time recovery code.
 */
export async function adminLoginStart(
  phone: string,
  password: string,
  ip: string | null,
): Promise<ApiResult<{ challengeId: string; expiresAt: string }>> {
  const repos = getRepositories();
  const digits = phone.replace(/\D/g, "").slice(-10);
  if (!/^[6-9]\d{9}$/.test(digits)) {
    return fail("invalid_phone", "Enter the registered 10-digit mobile number.");
  }
  if (!password) return fail("invalid_input", "Enter your password.");

  const admin = await repos.getAdminByPhone(digits);
  if (!admin) return fail("invalid_credentials", "Incorrect phone number or password.");
  if (locked(admin.lockedUntil)) {
    return fail("account_locked", "Too many failed attempts. Try again in 15 minutes.");
  }

  if (!verifyPassword(password, admin.passwordHash)) {
    const attempts = effectiveAttempts(admin) + 1;
    await repos.updateLoginState("admin", admin.id, {
      failedAttempts: attempts,
      lockedUntil: attempts >= MAX_ATTEMPTS ? new Date(Date.now() + LOCK_MS).toISOString() : null,
    });
    await repos.appendAudit({
      actorId: admin.id,
      actorRole: "admin",
      action: "login_failed",
      targetType: "admin",
      targetId: admin.id,
      ip,
    });
    return fail("invalid_credentials", "Incorrect phone number or password.");
  }

  const challenge = await repos.createAdminChallenge({
    id: makeId("chal"),
    phone: digits,
    expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
  });

  return {
    ok: true,
    data: { challengeId: challenge.id, expiresAt: challenge.expiresAt },
  };
}

/**
 * Admin sign-in, step 2: verify the current 6-digit authenticator code, or a
 * one-time recovery code, then issue a session. Recovery codes are consumed
 * atomically and stored only as hashes.
 */
export async function adminLoginVerify(
  challengeId: string,
  code: string,
  ip: string | null,
  userAgent: string | null = null,
): Promise<ApiResult<{ session: Session }>> {
  const repos = getRepositories();
  const challenge = await repos.getAdminChallenge(challengeId);
  if (!challenge) return fail("invalid_challenge", "That sign-in request no longer exists. Start again.");
  if (Date.parse(challenge.expiresAt) <= Date.now()) {
    return fail("otp_expired", "The code expired. Please sign in again.");
  }
  if (challenge.attempts >= MAX_ATTEMPTS) {
    return fail("otp_locked", "Too many wrong codes. Please sign in again.");
  }

  const admin = await repos.getAdminByPhone(challenge.phone);
  if (!admin) return fail("invalid_challenge", "Account not found. Start again.");
  const totpSecret = openTotpSecret(admin.totpSecret);
  if (!admin.totpEnabled || !totpSecret) {
    // Fail closed: never fall back to SMS or a demo code when the second
    // factor has not been configured.
    return fail(
      "authenticator_not_configured",
      "Authenticator not configured. Ask the shop owner to set up an authenticator app.",
    );
  }

  const submitted = code.trim();
  let verified = false;
  if (/^\d{6}$/.test(submitted)) {
    verified = verifyTotp(totpSecret, submitted, { window: 1 });
  }
  if (!verified) {
    const recovery = normaliseRecoveryCode(submitted);
    if (recovery) {
      verified = await repos.consumeAdminRecoveryCode(admin.id, hashRecoveryCode(recovery));
    }
  }

  if (!verified) {
    // Atomic check + increment: concurrent wrong codes can never exceed the
    // cap, and a wrong code after the cap does not increment further.
    const outcome = await repos.incrementAdminChallengeAttempts(challengeId, MAX_ATTEMPTS);
    await repos.appendAudit({
      actorId: admin.id,
      actorRole: "admin",
      action: "otp_failed",
      targetType: "admin",
      targetId: admin.id,
      ip,
    });
    if (!outcome || !outcome.allowed) {
      return fail("otp_locked", "Too many wrong codes. Please sign in again.");
    }
    return fail("invalid_code", "Incorrect authenticator or recovery code.");
  }

  await repos.updateAdminChallenge(challengeId, { expiresAt: new Date(0).toISOString() });
  await repos.updateLoginState("admin", admin.id, {
    failedAttempts: 0,
    lockedUntil: null,
    lastLoginAt: new Date().toISOString(),
  });
  await repos.appendAudit({
    actorId: admin.id,
    actorRole: "admin",
    action: "login",
    targetType: "admin",
    targetId: admin.id,
    ip,
  });

  const session = await issueAdminSession(admin, { ip, userAgent });
  await notifyNewAdminLogin(admin, session, { ip, userAgent });

  return {
    ok: true,
    data: { session },
  };
}
