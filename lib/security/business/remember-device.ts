/**
 * "Remember this device" for the Business OS (owner / counter / rider).
 *
 * A remembered-device token is a second, long-lived (30 day) HMAC-signed
 * cookie that says: this browser/device was already signed in as this actor,
 * so send it straight to that actor's home surface instead of a login page.
 *
 * It does NOT replace the real sessions and never grants access on its own
 * in this build: `resolveRememberedRedirect` is a pure helper that maps the
 * cookies present on a request to a redirect target. The login/proxy wiring
 * that issues the cookie and honours the redirect is left to the lead
 * (see BUILD/mailbox/ORCHESTRATOR.md) because those files are not owned here.
 *
 * Token format: base64url(JSON claims) + "." + base64url(HMAC-SHA256).
 * The HMAC runs over a domain-separated message and uses the project's
 * `serverSecret()` (lib/security/crypto.ts) as the key by default.
 * `exp`/`iat` are milliseconds (same convention as lib/auth/session.ts).
 *
 * Revocation/registration persist behind the registry interface below:
 * `PostgresRememberedDeviceRegistry` (remembered-device-pg.ts, migration
 * 207) when DATABASE_URL is set, the in-memory registry otherwise. The
 * sync interface is preserved by the Postgres cache (ready()/flush()
 * are the async seams for callers that can await).
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { decodeSession, SESSION_COOKIE } from "@/lib/auth/session";
import { serverSecret } from "@/lib/security/crypto";
import { getCookieValue } from "@/lib/security/counter/compat";
import {
  COUNTER_SESSION_COOKIE,
  verifyCounterSession,
} from "@/lib/security/counter/session";
import { createPgSqlExecutor } from "@/lib/inventory/pg-pool";
import { PostgresRememberedDeviceRegistry } from "@/lib/security/business/remembered-device-pg";

export const REMEMBER_DEVICE_COOKIE = "cdm_remember_device";
export const REMEMBER_DEVICE_SCOPE = "remember-device" as const;
/** 30 days, in milliseconds / seconds. */
export const REMEMBER_DEVICE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const REMEMBER_DEVICE_TTL_SECONDS = Math.floor(REMEMBER_DEVICE_TTL_MS / 1000);

const SIGNING_PREFIX = "cdm:remember-device:v1";

/**
 * Unified business roles across the three consoles:
 * - shop sessions: "admin" | "staff" (lib/auth/session.ts)
 * - counter sessions: "owner" | "manager" | "cashier" (lib/security/counter)
 * - riders use the staff surface; "rider" is accepted as an alias of staff.
 */
export type BusinessRole = "admin" | "owner" | "staff" | "rider" | "manager" | "cashier";

/** Which console family a device/role belongs to. */
export type DeviceKind = "owner" | "counter" | "staff";

export interface RememberDeviceClaims {
  scope: typeof REMEMBER_DEVICE_SCOPE;
  deviceId: string;
  actorId: string;
  role: BusinessRole;
  /** Issued-at, ms epoch. */
  iat: number;
  /** Expiry, ms epoch. */
  exp: number;
}

export interface RememberDeviceInput {
  deviceId: string;
  actorId: string;
  role: BusinessRole | string;
}

export interface RememberDeviceSignOptions {
  nowMs?: number;
  ttlMs?: number;
  /** Defaults to serverSecret(). Injectable for tests / secret rotation. */
  secret?: string;
}

export interface RememberDeviceVerifyOptions {
  nowMs?: number;
  /** Defaults to serverSecret(). */
  secret?: string;
}

/** Accept any role spelling used by the shop/counter stacks; null if unknown. */
export function normalizeBusinessRole(value: unknown): BusinessRole | null {
  switch (value) {
    case "admin":
    case "owner":
      return value;
    case "staff":
    case "rider":
      return value;
    case "manager":
    case "cashier":
      return value;
    case "pharmacist":
      // Counter stack maps pharmacist -> manager (resolveCounterActor).
      return "manager";
    default:
      return null;
  }
}

/**
 * Which console family a path belongs to:
 * owner/admin paths (/hub, /hub/admin, legacy /admin) -> "owner",
 * seller/counter paths (/counter) -> "counter",
 * rider/staff paths (/hub/delivery, legacy /staff, /delivery) -> "staff".
 * Everything else (storefront, login pages, unknown) -> null.
 */
export function deviceKindForPath(pathname: string): DeviceKind | null {
  const clean = (pathname ?? "").split(/[?#]/)[0] ?? "";
  const segments = clean.split("/").filter(Boolean);
  const first = segments[0] ?? "";
  const second = segments[1] ?? "";
  switch (first) {
    case "hub":
      // Admin + delivery consoles live under /hub since D-016.
      return second === "delivery" || second === "staff" ? "staff" : "owner";
    case "admin":
    case "dashboard":
      return "owner";
    case "counter":
      return "counter";
    case "staff":
    case "delivery":
      return "staff";
    default:
      return null;
  }
}

export function deviceKindForRole(role: BusinessRole): DeviceKind {
  switch (role) {
    case "admin":
    case "owner":
      return "owner";
    case "manager":
    case "cashier":
      return "counter";
    case "staff":
    case "rider":
      return "staff";
  }
}

/** Home surface for a device kind: owner -> /hub/admin, counter -> /counter, staff -> /hub/delivery. */
export function redirectPathForKind(kind: DeviceKind): string {
  switch (kind) {
    case "counter":
      return "/counter";
    case "staff":
      return "/hub/delivery";
    case "owner":
      return "/hub/admin";
  }
}

/** Home surface for a role (admin -> /hub/admin, cashier -> /counter, staff -> /hub/delivery). */
export function redirectPathForRole(role: BusinessRole): string {
  return redirectPathForKind(deviceKindForRole(role));
}

function signingKey(secret: string | undefined): string {
  return secret ?? serverSecret();
}

function hmac(body: string, secret: string | undefined): string {
  return createHmac("sha256", signingKey(secret))
    .update(`${SIGNING_PREFIX}.${body}`, "utf8")
    .digest("base64url");
}

/** Sign a 30-day remember-device token for {deviceId, actorId, role}. */
export function signRememberDeviceToken(
  input: RememberDeviceInput,
  options: RememberDeviceSignOptions = {},
): string {
  const deviceId = input.deviceId.trim();
  const actorId = input.actorId.trim();
  const role = normalizeBusinessRole(input.role);
  if (!deviceId) throw new Error("deviceId is required to sign a remember-device token.");
  if (!actorId) throw new Error("actorId is required to sign a remember-device token.");
  if (!role) throw new Error(`Unknown role "${String(input.role)}" for remember-device token.`);
  const ttlMs = options.ttlMs ?? REMEMBER_DEVICE_TTL_MS;
  if (!Number.isFinite(ttlMs) || ttlMs <= 0) throw new Error("Invalid remember-device TTL.");
  const nowMs = options.nowMs ?? Date.now();

  const claims: RememberDeviceClaims = {
    scope: REMEMBER_DEVICE_SCOPE,
    deviceId,
    actorId,
    role,
    iat: nowMs,
    exp: nowMs + ttlMs,
  };
  const body = Buffer.from(JSON.stringify(claims), "utf8").toString("base64url");
  return `${body}.${hmac(body, options.secret)}`;
}

/**
 * Verify a remember-device token with a timing-safe comparison.
 * Returns the claims only when the signature matches, the scope is right,
 * the role is known and `exp` is still in the future. Null otherwise.
 */
export function verifyRememberDeviceToken(
  token: string | null | undefined,
  options: RememberDeviceVerifyOptions = {},
): RememberDeviceClaims | null {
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
    const role = normalizeBusinessRole(parsed.role);
    const nowMs = options.nowMs ?? Date.now();
    if (
      parsed.scope !== REMEMBER_DEVICE_SCOPE ||
      typeof parsed.deviceId !== "string" ||
      !parsed.deviceId.trim() ||
      typeof parsed.actorId !== "string" ||
      !parsed.actorId.trim() ||
      !role ||
      parsed.role !== role ||
      typeof parsed.iat !== "number" ||
      typeof parsed.exp !== "number" ||
      parsed.exp <= nowMs
    ) {
      return null;
    }
    return {
      scope: REMEMBER_DEVICE_SCOPE,
      deviceId: parsed.deviceId,
      actorId: parsed.actorId,
      role,
      iat: parsed.iat,
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}

/**
 * Set-Cookie value for a remember-device token: HttpOnly, SameSite=Lax,
 * Path=/, Max-Age = token TTL. Secure only in production (same rule as the
 * session cookies in lib/auth/session.ts / counter compat).
 */
export function buildRememberDeviceCookie(
  token: string,
  options: { ttlMs?: number } = {},
): string {
  const ttlMs = options.ttlMs ?? REMEMBER_DEVICE_TTL_MS;
  const parts = [
    `${REMEMBER_DEVICE_COOKIE}=${token}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${Math.max(0, Math.floor(ttlMs / 1000))}`,
  ];
  if (process.env.NODE_ENV === "production") parts.push("Secure");
  return parts.join("; ");
}

/** Set-Cookie value that clears the remember-device cookie. */
export function clearRememberDeviceCookie(): string {
  const parts = [
    `${REMEMBER_DEVICE_COOKIE}=`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=0",
  ];
  if (process.env.NODE_ENV === "production") parts.push("Secure");
  return parts.join("; ");
}

/* ------------------------------------------------------------------ */
/* Revocation list (interface + in-memory implementation)                */
/* ------------------------------------------------------------------ */

/**
 * Revoked remember-device ids. Checked at resolve time.
 * The default registry persists these in Postgres (migration 207,
 * remembered_devices.revoked_at) when DATABASE_URL is set; the
 * standalone in-memory store below resets on restart (dev/tests).
 */
export interface DeviceRevocationStore {
  isRevoked(deviceId: string): boolean;
  revoke(deviceId: string): void;
  listRevoked(): string[];
}

export class InMemoryDeviceRevocationStore implements DeviceRevocationStore {
  private readonly revoked = new Set<string>();

  isRevoked(deviceId: string): boolean {
    return this.revoked.has(deviceId);
  }

  revoke(deviceId: string): void {
    const id = deviceId.trim();
    if (id) this.revoked.add(id);
  }

  listRevoked(): string[] {
    return [...this.revoked];
  }

  /** Test/maintenance helper; not part of the production interface contract. */
  clear(): void {
    this.revoked.clear();
  }
}

/** Minimal structural view of the registry used by the resolver. */
export interface RememberedDeviceRecord {
  deviceId: string;
  actorId: string;
  role: BusinessRole;
  deviceKind: DeviceKind;
  /** Display label, e.g. "Counter 1" or a browser name. Never a secret. */
  label?: string;
  issuedAtMs: number;
  expiresAtMs: number;
}

export interface RememberedDeviceView extends RememberedDeviceRecord {
  revoked: boolean;
}

export interface RegisterRememberedDeviceInput {
  deviceId: string;
  actorId: string;
  role: BusinessRole | string;
  label?: string;
  nowMs?: number;
  ttlMs?: number;
}

/**
 * Registry of issued remembered devices + their revocation state.
 * Lead wiring: call `registerRememberedDevice` at login time alongside
 * signing the cookie; the owner settings screen lists/revokes via the
 * default registry behind /team/settings/devices.
 */
export interface RememberedDeviceRegistry {
  register(record: RememberedDeviceRecord): void;
  get(deviceId: string): RememberedDeviceView | null;
  list(actorId?: string): RememberedDeviceView[];
  revoke(deviceId: string): boolean;
  isRevoked(deviceId: string): boolean;
  /**
   * Async warm-up seam (Postgres impl): resolves once persisted devices
   * have loaded into the cache. Never rejects — store failures fall back
   * to an empty cache. Absent on the in-memory registry.
   */
  ready?(): Promise<void>;
  /**
   * Async drain seam (Postgres impl): resolves once queued persistence
   * writes have completed. Absent on the in-memory registry.
   */
  flush?(): Promise<void>;
}

export class InMemoryRememberedDeviceRegistry implements RememberedDeviceRegistry {
  private readonly records = new Map<string, RememberedDeviceRecord>();
  private readonly revocations: DeviceRevocationStore;

  constructor(revocations: DeviceRevocationStore = new InMemoryDeviceRevocationStore()) {
    this.revocations = revocations;
  }

  register(record: RememberedDeviceRecord): void {
    this.records.set(record.deviceId, { ...record });
  }

  get(deviceId: string): RememberedDeviceView | null {
    const record = this.records.get(deviceId);
    if (!record) return null;
    return { ...record, revoked: this.revocations.isRevoked(record.deviceId) };
  }

  list(actorId?: string): RememberedDeviceView[] {
    return [...this.records.values()]
      .filter((record) => !actorId || record.actorId === actorId)
      .map((record) => ({ ...record, revoked: this.revocations.isRevoked(record.deviceId) }))
      .sort((a, b) => b.issuedAtMs - a.issuedAtMs);
  }

  revoke(deviceId: string): boolean {
    const id = deviceId.trim();
    if (!id) return false;
    this.revocations.revoke(id);
    return this.records.has(id) || this.revocations.isRevoked(id);
  }

  isRevoked(deviceId: string): boolean {
    return this.revocations.isRevoked(deviceId);
  }
}

type RememberedGlobals = {
  __cdmRememberedDeviceRegistry?: InMemoryRememberedDeviceRegistry;
  __cdmRememberedDevicePgRegistry?: PostgresRememberedDeviceRegistry;
  __cdmRememberedDevicePgDatabaseUrl?: string;
};

function globals(): RememberedGlobals {
  return globalThis as RememberedGlobals;
}

/**
 * Process-wide default registry (survives dev HMR via globalThis, like the
 * counter services). When DATABASE_URL is set the Postgres registry
 * (migration 207, remembered-device-pg.ts) is used and reused until the
 * URL changes; otherwise the in-memory singleton (S2 hub-owner pattern).
 */
export function getDefaultRememberedDeviceRegistry(): RememberedDeviceRegistry {
  const store = globals();
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (databaseUrl) {
    if (!store.__cdmRememberedDevicePgRegistry || store.__cdmRememberedDevicePgDatabaseUrl !== databaseUrl) {
      store.__cdmRememberedDevicePgRegistry = new PostgresRememberedDeviceRegistry(
        createPgSqlExecutor(databaseUrl),
      );
      store.__cdmRememberedDevicePgDatabaseUrl = databaseUrl;
    }
    return store.__cdmRememberedDevicePgRegistry;
  }
  store.__cdmRememberedDeviceRegistry ??= new InMemoryRememberedDeviceRegistry();
  return store.__cdmRememberedDeviceRegistry;
}

/** Register a device at issue time and return its record (lead login wiring). */
export function registerRememberedDevice(
  input: RegisterRememberedDeviceInput,
  registry: RememberedDeviceRegistry = getDefaultRememberedDeviceRegistry(),
): RememberedDeviceRecord {
  const role = normalizeBusinessRole(input.role);
  const deviceId = input.deviceId.trim();
  const actorId = input.actorId.trim();
  if (!deviceId) throw new Error("deviceId is required to register a remembered device.");
  if (!actorId) throw new Error("actorId is required to register a remembered device.");
  if (!role) throw new Error(`Unknown role "${String(input.role)}" for remembered device.`);
  const nowMs = input.nowMs ?? Date.now();
  const record: RememberedDeviceRecord = {
    deviceId,
    actorId,
    role,
    deviceKind: deviceKindForRole(role),
    label: input.label?.trim() || undefined,
    issuedAtMs: nowMs,
    expiresAtMs: nowMs + (input.ttlMs ?? REMEMBER_DEVICE_TTL_MS),
  };
  registry.register(record);
  return record;
}

/* ------------------------------------------------------------------ */
/* Redirect resolution from a raw Cookie header                          */
/* ------------------------------------------------------------------ */

export interface RememberedActor {
  actorId: string;
  role: BusinessRole;
  deviceId: string | null;
  deviceKind: DeviceKind;
  source: "remember-device" | "shop-session" | "counter-session";
}

export interface ResolveRememberedRedirectOptions {
  nowMs?: number;
  secret?: string;
  /** Revocation check; defaults to the in-memory default registry. */
  revocationStore?: Pick<DeviceRevocationStore, "isRevoked">;
}

export interface RememberedRedirect {
  /** Path the remembered device should be sent to, e.g. "/counter". */
  to: string;
  actor: RememberedActor;
}

function actorForRole(
  actorId: string,
  role: BusinessRole,
  deviceId: string | null,
  source: RememberedActor["source"],
): RememberedActor {
  return { actorId, role, deviceId, deviceKind: deviceKindForRole(role), source };
}

/**
 * Resolve where a request's cookies should send the browser, or null when
 * the request is anonymous (no usable credential), e.g.:
 *
 *   resolveRememberedRedirect("cdm_remember_device=<cashier token>")
 *     -> { to: "/counter", actor: { role: "cashier", ... } }
 *
 * Order & semantics:
 * 1. A valid remember-device token wins (device-specific destination).
 *    If it verifies but its deviceId is revoked, resolution stops and
 *    returns null — a revoked device is never redirected through this
 *    helper, even if another cookie is present.
 *    An invalid/expired remember token falls through: the shop/counter
 *    session cookies are independent credentials checked on their own.
 * 2. Shop session (`cdm_session`, lib/auth/session decodeSession):
 *    admin -> /admin, staff -> /staff.
 * 3. Counter session (`cdm_counter_session`, verifyCounterSession):
 *    cashier/manager -> /counter. A revoked counter deviceId also stops
 *    resolution with null. (verifyCounterSession checks expiry against
 *    the real clock; `nowMs` only governs branches 1–2.)
 */
export function resolveRememberedRedirect(
  cookieHeader: string | null | undefined,
  options: ResolveRememberedRedirectOptions = {},
): RememberedRedirect | null {
  if (!cookieHeader) return null;
  const nowMs = options.nowMs ?? Date.now();
  const revocations = options.revocationStore ?? getDefaultRememberedDeviceRegistry();

  const rememberToken = getCookieValue(cookieHeader, REMEMBER_DEVICE_COOKIE);
  if (rememberToken) {
    const claims = verifyRememberDeviceToken(rememberToken, {
      nowMs,
      secret: options.secret,
    });
    if (claims) {
      if (revocations.isRevoked(claims.deviceId)) return null;
      const actor = actorForRole(claims.actorId, claims.role, claims.deviceId, "remember-device");
      return { to: redirectPathForRole(actor.role), actor };
    }
    // Invalid/expired remember token: fall through to the real sessions.
  }

  const shopSession = decodeSession(getCookieValue(cookieHeader, SESSION_COOKIE) ?? undefined, nowMs);
  if (shopSession) {
    const role: BusinessRole = shopSession.role === "admin" ? "admin" : "staff";
    const actor = actorForRole(shopSession.sub, role, null, "shop-session");
    return { to: redirectPathForRole(role), actor };
  }

  const counterSession = verifyCounterSession(
    getCookieValue(cookieHeader, COUNTER_SESSION_COOKIE),
  );
  if (counterSession) {
    if (revocations.isRevoked(counterSession.deviceId)) return null;
    const role: BusinessRole = counterSession.role;
    const actor = actorForRole(
      counterSession.cashierId,
      role,
      counterSession.deviceId,
      "counter-session",
    );
    return { to: redirectPathForRole(role), actor };
  }

  return null;
}
