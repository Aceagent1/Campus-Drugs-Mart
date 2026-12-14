/**
 * Stateless signed sessions for staff and admin.
 *
 * The token is base64url(JSON) + "." + base64url(HMAC-SHA256), stored in an
 * HttpOnly, SameSite=Lax cookie. No JWT library: one algorithm, one purpose.
 * Changing SESSION_SECRET invalidates every session (useful in an incident).
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies, headers } from "next/headers";

export const SESSION_COOKIE = "cdm_session";
export const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

export type SessionRole = "admin" | "staff";

export interface Session {
  sub: string;
  role: SessionRole;
  name: string;
  /** must match the account's current sessionVersion, else the token is revoked */
  ver: number;
  exp: number;
  /**
   * Admin only: the server-side session record id. Staff sessions stay
   * stateless; admin sessions need an id so the owner can list and revoke them.
   */
  sid?: string;
}

let warnedAboutDevSecret = false;

function secret(): string {
  const value = process.env.SESSION_SECRET;
  if (value && value.length >= 16) return value;
  if (process.env.NODE_ENV === "production") {
    throw new Error("[auth] SESSION_SECRET is not set. Refusing to run with the development secret in production.");
  }
  if (!warnedAboutDevSecret) {
    warnedAboutDevSecret = true;
    console.warn("[auth] SESSION_SECRET is not set - using the development secret. Set it in .env.local before going live.");
  }
  return "dev-only-session-secret-change-me-before-launch";
}

function sign(payload: string): string {
  return createHmac("sha256", secret()).update(payload).digest("base64url");
}

/**
 * Secure cookies only when the request actually arrived over HTTPS.
 *
 * `next start` on a laptop is often opened from a phone as
 * http://192.168.x.x:3000. Marking the cookie Secure there makes the browser
 * drop it, so admin/staff sign-in appears to succeed and then bounces straight
 * back to the login screen. Trust the proxy header first, then treat localhost
 * and private LAN addresses as plain HTTP.
 */
async function secureCookies(): Promise<boolean> {
  if (process.env.NODE_ENV !== "production") return false;
  const requestHeaders = await headers();
  // Only a proxy we control may assert the scheme (F6-5): otherwise a client
  // can send x-forwarded-proto: http on a real HTTPS deployment and strip
  // the Secure flag. Without a trusted proxy, fall through to the Host rules.
  const forwardedProto =
    process.env.TRUST_PROXY === "1"
      ? requestHeaders
          .get("x-forwarded-proto")
          ?.split(",")[0]
          ?.trim()
          .toLowerCase()
      : undefined;
  if (forwardedProto) return forwardedProto === "https";

  const hostname = (requestHeaders.get("host") ?? "").split(":")[0].trim().toLowerCase();
  if (
    !hostname ||
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "[::1]" ||
    hostname === "::1"
  ) {
    return false;
  }
  if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(hostname)) return false;
  return true;
}

export function createSession(input: Omit<Session, "exp">, nowMs = Date.now()): Session {
  return { ...input, exp: nowMs + SESSION_TTL_MS };
}

export function encodeSession(session: Session): string {
  const payload = Buffer.from(JSON.stringify(session), "utf8").toString("base64url");
  return `${payload}.${sign(payload)}`;
}

export function decodeSession(token: string | undefined, nowMs = Date.now()): Session | null {
  if (!token) return null;
  const [payload, signature] = token.split(".");
  if (!payload || !signature) return null;

  const expected = Buffer.from(sign(payload));
  const actual = Buffer.from(signature);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Session;
    if (
      !parsed ||
      typeof parsed.sub !== "string" ||
      (parsed.role !== "admin" && parsed.role !== "staff") ||
      typeof parsed.name !== "string" ||
      typeof parsed.ver !== "number" ||
      (parsed.sid !== undefined && typeof parsed.sid !== "string") ||
      typeof parsed.exp !== "number" ||
      parsed.exp <= nowMs
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export async function setSessionCookie(session: Session): Promise<void> {
  const store = await cookies();
  store.set(SESSION_COOKIE, encodeSession(session), {
    httpOnly: true,
    sameSite: "lax",
    // Secure only when the request is actually HTTPS (see secureCookies).
    secure: await secureCookies(),
    path: "/",
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  });
}

export async function clearSessionCookie(): Promise<void> {
  const store = await cookies();
  store.delete(SESSION_COOKIE);
}

/** Server-only. Never call from a client component. */
export async function readSession(): Promise<Session | null> {
  const store = await cookies();
  return decodeSession(store.get(SESSION_COOKIE)?.value);
}
