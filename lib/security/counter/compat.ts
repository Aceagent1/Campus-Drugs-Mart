/**
 * Integration shim: maps the counter module's security calls onto the real
 * project's auth primitives (lib/security/crypto, lib/auth/*, rate-limit).
 *
 * The counter code was developed against a standalone crypto helper; this
 * file is the single place where the two worlds meet, so no existing project
 * file had to change.
 */

import crypto from "node:crypto";
import { clientIp } from "@/lib/security/rate-limit";
import { serverSecret } from "@/lib/security/crypto";
import {
  hashPassword as hashCredential,
  verifyPassword as verifyCredential,
} from "@/lib/auth/credentials";
import { decodeSession, SESSION_TTL_MS } from "@/lib/auth/session";

export * from "@/lib/security/crypto";

/** The storefront's session cookie (owner/admin login). */
export const ADMIN_SESSION_COOKIE = "cdm_session";

/** Counter HMAC secrets: explicit env when configured, else the app secret. */
export function getRuntimeSecret(name: string): string {
  const fromEnv = process.env[name]?.trim();
  return fromEnv && fromEnv.length >= 16 ? fromEnv : serverSecret();
}

/** Async wrappers matching the counter's original call sites. */
export async function hashPassword(password: string): Promise<string> {
  return hashCredential(password);
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  return verifyCredential(password, stored);
}

export function getCookieValue(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  for (const entry of cookieHeader.split(";")) {
    const idx = entry.indexOf("=");
    if (idx === -1) continue;
    if (entry.slice(0, idx).trim() === name) return entry.slice(idx + 1).trim();
  }
  return null;
}

export function buildSessionCookieHeader(
  cookieName: string,
  token: string,
  maxAgeSeconds: number
): string {
  const parts = [
    `${cookieName}=${token}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (process.env.NODE_ENV === "production") parts.push("Secure");
  return parts.join("; ");
}

export function clearSessionCookieHeader(cookieName: string): string {
  const parts = [`${cookieName}=`, "Path=/", "HttpOnly", "SameSite=Lax", "Max-Age=0"];
  if (process.env.NODE_ENV === "production") parts.push("Secure");
  return parts.join("; ");
}

export function getClientIp(request: Request): string {
  return clientIp(request);
}

/**
 * CSRF guard for cookie-authenticated mutations: reject cross-site browser
 * requests; when an Origin header is present it must match the request host
 * or the configured app URL. Non-browser callers without Origin pass (they do
 * not carry victim cookies).
 */
export function verifySameOrigin(request: Request): boolean {
  const secFetchSite = request.headers.get("sec-fetch-site");
  if (secFetchSite && secFetchSite.toLowerCase() === "cross-site") return false;

  const origin = request.headers.get("origin");
  if (!origin) return true;
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const requestHost = (
      request.headers.get("x-forwarded-host") ??
      request.headers.get("host") ??
      ""
    )
      .split(",")[0]
      ?.trim()
      .toLowerCase();
    if (requestHost && originHost === requestHost) return true;
    const appUrl = process.env.NEXT_PUBLIC_APP_URL?.trim();
    if (appUrl && new URL(appUrl).host.toLowerCase() === originHost) return true;
    return false;
  } catch {
    return false;
  }
}

/** Small synchronous in-memory limiter (per process; multi-instance caveat documented). */
const buckets = new Map<string, number[]>();
export function checkRateLimit(
  bucketKey: string,
  maxRequests: number,
  windowMs: number
): { allowed: boolean; remaining: number; resetAt: number } {
  const now = Date.now();
  const windowStart = now - windowMs;
  const active = (buckets.get(bucketKey) ?? []).filter((ts) => ts > windowStart);
  if (active.length >= maxRequests) {
    const oldest = active[0] ?? now;
    buckets.set(bucketKey, active);
    return { allowed: false, remaining: 0, resetAt: oldest + windowMs };
  }
  active.push(now);
  buckets.set(bucketKey, active);
  if (buckets.size > 2000) {
    for (const [key, timestamps] of buckets) {
      const valid = timestamps.filter((ts) => ts > windowStart);
      if (valid.length === 0) buckets.delete(key);
      else buckets.set(key, valid);
    }
  }
  return { allowed: true, remaining: Math.max(0, maxRequests - active.length), resetAt: now + windowMs };
}

/* ------------- Counter-local session tokens for owner/manager tests ------------- */

export interface CounterOwnerClaims {
  profileId: string;
  email: string;
  fullName: string;
  role: "admin" | "pharmacist" | "employee";
  employeeId: string | null;
  totpVerified: boolean;
  iat: number;
  exp: number;
}

export function signSessionToken(
  payload: Omit<CounterOwnerClaims, "iat" | "exp">,
  ttlSeconds = 12 * 60 * 60
): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const body = Buffer.from(
    JSON.stringify({ ...payload, iat: nowSec, exp: nowSec + ttlSeconds }),
    "utf8"
  ).toString("base64url");
  const sig = crypto.createHmac("sha256", serverSecret()).update(body, "utf8").digest("base64url");
  return `${body}.${sig}`;
}

/** Accepts both the storefront session cookie and the counter-local token format. */
export function verifySessionToken(token: string | undefined | null): CounterOwnerClaims | null {
  if (!token) return null;

  const [body, sig] = token.split(".");
  if (body && sig) {
    const expected = crypto.createHmac("sha256", serverSecret()).update(body, "utf8").digest("base64url");
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      try {
        const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as CounterOwnerClaims;
        if (parsed.exp >= Math.floor(Date.now() / 1000)) return parsed;
      } catch {
        // fall through to the storefront session
      }
    }
  }

  const session = decodeSession(token);
  if (!session) return null;
  return {
    profileId: session.sub,
    email: "",
    fullName: session.name,
    role: session.role === "admin" ? "admin" : "employee",
    employeeId: null,
    totpVerified: session.role === "admin",
    // Storefront sessions carry no iat; derive it from exp (createSession
    // always issues exp = iat + SESSION_TTL_MS) so D-034 step-up recency
    // works for real admin-panel sessions, not only counter-local tokens.
    iat: Math.floor((session.exp - SESSION_TTL_MS) / 1000),
    exp: session.exp,
  };
}
