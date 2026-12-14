/**
 * Admin recovery codes.
 *
 * Codes are shown once to the owner, then stored only as peppered SHA-256
 * hashes. They are one-time: the repository consumes a hash atomically on a
 * successful sign-in.
 */
import { sha256Hex, serverSecret } from "@/lib/security/crypto";

/** Recovery codes ignore case and separators: "abcd-efgh" equals "ABCD EFGH". */
export function normaliseRecoveryCode(code: string): string {
  return code.trim().toUpperCase().replace(/[\s-]+/g, "");
}

/**
 * The server secret pepper means a leaked database cannot replay the hashes
 * against another deployment.
 */
export function hashRecoveryCode(code: string): string {
  return sha256Hex(`${normaliseRecoveryCode(code)}:${serverSecret()}`);
}
