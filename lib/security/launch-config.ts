/**
 * Launch-time configuration guards.
 *
 * These are deliberately pure functions so they can be unit tested without
 * booting Next.js. `instrumentation.ts` calls the assertion once when the
 * server starts, and `proxy.ts` uses the HTTPS helper per request.
 */

export interface LaunchEnv {
  NODE_ENV?: string;
  PAYMENT_PROVIDER?: string;
  ALLOW_DEMO_OTP?: string;
  ALLOW_MOCK_PAYMENTS?: string;
  ADMIN_TOTP_SECRET?: string;
  E2E_MODE?: string;
  ALLOW_OUTSIDE_DELIVERY_WINDOW?: string;
  ADMIN_SETUP_MODE?: string;
  SESSION_SECRET?: string;
  OTP_PEPPER?: string;
  TRUST_PROXY?: string;
  VERCEL?: string;
}

const TRUTHY = new Set(["1", "true", "yes", "on"]);
/** The public example secret shipped in the seed; never valid in production. */
export const EXAMPLE_TOTP_SECRET = "JBSWY3DPEHPK3PXP";
/** Matches the minimum enforced by lib/auth/session.ts and lib/security/crypto.ts. */
export const MIN_SECRET_LENGTH = 16;

function isProduction(env: LaunchEnv): boolean {
  return (env.NODE_ENV ?? "").trim().toLowerCase() === "production";
}

function isOn(value: string | undefined): boolean {
  return TRUTHY.has((value ?? "").trim().toLowerCase());
}

/**
 * Every reason the current environment is unsafe to expose publicly.
 * An empty list means the production configuration is clean.
 */
export function productionConfigIssues(env: LaunchEnv): string[] {
  if (!isProduction(env)) return [];
  const issues: string[] = [];
  if (isOn(env.ALLOW_DEMO_OTP)) {
    issues.push("ALLOW_DEMO_OTP is set; the admin second factor would be returned by the API.");
  }
  if (isOn(env.ALLOW_MOCK_PAYMENTS)) {
    issues.push("ALLOW_MOCK_PAYMENTS is set; orders could be marked paid without money.");
  }
  if ((env.PAYMENT_PROVIDER ?? "").trim().toLowerCase() === "mock") {
    issues.push("PAYMENT_PROVIDER=mock is set; the payment simulator would be live.");
  }
  if ((env.ADMIN_TOTP_SECRET ?? "").trim() === EXAMPLE_TOTP_SECRET) {
    issues.push("ADMIN_TOTP_SECRET still uses the public example secret.");
  }
  if (isOn(env.E2E_MODE)) {
    issues.push("E2E_MODE is set; the test reset endpoint could wipe the live database.");
  }
  if (isOn(env.ALLOW_OUTSIDE_DELIVERY_WINDOW)) {
    issues.push("ALLOW_OUTSIDE_DELIVERY_WINDOW is set; orders could be accepted outside the delivery window.");
  }
  if (isOn(env.ADMIN_SETUP_MODE)) {
    issues.push("ADMIN_SETUP_MODE is set; first-boot setup would run against the live database.");
  }
  if ((env.SESSION_SECRET ?? "").trim().length < MIN_SECRET_LENGTH) {
    issues.push("SESSION_SECRET is missing or too short; sessions would be signed with the development secret.");
  }
  if ((env.OTP_PEPPER ?? "").trim().length < MIN_SECRET_LENGTH) {
    issues.push("OTP_PEPPER is missing or too short; OTP hashes would use the development secret.");
  }
  // Only the exact documented switch is meaningful. A typo such as
  // TRUST_PROXY=true silently disables proxy trust, while TRUST_PROXY=1 on
  // Vercel would let a client-supplied X-Real-IP win if the platform header is
  // absent. Refuse both ambiguous and conflicting configurations.
  const trustProxy = (env.TRUST_PROXY ?? "").trim().toLowerCase();
  if (trustProxy !== "" && trustProxy !== "0" && trustProxy !== "1") {
    issues.push("TRUST_PROXY must be unset, 0 or 1; ambiguous values are refused.");
  }
  if (trustProxy === "1" && (env.VERCEL ?? "").trim() === "1") {
    issues.push(
      "TRUST_PROXY=1 must not be combined with VERCEL=1; Vercel already supplies the trusted client IP.",
    );
  }
  return issues;
}

export function assertProductionConfig(env: LaunchEnv = process.env): void {
  const issues = productionConfigIssues(env);
  if (issues.length === 0) return;
  throw new Error(
    `[launch] Refusing to start with an unsafe production configuration:\n- ${issues.join("\n- ")}`,
  );
}

/**
 * Boot-time warning for deployments that cannot see the real client address.
 * On Vercel the platform-supplied header is trusted, so TRUST_PROXY is not
 * needed there. Everywhere else, without TRUST_PROXY=1 all clients share one
 * "unknown" rate-limit bucket, which makes per-IP limits ineffective.
 */
export function trustProxyWarning(env: LaunchEnv): string | null {
  if ((env.VERCEL ?? "").trim() === "1") return null;
  if ((env.TRUST_PROXY ?? "").trim() === "1") return null;
  return (
    "[rate-limit] TRUST_PROXY is not enabled. All clients will share one " +
    '"unknown" rate-limit bucket; set TRUST_PROXY=1 only when every request ' +
    "arrives through a proxy you control that overwrites X-Forwarded-For/X-Real-IP."
  );
}

/**
 * Redirect to HTTPS only when a trusted proxy says the original request was
 * plain HTTP. Direct local/LAN access has no forwarded header and is left
 * alone, which keeps `next start` usable on a laptop.
 */
export function shouldForceHttps(input: {
  nodeEnv?: string;
  forwardedProto?: string | null;
  host?: string | null;
}): boolean {
  if ((input.nodeEnv ?? "").trim().toLowerCase() !== "production") return false;
  const proto = (input.forwardedProto ?? "").split(",")[0]?.trim().toLowerCase();
  if (proto !== "http") return false;
  const host = (input.host ?? "").trim().toLowerCase();
  if (!host) return false;
  if (
    host === "localhost" ||
    host.startsWith("localhost:") ||
    host === "127.0.0.1" ||
    host.startsWith("127.0.0.1:") ||
    host === "[::1]" ||
    host.startsWith("[::1]:") ||
    /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)
  ) {
    return false;
  }
  return true;
}
