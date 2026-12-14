/**
 * RFC 6238 TOTP, dependency-free (admin second factor only).
 *
 * 6 digits, 30-second step, SHA-1, ±1 step drift tolerated. The secret is
 * base32, the format every authenticator app expects.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = "";
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += ALPHABET[(value << (5 - bits)) & 31];
  return output;
}

export function base32Decode(input: string): Buffer {
  const clean = input.toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of clean) {
    const index = ALPHABET.indexOf(char);
    if (index === -1) continue;
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function generateTotpSecret(bytes = 20): string {
  return base32Encode(randomBytes(bytes));
}

function hotp(secret: Buffer, counter: number): string {
  const buffer = Buffer.alloc(8);
  buffer.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  buffer.writeUInt32BE(counter % 0x100000000, 4);
  const digest = createHmac("sha1", secret).update(buffer).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const code =
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);
  return String(code % 1_000_000).padStart(6, "0");
}

export function totpCode(secret: string, atMs: number = Date.now(), stepSeconds = 30): string {
  const counter = Math.floor(atMs / 1000 / stepSeconds);
  return hotp(base32Decode(secret), counter);
}

export function verifyTotp(
  secret: string,
  code: string,
  options: { atMs?: number; window?: number; stepSeconds?: number } = {},
): boolean {
  const digits = code.replace(/\D/g, "");
  if (digits.length !== 6) return false;
  const atMs = options.atMs ?? Date.now();
  const window = options.window ?? 1;
  const stepSeconds = options.stepSeconds ?? 30;
  const counter = Math.floor(atMs / 1000 / stepSeconds);
  const key = base32Decode(secret);
  if (key.length === 0) return false;

  let match = false;
  for (let drift = -window; drift <= window; drift += 1) {
    const candidate = hotp(key, counter + drift);
    const a = Buffer.from(candidate);
    const b = Buffer.from(digits);
    if (a.length === b.length && timingSafeEqual(a, b)) match = true;
  }
  return match;
}

/** otpauth:// URI so the owner can scan it once when bootstrapping. */
export function totpUri(secret: string, account: string, issuer = "Campus Drugs Mart"): string {
  const label = encodeURIComponent(`${issuer}:${account}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}
