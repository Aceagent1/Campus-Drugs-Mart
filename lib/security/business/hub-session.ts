/**
 * Hub session token (D-017): a 12-hour, HMAC-signed cookie that says "this
 * browser passed the phone + password gate for /hub".
 *
 * It is NOT an admin session: it never grants /hub/admin, which still needs
 * the existing TOTP-verified `cdm_session` (lib/auth/session.ts). Staff hub
 * logins ALSO set that real staff session cookie (see app/api/hub/login) so
 * the delivery step-up keeps working; owner hub logins deliberately do not.
 *
 * Token format mirrors lib/auth/session.ts and remember-device.ts:
 * base64url(JSON claims) + "." + base64url(HMAC-SHA256) over a
 * domain-separated message, keyed by serverSecret() (lib/security/crypto.ts).
 * `exp` is a millisecond epoch (same convention as lib/auth/session.ts).
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { serverSecret } from "@/lib/security/crypto";
import { getCookieValue } from "@/lib/security/counter/compat";

export const HUB_SESSION_COOKIE = "cdm_hub_session";
/** 12 hours, in milliseconds / seconds. */
export const HUB_SESSION_TTL_MS = 12 * 60 * 60 * 1000;
export const HUB_SESSION_TTL_SECONDS = Math.floor(HUB_SESSION_TTL_MS / 1000);

const SIGNING_PREFIX = "cdm:hub-session:v1";

export type HubRole = "owner" | "staff" | "manager" | "cashier";
export type HubSource = "admin" | "staff" | "counter" | "hub-owner";

export interface HubSessionPayload {
  actorId: string;
  name: string;
  role: HubRole;
  source: HubSource;
  /** Expiry, ms epoch. */
  exp: number;
}

export type HubSessionInput = Omit<HubSessionPayload, "exp">;

export interface HubSessionSignOptions {
  nowMs?: number;
  ttlMs?: number;
  /** Defaults to serverSecret(). Injectable for tests / secret rotation. */
  secret?: string;
}

export interface HubSessionVerifyOptions {
  nowMs?: number;
  /** Defaults to serverSecret(). */
  secret?: string;
}

function isHubRole(value: unknown): value is HubRole {
  return value === "owner" || value === "staff" || value === "manager" || value === "cashier";
}

function isHubSource(value: unknown): value is HubSource {
  return value === "admin" || value === "staff" || value === "counter" || value === "hub-owner";
}

function signingKey(secret: string | undefined): string {
  return secret ?? serverSecret();
}

function hmac(body: string, secret: string | undefined): string {
  return createHmac("sha256", signingKey(secret))
    .update(`${SIGNING_PREFIX}.${body}`, "utf8")
    .digest("base64url");
}

/** Sign a 12-hour hub session token for {actorId, name, role, source}. */
export function signHubSession(
  input: HubSessionInput,
  options: HubSessionSignOptions = {},
): string {
  const actorId = input.actorId.trim();
  const name = input.name.trim();
  if (!actorId) throw new Error("actorId is required to sign a hub session token.");
  if (!name) throw new Error("name is required to sign a hub session token.");
  if (!isHubRole(input.role)) throw new Error(`Unknown hub role "${String(input.role)}".`);
  if (!isHubSource(input.source)) throw new Error(`Unknown hub source "${String(input.source)}".`);
  const ttlMs = options.ttlMs ?? HUB_SESSION_TTL_MS;
  if (!Number.isFinite(ttlMs) || ttlMs <= 0) throw new Error("Invalid hub session TTL.");
  const nowMs = options.nowMs ?? Date.now();

  const payload: HubSessionPayload = {
    actorId,
    name,
    role: input.role,
    source: input.source,
    exp: nowMs + ttlMs,
  };
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return `${body}.${hmac(body, options.secret)}`;
}

/**
 * Verify a hub session token with a timing-safe comparison. Returns the
 * payload only when the signature matches, role/source are known, the
 * actor/name are present and `exp` is still in the future. Null otherwise.
 */
export function verifyHubSession(
  token: string | null | undefined,
  options: HubSessionVerifyOptions = {},
): HubSessionPayload | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [body, signature] = parts as [string, string];
  if (!body || !signature) return null;

  const expected = Buffer.from(hmac(body, options.secret));
  const actual = Buffer.from(signature);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Record<
      string,
      unknown
    >;
    const nowMs = options.nowMs ?? Date.now();
    if (
      typeof parsed.actorId !== "string" ||
      !parsed.actorId.trim() ||
      typeof parsed.name !== "string" ||
      !parsed.name.trim() ||
      !isHubRole(parsed.role) ||
      !isHubSource(parsed.source) ||
      typeof parsed.exp !== "number" ||
      !Number.isFinite(parsed.exp) ||
      parsed.exp <= nowMs
    ) {
      return null;
    }
    return {
      actorId: parsed.actorId,
      name: parsed.name,
      role: parsed.role,
      source: parsed.source,
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}

/**
 * Set-Cookie value for a hub session token: HttpOnly, SameSite=Lax, Path=/,
 * Max-Age = token TTL. Secure only in production (same rule as the other
 * session cookies in this project).
 */
export function buildHubSessionCookie(
  token: string,
  options: { ttlMs?: number } = {},
): string {
  const ttlMs = options.ttlMs ?? HUB_SESSION_TTL_MS;
  const parts = [
    `${HUB_SESSION_COOKIE}=${token}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${Math.max(0, Math.floor(ttlMs / 1000))}`,
  ];
  if (process.env.NODE_ENV === "production") parts.push("Secure");
  return parts.join("; ");
}

/** Set-Cookie value that clears the hub session cookie. */
export function clearHubSessionCookie(): string {
  const parts = [
    `${HUB_SESSION_COOKIE}=`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=0",
  ];
  if (process.env.NODE_ENV === "production") parts.push("Secure");
  return parts.join("; ");
}

/** Resolve the hub session (if any) from a raw Cookie header. */
export function parseHubSessionFromCookieHeader(
  cookieHeader: string | null | undefined,
  options: HubSessionVerifyOptions = {},
): HubSessionPayload | null {
  if (!cookieHeader) return null;
  return verifyHubSession(getCookieValue(cookieHeader, HUB_SESSION_COOKIE), options);
}
