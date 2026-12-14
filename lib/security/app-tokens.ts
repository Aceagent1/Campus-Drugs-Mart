/**
 * App-specific signed tokens. Keep the claim shape and lifetime here so the
 * issuing route and the verifying route cannot drift apart.
 */
import { signToken, verifyToken } from "./signed-token";

export const REFERRAL_TOKEN_TTL_MS = 90 * 24 * 60 * 60 * 1000;
export const PRESCRIPTION_TOKEN_TTL_MS = 30 * 60 * 1000;

export interface ReferralClaims {
  scope: "referral";
  phone: string;
  exp: number;
}

export interface PrescriptionUploadClaims {
  scope: "rx-upload";
  key: string;
  exp: number;
}

export function signReferralToken(phone: string, nowMs = Date.now()): string {
  return signToken({ scope: "referral", phone }, REFERRAL_TOKEN_TTL_MS, nowMs);
}

export function verifyReferralToken(
  token: string | null | undefined,
  nowMs = Date.now(),
): ReferralClaims | null {
  const claims = verifyToken<ReferralClaims>(token, "referral", nowMs);
  return claims && typeof claims.phone === "string" ? claims : null;
}

export function signPrescriptionUploadToken(key: string, nowMs = Date.now()): string {
  return signToken({ scope: "rx-upload", key }, PRESCRIPTION_TOKEN_TTL_MS, nowMs);
}

export function verifyPrescriptionUploadToken(
  token: string | null | undefined,
  nowMs = Date.now(),
): PrescriptionUploadClaims | null {
  const claims = verifyToken<PrescriptionUploadClaims>(token, "rx-upload", nowMs);
  return claims && typeof claims.key === "string" ? claims : null;
}
