/**
 * Admin self-service account changes.
 *
 * Every sensitive action re-checks the current password AND a current
 * authenticator code (or a one-time recovery code). Phone numbers are login
 * names only - there is no SMS verification step.
 */
import { getRepositories } from "@/lib/adapters";
import { hashPassword, verifyPassword } from "@/lib/auth/credentials";
import { passwordStrengthIssues } from "@/lib/auth/password-strength";
import { hashRecoveryCode, normaliseRecoveryCode } from "@/lib/auth/recovery";
import { verifyTotp } from "@/lib/auth/totp";
import { openTotpSecret } from "@/lib/security/crypto";
import { generateRecoveryCodes, type SetupIo } from "@/lib/admin/setup";
import type { AdminUser, ApiErr, ApiResult } from "@/types";

function fail(code: string, message: string, fields?: Record<string, string>): ApiErr {
  return { ok: false, error: { code, message, ...(fields ? { fields } : {}) } };
}

/** Digits-only Indian mobile, or null. */
export function normaliseAdminPhone(raw: string): string | null {
  const digits = raw.replace(/\D/g, "").slice(-10);
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}

/** True when another admin or any staff account already uses this number. */
export async function phoneInUse(phone: string, excludeAdminId?: string): Promise<boolean> {
  const repos = getRepositories();
  const admins = await repos.listAdmins();
  if (admins.some((admin) => admin.phone === phone && admin.id !== excludeAdminId)) return true;
  return Boolean(await repos.getEmployeeByPhone(phone));
}

/**
 * Current password + TOTP/recovery code. A recovery code is consumed
 * atomically, so it cannot be replayed by two concurrent requests.
 */
async function verifyFactors(
  admin: AdminUser,
  currentPassword: string,
  code: string,
): Promise<ApiErr | null> {
  if (!verifyPassword(currentPassword, admin.passwordHash)) {
    return fail("invalid_credentials", "Current password is incorrect.", {
      currentPassword: "Incorrect password.",
    });
  }
  const submitted = code.trim();
  const totpSecret = openTotpSecret(admin.totpSecret);
  let verified = false;
  if (totpSecret && /^\d{6}$/.test(submitted)) {
    verified = verifyTotp(totpSecret, submitted, { window: 1 });
  }
  if (!verified) {
    const recovery = normaliseRecoveryCode(submitted);
    if (recovery) {
      verified = await getRepositories().consumeAdminRecoveryCode(
        admin.id,
        hashRecoveryCode(recovery),
      );
    }
  }
  if (!verified) {
    return fail("invalid_code", "Enter a current authenticator code or a recovery code.", {
      code: "Invalid or expired code.",
    });
  }
  return null;
}

export async function changeAdminPhone(input: {
  adminId: string;
  currentPassword: string;
  code: string;
  newPhone: string;
  ip: string | null;
}): Promise<ApiResult<{ admin: AdminUser }>> {
  const repos = getRepositories();
  const admin = await repos.getAdmin(input.adminId);
  if (!admin) return fail("not_found", "Admin account not found.");
  const authError = await verifyFactors(admin, input.currentPassword, input.code);
  if (authError) return authError;

  const phone = normaliseAdminPhone(input.newPhone);
  if (!phone) {
    return fail("invalid_phone", "Enter a 10-digit Indian mobile number starting with 6-9.", {
      newPhone: "Invalid mobile number.",
    });
  }
  if (phone === admin.phone) {
    return fail("invalid_phone", "That is already your login number.", {
      newPhone: "Enter a different number.",
    });
  }
  if (await phoneInUse(phone, admin.id)) {
    return fail("phone_in_use", "That number is already used by an admin or staff account.", {
      newPhone: "This number is already in use.",
    });
  }

  // Bumping sessionVersion signs out every other browser. The caller may
  // reissue a cookie for the current session.
  const updated = await repos.updateAdmin(admin.id, {
    phone,
    sessionVersion: admin.sessionVersion + 1,
  });
  if (!updated) return fail("not_found", "Admin account not found.");
  await repos.appendAudit({
    actorId: admin.id,
    actorRole: "admin",
    action: "admin_phone_changed",
    targetType: "admin",
    targetId: admin.id,
    detail: "Admin login phone changed from the account page.",
    ip: input.ip,
  });
  return { ok: true, data: { admin: updated } };
}

export async function changeAdminPassword(input: {
  adminId: string;
  currentPassword: string;
  code: string;
  newPassword: string;
  confirmPassword: string;
  ip: string | null;
}): Promise<ApiResult<{ admin: AdminUser }>> {
  const repos = getRepositories();
  const admin = await repos.getAdmin(input.adminId);
  if (!admin) return fail("not_found", "Admin account not found.");
  const authError = await verifyFactors(admin, input.currentPassword, input.code);
  if (authError) return authError;

  if (input.newPassword !== input.confirmPassword) {
    return fail("invalid_input", "The new passwords do not match.", {
      confirmPassword: "Does not match.",
    });
  }
  const issues = passwordStrengthIssues(input.newPassword);
  if (issues.length > 0) {
    return fail("weak_password", issues[0]!, { newPassword: issues[0]! });
  }
  if (verifyPassword(input.newPassword, admin.passwordHash)) {
    return fail("weak_password", "Choose a password you have not used here.", {
      newPassword: "Same as the current password.",
    });
  }

  const updated = await repos.updateAdmin(admin.id, {
    passwordHash: hashPassword(input.newPassword),
    sessionVersion: admin.sessionVersion + 1,
  });
  if (!updated) return fail("not_found", "Admin account not found.");
  await repos.appendAudit({
    actorId: admin.id,
    actorRole: "admin",
    action: "admin_password_changed",
    targetType: "admin",
    targetId: admin.id,
    detail: "Admin password changed from the account page.",
    ip: input.ip,
  });
  return { ok: true, data: { admin: updated } };
}

export async function regenerateAdminRecoveryCodes(input: {
  adminId: string;
  currentPassword: string;
  code: string;
  ip: string | null;
}): Promise<ApiResult<{ recoveryCodes: string[] }>> {
  const repos = getRepositories();
  const admin = await repos.getAdmin(input.adminId);
  if (!admin) return fail("not_found", "Admin account not found.");
  const authError = await verifyFactors(admin, input.currentPassword, input.code);
  if (authError) return authError;

  const recoveryCodes = generateRecoveryCodes();
  const updated = await repos.updateAdmin(admin.id, {
    recoveryCodeHashes: recoveryCodes.map(hashRecoveryCode),
  });
  if (!updated) return fail("not_found", "Admin account not found.");
  await repos.appendAudit({
    actorId: admin.id,
    actorRole: "admin",
    action: "admin_recovery_regenerated",
    targetType: "admin",
    targetId: admin.id,
    detail: "Admin recovery codes regenerated from the account page.",
    ip: input.ip,
  });
  return { ok: true, data: { recoveryCodes } };
}

/** Terminal workflow behind `npm run admin:change-phone`. */
export async function runAdminChangePhone(io: SetupIo): Promise<ApiResult<{ phone: string }>> {
  const repos = getRepositories();
  const admins = await repos.listAdmins();
  if (admins.length === 0) return fail("not_found", "No admin exists. Run `npm run admin:setup` first.");

  const fallback = admins.length === 1 ? admins[0]?.phone : undefined;
  const currentPhone = normaliseAdminPhone(
    (await io.ask(`Current admin phone${fallback ? ` [${fallback}]` : ""}: `)) || fallback || "",
  );
  const admin = admins.find((candidate) => candidate.phone === currentPhone);
  if (!admin) return fail("invalid_phone", "No admin account with that phone number.");

  const currentPassword = await io.askHidden("Current password (hidden): ");
  const code = await io.ask("Current authenticator code or recovery code: ");
  const newPhone = normaliseAdminPhone(await io.ask("New 10-digit mobile number: "));
  if (!newPhone) return fail("invalid_phone", "Enter a 10-digit Indian mobile number starting with 6-9.");

  const result = await changeAdminPhone({
    adminId: admin.id,
    currentPassword,
    code,
    newPhone,
    ip: null,
  });
  if (!result.ok) return result;
  io.print(`Admin login phone changed to ${result.data.admin.phone}. Other sessions signed out.`);
  return { ok: true, data: { phone: result.data.admin.phone } };
}
