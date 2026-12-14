/**
 * Terminal-only admin bootstrap and recovery.
 *
 * The CLI in `scripts/admin-setup.ts` / `scripts/reset-admin.ts` supplies the
 * prompts, hidden password input and terminal QR rendering. This module holds
 * the testable workflow so the dangerous parts (one-time creation, TOTP
 * confirmation, recovery-code hashing) are covered by unit tests.
 */
import { randomInt } from "node:crypto";
import { getRepositories } from "@/lib/adapters";
import { hashPassword } from "@/lib/auth/credentials";
import { passwordStrengthIssues } from "@/lib/auth/password-strength";
import { hashRecoveryCode } from "@/lib/auth/recovery";
import { generateTotpSecret, totpUri, verifyTotp } from "@/lib/auth/totp";
import { makeId } from "@/lib/domain/refs";
import type { AdminUser } from "@/types";

export { passwordStrengthIssues } from "@/lib/auth/password-strength";

export const RECOVERY_CODE_COUNT = 10;
export const DEFAULT_ADMIN_PHONE = "8485828689";
const MAX_PASSWORD_TRIES = 3;
const MAX_TOTP_TRIES = 5;
// Ambiguous characters (0/O, 1/I) are left out so a code read off paper works.
const RECOVERY_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export interface SetupIo {
  ask(question: string): Promise<string>;
  askHidden(question: string): Promise<string>;
  print(line: string): void;
  qr(uri: string): Promise<void>;
}

export type AdminSetupResult =
  | { ok: true; adminId: string; recoveryCodes: string[] }
  | { ok: false; reason: string };

export function generateRecoveryCodes(count = RECOVERY_CODE_COUNT): string[] {
  return Array.from({ length: count }, () => {
    let code = "";
    for (let i = 0; i < 8; i += 1) code += RECOVERY_ALPHABET[randomInt(RECOVERY_ALPHABET.length)];
    return `${code.slice(0, 4)}-${code.slice(4)}`;
  });
}

async function askPhone(
  io: SetupIo,
  fallback: string | undefined,
  label: string,
): Promise<string | null> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const hint = fallback ? ` [${fallback}]` : "";
    const raw = (await io.ask(`${label}${hint}: `)).trim() || fallback || "";
    const digits = raw.replace(/\D/g, "").slice(-10);
    if (/^[6-9]\d{9}$/.test(digits)) return digits;
    io.print("Enter a 10-digit Indian mobile number starting with 6, 7, 8 or 9.");
  }
  return null;
}

async function askStrongPassword(io: SetupIo): Promise<string | null> {
  for (let attempt = 0; attempt < MAX_PASSWORD_TRIES; attempt += 1) {
    const password = await io.askHidden("New admin password (hidden): ");
    const issues = passwordStrengthIssues(password);
    if (issues.length > 0) {
      io.print(issues[0]);
      continue;
    }
    const confirm = await io.askHidden("Confirm password (hidden): ");
    if (password !== confirm) {
      io.print("The passwords did not match. Try again.");
      continue;
    }
    return password;
  }
  return null;
}

async function confirmAuthenticator(io: SetupIo, secret: string): Promise<boolean> {
  for (let attempt = 0; attempt < MAX_TOTP_TRIES; attempt += 1) {
    const code = (await io.ask("Enter the 6-digit code from your authenticator app: ")).trim();
    if (verifyTotp(secret, code, { window: 1 })) return true;
    io.print(`That code did not match. ${MAX_TOTP_TRIES - attempt - 1} tries left.`);
  }
  return false;
}

function printRecoveryCodes(io: SetupIo, codes: string[]): void {
  io.print("");
  io.print("Recovery codes (shown once - store them offline, each works once):");
  for (const code of codes) io.print(`  ${code}`);
  io.print("");
}

export async function runAdminSetup(io: SetupIo): Promise<AdminSetupResult> {
  const repos = getRepositories();
  if ((await repos.listAdmins()).length > 0) {
    return {
      ok: false,
      reason: "An admin already exists. Use `npm run admin:reset` to rotate it.",
    };
  }

  io.print("Campus Drugs Mart - first admin setup");
  io.print("This creates the only admin account and shows its authenticator QR once.");
  io.print("");

  const phone = await askPhone(io, DEFAULT_ADMIN_PHONE, "Admin phone number");
  if (!phone) return { ok: false, reason: "No valid phone number entered. Nothing was created." };

  const password = await askStrongPassword(io);
  if (!password) return { ok: false, reason: "No strong password entered. Nothing was created." };

  const secret = generateTotpSecret();
  const uri = totpUri(secret, phone);
  io.print("");
  io.print("Scan this QR with Google Authenticator, Aegis, 1Password or any TOTP app:");
  await io.qr(uri);
  io.print(`Manual setup key: ${secret}`);
  io.print(`Account: Campus Drugs Mart (${phone})`);
  io.print("");

  if (!(await confirmAuthenticator(io, secret))) {
    return { ok: false, reason: "Authenticator code was not confirmed. Nothing was created." };
  }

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

  // Atomic: a second setup process cannot create another admin.
  const created = await repos.createAdminIfNone(admin);
  if (!created) {
    return { ok: false, reason: "Another process created an admin first. Use `npm run admin:reset`." };
  }
  await repos.appendAudit({
    actorId: created.id,
    actorRole: "admin",
    action: "admin_setup",
    targetType: "admin",
    targetId: created.id,
    detail: "First admin created from the terminal setup command.",
    ip: null,
  });

  io.print(`Admin ${phone} created.`);
  printRecoveryCodes(io, recoveryCodes);
  return { ok: true, adminId: created.id, recoveryCodes };
}

export async function runAdminReset(io: SetupIo): Promise<AdminSetupResult> {
  const repos = getRepositories();
  const admins = await repos.listAdmins();
  if (admins.length === 0) {
    return { ok: false, reason: "No admin exists. Run `npm run admin:setup` first." };
  }

  io.print("Campus Drugs Mart - admin reset");
  io.print("This rotates the password, authenticator secret and recovery codes.");
  io.print("");

  const fallback = admins.length === 1 ? admins[0]?.phone : undefined;
  const phone = await askPhone(io, fallback, "Admin phone number");
  if (!phone) return { ok: false, reason: "No valid phone number entered. Nothing was changed." };
  const admin = admins.find((candidate) => candidate.phone === phone);
  if (!admin) {
    return {
      ok: false,
      reason: `No admin with phone ${phone}. Existing: ${admins.map((a) => a.phone).join(", ")}.`,
    };
  }

  const password = await askStrongPassword(io);
  if (!password) return { ok: false, reason: "No strong password entered. Nothing was changed." };

  const secret = generateTotpSecret();
  const uri = totpUri(secret, phone);
  io.print("");
  io.print("Scan this QR with your authenticator app:");
  await io.qr(uri);
  io.print(`Manual setup key: ${secret}`);
  io.print("");

  if (!(await confirmAuthenticator(io, secret))) {
    return { ok: false, reason: "Authenticator code was not confirmed. Nothing was changed." };
  }

  const recoveryCodes = generateRecoveryCodes();
  const updated = await repos.updateAdmin(admin.id, {
    phone,
    passwordHash: hashPassword(password),
    totpSecret: secret,
    totpEnabled: true,
    recoveryCodeHashes: recoveryCodes.map(hashRecoveryCode),
    failedAttempts: 0,
    lockedUntil: null,
    // Invalidates every existing admin session.
    sessionVersion: admin.sessionVersion + 1,
  });
  if (!updated) return { ok: false, reason: "The admin could not be updated." };

  await repos.appendAudit({
    actorId: updated.id,
    actorRole: "admin",
    action: "admin_reset",
    targetType: "admin",
    targetId: updated.id,
    detail: "Admin credentials rotated from the terminal reset command.",
    ip: null,
  });

  io.print(`Admin ${phone} reset. All old sessions are invalid.`);
  printRecoveryCodes(io, recoveryCodes);
  return { ok: true, adminId: updated.id, recoveryCodes };
}
