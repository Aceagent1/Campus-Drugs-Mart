/**
 * Small signed-token helper for stateless, expiring proofs.
 *
 * This is not a session: callers must still check that the claims match the
 * resource being requested. Scope-separated HMAC keys mean a prescription
 * upload token can never be replayed as a referral token, even if both are
 * signed with the same server secret.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { serverSecret } from "./crypto";

const VERSION = "v1";

interface BaseClaims {
  scope: string;
  exp: number;
}

function tokenKey(scope: string): Buffer {
  return createHash("sha256")
    .update(`${serverSecret()}:signed-token:${scope}`, "utf8")
    .digest();
}

function signature(key: Buffer, payload: string): string {
  return createHmac("sha256", key).update(payload, "utf8").digest("base64url");
}

export function signToken<T extends Record<string, unknown>>(
  claims: T & { scope: string },
  ttlMs: number,
  nowMs = Date.now(),
): string {
  const payload = Buffer.from(
    JSON.stringify({ ...claims, exp: nowMs + ttlMs }),
    "utf8",
  ).toString("base64url");
  const sig = signature(tokenKey(claims.scope), payload);
  return `${VERSION}.${payload}.${sig}`;
}

export function verifyToken<T extends BaseClaims>(
  token: string | null | undefined,
  scope: string,
  nowMs = Date.now(),
): T | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== VERSION) return null;
  const [, payload, supplied] = parts;
  const expected = signature(tokenKey(scope), payload!);
  const left = Buffer.from(supplied!, "utf8");
  const right = Buffer.from(expected, "utf8");
  if (left.length !== right.length || !timingSafeEqual(left, right)) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(payload!, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const claims = parsed as Partial<T>;
  if (claims.scope !== scope) return null;
  if (typeof claims.exp !== "number" || !Number.isFinite(claims.exp)) return null;
  if (claims.exp <= nowMs) return null;
  return claims as T;
}
