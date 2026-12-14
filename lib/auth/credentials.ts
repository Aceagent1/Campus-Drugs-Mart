/**
 * Password and staff PIN hashing. Both use scrypt with a server-side pepper
 * and a per-record random salt. The PIN is NEVER logged, shown to staff after
 * creation, or sent over WhatsApp/SMS.
 */
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { serverSecret } from "@/lib/security/crypto";

const N = 16384;
const r = 8;
const p = 1;
const KEY_LEN = 32;

function format(salt: Buffer, derived: Buffer): string {
  return `scrypt$${N}$${salt.toString("base64")}$${derived.toString("base64")}`;
}

function derive(input: string, salt: Buffer, domain: string): Buffer {
  return scryptSync(`${input}:${serverSecret()}:${domain}`, salt, KEY_LEN, { N, r, p });
}

function hash(input: string, domain: string): string {
  const salt = randomBytes(16);
  return format(salt, derive(input, salt, domain));
}

function verify(input: string, stored: string, domain: string): boolean {
  const parts = stored.split("$");
  if (parts.length !== 4 || parts[0] !== "scrypt") return false;
  const salt = Buffer.from(parts[2] ?? "", "base64");
  const expected = Buffer.from(parts[3] ?? "", "base64");
  if (salt.length === 0 || expected.length === 0) return false;
  const actual = derive(input, salt, domain);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function isValidPin(pin: unknown): pin is string {
  return typeof pin === "string" && /^\d{6}$/.test(pin);
}

export function hashPin(pin: string): string {
  return hash(pin, "staff-pin");
}

export function verifyPin(pin: string, stored: string): boolean {
  return verify(pin, stored, "staff-pin");
}

export function isValidPassword(password: unknown): password is string {
  return typeof password === "string" && password.length >= 12 && password.length <= 128;
}

export function hashPassword(password: string): string {
  return hash(password, "admin-password");
}

export function verifyPassword(password: string, stored: string): boolean {
  return verify(password, stored, "admin-password");
}
