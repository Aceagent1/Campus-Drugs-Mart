/**
 * Cryptography helpers used by the order pipeline.
 *
 * - tracking tokens: 32 random bytes, only their SHA-256 is stored. A sealed
 *   copy is kept so an idempotent retry can return the original link; the raw
 *   token is never persisted.
 * - delivery OTP: 4 digits, stored as scrypt hash (verification) + AES-GCM sealed copy
 *   (display to the tracking-token holder only). Never stored in plaintext.
 *
 * The server secret comes from OTP_PEPPER. In mock/dev mode a deterministic
 * development secret is used so the app runs with zero configuration; the app
 * prints a warning once at boot when that happens.
 */
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  randomInt,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";

let warnedAboutDevSecret = false;

export function serverSecret(): string {
  const fromEnv = process.env.OTP_PEPPER;
  if (fromEnv && fromEnv.length >= 16) return fromEnv;
  if (process.env.NODE_ENV === "production") {
    throw new Error("[security] OTP_PEPPER is not set. Refusing to run with the development secret in production.");
  }
  if (!warnedAboutDevSecret) {
    warnedAboutDevSecret = true;
    console.warn(
      "[security] OTP_PEPPER is not set - using the development secret. Set it in .env.local before going live.",
    );
  }
  return "dev-only-pepper-do-not-use-in-production";
}

export function sha256Hex(input: string): string {
  return createHash("sha256").update(input, "utf8").digest("hex");
}

/** 32 random bytes, URL-safe. 43 characters of entropy. */
export function newTrackingToken(): string {
  return randomBytes(32).toString("base64url");
}

/** Four-digit string, cryptographically random, leading zeros allowed. */
export function newOtp(): string {
  return String(randomInt(0, 10_000)).padStart(4, "0");
}

const SCRYPT_N = 16384;
const SCRYPT_r = 8;
const SCRYPT_p = 1;
const KEY_LEN = 32;

export function hashOtp(otp: string): string {
  const salt = randomBytes(16);
  const derived = scryptSync(`${otp}:${serverSecret()}`, salt, KEY_LEN, {
    N: SCRYPT_N,
    r: SCRYPT_r,
    p: SCRYPT_p,
  });
  return `scrypt$${SCRYPT_N}$${salt.toString("base64")}$${derived.toString("base64")}`;
}

export function verifyOtp(otp: string, stored: string): boolean {
  const parts = stored.split("$");
  if (parts.length !== 4 || parts[0] !== "scrypt") return false;
  const salt = Buffer.from(parts[2] ?? "", "base64");
  const expected = Buffer.from(parts[3] ?? "", "base64");
  if (salt.length === 0 || expected.length === 0) return false;
  const derived = scryptSync(`${otp}:${serverSecret()}`, salt, expected.length, {
    N: SCRYPT_N,
    r: SCRYPT_r,
    p: SCRYPT_p,
  });
  return derived.length === expected.length && timingSafeEqual(derived, expected);
}

function sealKey(): Buffer {
  return createHash("sha256").update(`${serverSecret()}:otp-seal`, "utf8").digest();
}

/**
 * A separate key for tracking-token seals, derived from the same server secret.
 * Domain separation means an OTP seal can never be replayed as a token seal.
 */
function trackingSealKey(): Buffer {
  return createHash("sha256").update(`${serverSecret()}:tracking-token-seal`, "utf8").digest();
}

function totpSealKey(): Buffer {
  return createHash("sha256").update(`${serverSecret()}:admin-totp-seal`, "utf8").digest();
}

const TOTP_SEAL_PREFIX = "sealed:v1:";

/** AES-256-GCM. Output: base64url(iv).base64url(tag).base64url(ciphertext) */
function sealWithKey(key: Buffer, plaintext: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv.toString("base64url"), tag.toString("base64url"), ciphertext.toString("base64url")].join(".");
}

function unsealWithKey(key: Buffer, sealed: string): string | null {
  const [ivPart, tagPart, dataPart] = sealed.split(".");
  if (!ivPart || !tagPart || !dataPart) return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivPart, "base64url"));
    decipher.setAuthTag(Buffer.from(tagPart, "base64url"));
    const plain = Buffer.concat([
      decipher.update(Buffer.from(dataPart, "base64url")),
      decipher.final(),
    ]);
    return plain.toString("utf8");
  } catch {
    return null;
  }
}

export function sealOtp(otp: string): string {
  return sealWithKey(sealKey(), otp);
}

export function unsealOtp(sealed: string): string | null {
  return unsealWithKey(sealKey(), sealed);
}

/**
 * Sealed copy of a tracking token, stored beside its SHA-256 hash so an
 * idempotent retry can hand the customer the ORIGINAL link back. The raw token
 * is never written to the database.
 */
export function sealTrackingToken(token: string): string {
  return sealWithKey(trackingSealKey(), token);
}

export function unsealTrackingToken(sealed: string): string | null {
  return unsealWithKey(trackingSealKey(), sealed);
}

/**
 * The admin TOTP seed is encrypted at rest. The prefix makes migration and
 * detection explicit; legacy plaintext values are still readable so an
 * existing database keeps working until the store seals it on the next load.
 */
export function isSealedTotpSecret(stored: string): boolean {
  return stored.startsWith(TOTP_SEAL_PREFIX);
}

export function sealTotpSecret(secret: string): string {
  const value = secret.trim();
  if (!value) return "";
  if (isSealedTotpSecret(value)) return value;
  return `${TOTP_SEAL_PREFIX}${sealWithKey(totpSealKey(), value)}`;
}

export function openTotpSecret(stored: string): string | null {
  const value = stored.trim();
  if (!value) return null;
  if (!isSealedTotpSecret(value)) return value;
  const plain = unsealWithKey(totpSealKey(), value.slice(TOTP_SEAL_PREFIX.length));
  return plain && plain.trim() ? plain : null;
}

export function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 4) return "••••";
  return `••••••${digits.slice(-4)}`;
}
