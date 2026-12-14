/**
 * Hub owner credential (D-019): the one-time phone + password set up at
 * /api/hub/setup, tried FIRST by /api/hub/login (before the existing
 * admin-password and staff-PIN paths). The admin panel still requires the
 * full TOTP-verified shop admin session — a hub-owner login only ever
 * mints a hub session (lib/security/business/hub-session.ts).
 *
 * Storage is behind `HubOwnerStore`: `MemoryHubOwnerStore` below
 * (dev/tests, process-global via globalThis like the other dev stores)
 * and `PostgresHubOwnerStore` over migration 204's `counter_hub_owner`
 * table (D-033). `getHubOwnerStore()` selects Postgres when
 * DATABASE_URL is set, memory otherwise; callers ignore the choice.
 *
 * The memory record lives only in this process (resets on restart),
 * which also means `setupRequired` becomes true again after a restart,
 * so production setup stays gated behind a verified admin session
 * (see app/api/hub/setup/route.ts) regardless of backing store.
 *
 * Passwords are scrypt-hashed with the project's SYNC
 * hashPassword/verifyPassword (lib/auth/credentials.ts) — never stored
 * or logged in plaintext.
 */
import { hashPassword, verifyPassword } from "@/lib/auth/credentials";
import { createPgSqlExecutor } from "@/lib/inventory/pg-pool";
import type { SqlExecutor } from "@/lib/inventory/postgres-repository";

export interface HubOwnerRecord {
  /** Normalised 10-digit Indian mobile (see normalizePhone). */
  phoneDigits: string;
  /** scrypt hash from lib/auth/credentials hashPassword. Never plaintext. */
  passwordHash: string;
  /** Creation time, ms epoch. */
  createdAt: number;
  failedAttempts: number;
  /** Lock expiry, ms epoch, or null when not locked. */
  lockedUntil: number | null;
}

export interface HubOwnerStore {
  get(): Promise<HubOwnerRecord | null>;
  set(record: HubOwnerRecord): Promise<void>;
  clear(): Promise<void>;
}

/** 5 failed attempts -> 15 minute lock, mirroring admin login (lib/services/auth). */
export const HUB_OWNER_MAX_ATTEMPTS = 5;
export const HUB_OWNER_LOCK_MS = 15 * 60 * 1000;
export const HUB_OWNER_MIN_PASSWORD_LENGTH = 8;

export class MemoryHubOwnerStore implements HubOwnerStore {
  private record: HubOwnerRecord | null = null;

  async get(): Promise<HubOwnerRecord | null> {
    // Return a copy so callers can never mutate the stored record except
    // through set() (attempt counting persists explicitly via set).
    return this.record ? { ...this.record } : null;
  }

  async set(record: HubOwnerRecord): Promise<void> {
    this.record = { ...record };
  }

  async clear(): Promise<void> {
    this.record = null;
  }
}

type Row = Record<string, unknown>;

function toNum(value: unknown): number {
  if (typeof value === "number") return value;
  if (typeof value === "bigint") return Number(value);
  if (typeof value === "string" && value.trim() !== "") return Number(value);
  return 0;
}

function toStr(value: unknown): string {
  if (typeof value === "string") return value;
  if (value == null) return "";
  return String(value);
}

/** timestamptz -> ms epoch (Date from PGlite, string from pg). */
function toMs(value: unknown): number {
  if (value instanceof Date) return value.getTime();
  if (typeof value === "number") return value;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  return 0;
}

/**
 * Postgres-backed hub owner (migration 204, `counter_hub_owner`):
 * a singleton row (id = 1) holding the phone + scrypt hash + lockout
 * counters. Record ms epochs convert to timestamptz at this edge.
 * All queries are parameterised.
 */
export class PostgresHubOwnerStore implements HubOwnerStore {
  constructor(private readonly executor: SqlExecutor) {}

  async get(): Promise<HubOwnerRecord | null> {
    const { rows } = await this.executor.query<Row>(
      "select phone_digits, password_hash, failed_attempts, locked_until, created_at from counter_hub_owner where id = 1",
    );
    if (rows.length === 0) return null;
    const row = rows[0]!;
    return {
      phoneDigits: toStr(row.phone_digits),
      passwordHash: toStr(row.password_hash),
      createdAt: toMs(row.created_at),
      failedAttempts: toNum(row.failed_attempts),
      lockedUntil: row.locked_until == null ? null : toMs(row.locked_until),
    };
  }

  async set(record: HubOwnerRecord): Promise<void> {
    await this.executor.query(
      `insert into counter_hub_owner(id, phone_digits, password_hash, failed_attempts, locked_until, created_at)
       values(1, $1, $2, $3, $4::timestamptz, $5::timestamptz)
       on conflict (id) do update set
         phone_digits = excluded.phone_digits,
         password_hash = excluded.password_hash,
         failed_attempts = excluded.failed_attempts,
         locked_until = excluded.locked_until,
         created_at = excluded.created_at`,
      [
        record.phoneDigits,
        record.passwordHash,
        record.failedAttempts,
        record.lockedUntil === null ? null : new Date(record.lockedUntil).toISOString(),
        new Date(record.createdAt).toISOString(),
      ],
    );
  }

  async clear(): Promise<void> {
    await this.executor.query("delete from counter_hub_owner where id = 1");
  }
}

type HubOwnerGlobals = {
  __cdmHubOwnerStore?: MemoryHubOwnerStore;
  __cdmHubOwnerPgStore?: PostgresHubOwnerStore;
  __cdmHubOwnerPgDatabaseUrl?: string;
};

function globals(): HubOwnerGlobals {
  return globalThis as HubOwnerGlobals;
}

/**
 * Process-wide default store (survives dev HMR via globalThis, like the
 * remembered-device registry). When DATABASE_URL is set the Postgres
 * store (migration 204) is used and reused until the URL changes;
 * otherwise the in-memory singleton — see the file header.
 *
 * Layering: pg-pool imports only `pg` and postgres-repository types,
 * and the SqlExecutor import here is type-only, so no cycle arises.
 */
export function getHubOwnerStore(): HubOwnerStore {
  const store = globals();
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (databaseUrl) {
    if (!store.__cdmHubOwnerPgStore || store.__cdmHubOwnerPgDatabaseUrl !== databaseUrl) {
      store.__cdmHubOwnerPgStore = new PostgresHubOwnerStore(
        createPgSqlExecutor(databaseUrl),
      );
      store.__cdmHubOwnerPgDatabaseUrl = databaseUrl;
    }
    return store.__cdmHubOwnerPgStore;
  }
  store.__cdmHubOwnerStore ??= new MemoryHubOwnerStore();
  return store.__cdmHubOwnerStore;
}

/**
 * Strip non-digits, keep the last 10, and validate an Indian mobile
 * (/^[6-9]\d{9}$/, same rule as lib/services/auth). Null when invalid.
 */
export function normalizePhone(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const digits = value.replace(/\D/g, "").slice(-10);
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}

function isSequentialDigits(password: string): boolean {
  if (!/^\d+$/.test(password)) return false;
  let ascending = true;
  let descending = true;
  for (let i = 1; i < password.length; i += 1) {
    const diff = Number(password[i]) - Number(password[i - 1]);
    if (diff !== 1) ascending = false;
    if (diff !== -1) descending = false;
  }
  return ascending || descending;
}

/** True when the password satisfies the hub-owner rules below. */
export function isStrongHubPassword(password: unknown): password is string {
  if (typeof password !== "string") return false;
  if (password.length < HUB_OWNER_MIN_PASSWORD_LENGTH) return false;
  // PIN-style trivials: every character the same ("aaaaaaaa", "11111111"),
  // or a plain sequential digit run ("12345678", "87654321").
  if (/^(.)\1*$/.test(password)) return false;
  if (isSequentialDigits(password)) return false;
  return true;
}

/**
 * Throws unless `password` is a string of at least 8 characters that is
 * not a PIN-style trivial (all-same-character or a sequential digit run).
 */
export function assertStrongHubPassword(password: unknown): asserts password is string {
  if (typeof password !== "string" || password.length < HUB_OWNER_MIN_PASSWORD_LENGTH) {
    throw new Error(
      `Hub password must be at least ${HUB_OWNER_MIN_PASSWORD_LENGTH} characters long.`,
    );
  }
  if (/^(.)\1*$/.test(password) || isSequentialDigits(password)) {
    throw new Error("Hub password is too easy to guess. Choose a different one.");
  }
}

function nowMs(now: Date | number | undefined): number {
  if (now === undefined) return Date.now();
  return now instanceof Date ? now.getTime() : now;
}

/**
 * Build a fresh hub-owner record from a validated phone + password,
 * hashing the password sync (lib/auth/credentials). Throws on an
 * invalid phone or a weak password.
 */
export function createHubOwnerRecord(
  phone: unknown,
  password: unknown,
  now?: Date | number,
): HubOwnerRecord {
  const phoneDigits = normalizePhone(phone);
  if (!phoneDigits) throw new Error("Enter a valid 10-digit mobile number.");
  assertStrongHubPassword(password);
  return {
    phoneDigits,
    passwordHash: hashPassword(password),
    createdAt: nowMs(now),
    failedAttempts: 0,
    lockedUntil: null,
  };
}

export type VerifyHubOwnerResult =
  | { ok: true; record: HubOwnerRecord }
  | {
      ok: false;
      reason: "unset" | "invalid" | "locked" | "wrong_phone";
      lockedUntil?: number | null;
    };

/**
 * Verify a hub-owner password against the store. Mirrors the counter PIN
 * login (lib/security/counter/pin.ts) with the admin lockout constants:
 *
 * - no record            -> { ok:false, reason:"unset" }
 * - phone does not match -> { ok:false, reason:"wrong_phone" }; the
 *   attempt is NOT counted, so the caller may fall through to the
 *   admin/staff paths with a different phone.
 * - currently locked     -> { ok:false, reason:"locked" } (no attempt
 *   counted, password not even checked).
 * - wrong password       -> attempts are incremented and persisted via
 *   store.set; the attempt that reaches HUB_OWNER_MAX_ATTEMPTS locks
 *   for HUB_OWNER_LOCK_MS and itself reports "locked". An expired lock
 *   resets the counter first (admin's effectiveAttempts rule), so one
 *   wrong try after expiry does not re-lock forever.
 * - correct password     -> counters cleared and persisted; { ok:true }.
 */
export async function verifyHubOwnerPassword(
  store: HubOwnerStore,
  phone: unknown,
  password: unknown,
  now?: Date | number,
): Promise<VerifyHubOwnerResult> {
  const record = await store.get();
  if (!record) return { ok: false, reason: "unset" };

  const digits = normalizePhone(phone);
  if (!digits || digits !== record.phoneDigits) return { ok: false, reason: "wrong_phone" };

  const nowValue = nowMs(now);
  if (record.lockedUntil !== null && record.lockedUntil > nowValue) {
    return { ok: false, reason: "locked", lockedUntil: record.lockedUntil };
  }

  const candidate = typeof password === "string" ? password : "";
  if (!verifyPassword(candidate, record.passwordHash)) {
    const lockExpired =
      record.lockedUntil !== null && record.lockedUntil <= nowValue;
    const baseAttempts =
      lockExpired && record.failedAttempts >= HUB_OWNER_MAX_ATTEMPTS
        ? 0
        : record.failedAttempts;
    const failedAttempts = baseAttempts + 1;
    const locked = failedAttempts >= HUB_OWNER_MAX_ATTEMPTS;
    const lockedUntil = locked ? nowValue + HUB_OWNER_LOCK_MS : null;
    await store.set({
      ...record,
      failedAttempts: locked ? 0 : failedAttempts,
      lockedUntil,
    });
    return locked
      ? { ok: false, reason: "locked", lockedUntil }
      : { ok: false, reason: "invalid" };
  }

  if (record.failedAttempts !== 0 || record.lockedUntil !== null) {
    const cleared: HubOwnerRecord = { ...record, failedAttempts: 0, lockedUntil: null };
    await store.set(cleared);
    return { ok: true, record: cleared };
  }
  return { ok: true, record: { ...record } };
}
