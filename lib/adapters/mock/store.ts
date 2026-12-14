import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { createSeedDb, pickDefaultHeroProductIds, type MockDb } from "@/data/seed";
import { DEFAULT_STOREFRONT_COPY } from "@/lib/domain/storefront-copy";
import { isSealedTotpSecret, sealTotpSecret } from "@/lib/security/crypto";

/**
 * Durable persistence for the app state.
 *
 * Two backends:
 *  - local: atomic JSON file with fsync, backup recovery and fail-fast writes.
 *  - supabase: the whole state is stored in a single Postgres JSONB row and
 *    written with an optimistic compare-and-swap on `version`, so multiple
 *    server instances can never silently overwrite each other.
 *
 * Mutations are still serialised per process; the CAS makes cross-process
 * writes safe as well.
 */

const DB_PATH = process.env.MOCK_DB_PATH ?? path.join(process.cwd(), ".data", "mock-db.json");
const BACKUP_PATH = `${DB_PATH}.bak`;

const SUPABASE_URL = (process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").replace(/\/$/, "");
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
const USE_SUPABASE = (process.env.DATA_ADAPTER ?? "").trim().toLowerCase() === "supabase";

export function configuredMode(): "mock" | "supabase" {
  if (!USE_SUPABASE) return "mock";
  if (!SUPABASE_URL || !SUPABASE_KEY) {
    throw new Error(
      "DATA_ADAPTER=supabase requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY. " +
        "Run the SQL in supabase/migrations/000_app_state.sql, then set both variables.",
    );
  }
  return "supabase";
}

let queue: Promise<unknown> = Promise.resolve();
let cached: { db: MockDb; version: number; mtimeMs: number } | null = null;

function withLock<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isValidDb(value: unknown): value is MockDb {
  if (!value || typeof value !== "object") return false;
  const db = value as Partial<MockDb>;
  return Array.isArray(db.products) && Array.isArray(db.categories) && Boolean(db.settings);
}

function normalize(db: MockDb): MockDb {
  db.referrals ??= [];
  db.referralUses ??= [];
  db.pushSubscriptions ??= [];
  db.notificationLogs ??= [];
  db.auditLogs ??= [];
  db.blockedPhones ??= [];
  db.idempotency ??= [];
  db.rateLimits ??= {};
  db.adminUsers ??= [];
  db.adminSessions ??= [];
  // Databases seeded before recovery codes existed have no hash list. Starting
  // empty is safe: no invented codes are ever accepted.
  for (const admin of db.adminUsers) {
    admin.recoveryCodeHashes ??= [];
  }
  // Prescriptions uploaded before signed upload tokens existed have no key.
  // They remain usable, but every new upload is bound to a checkout attempt.
  for (const prescription of db.prescriptions) {
    prescription.uploadKey ??= null;
  }
  // Keep admin session records bounded: expired records are useless, and a
  // revoked record only needs to survive long enough to explain the sign-out.
  const sessionCutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
  db.adminSessions = db.adminSessions.filter(
    (session) =>
      Date.parse(session.expiresAt) > sessionCutoff &&
      (!session.revokedAt || Date.parse(session.revokedAt) > sessionCutoff),
  );

  // v5: delivery window 20:00–06:00 IST (configurable in settings).
  const fromVersion = Number(db.version ?? 0);
  if (fromVersion < 5) {
    db.settings.deliveryFee = 2000;
    db.settings.deliveryStartHour = 20;
    db.settings.deliveryEndHour = 6;
    db.settings.codEnabled = true;
    db.settings.paymentNote ||= "Cash on delivery only. Pay the delivery partner when your order arrives.";
    db.version = 5;
  }

  // v6: remove invented MRPs and hand-picked bestsellers. Offers and
  // bestsellers must come from real data (owner-recorded MRP / order volume).
  if (fromVersion < 6) {
    for (const product of db.products) {
      if (product.mrp > product.price) product.mrp = product.price;
      product.isBestseller = false;
    }
    db.version = 6;
  }

  // v7: cash on delivery is the only customer payment path. Online gateway
  // copy is kept for future use but is never enabled by default.
  if (fromVersion < 7) {
    db.settings.codEnabled = true;
    db.settings.paymentNote =
      "Cash on delivery only. Pay the delivery partner when your order arrives.";
    db.settings.announcement =
      "Cash on delivery only. Flat ₹20 delivery to every hostel. Order window: 8:00 PM – 6:00 AM.";
    db.version = 7;
  }

  // v8: repair databases flipped to online-primary by the earlier migration.
  if (fromVersion < 8) {
    db.settings.codEnabled = true;
    db.settings.paymentNote =
      "Cash on delivery only. Pay the delivery partner when your order arrives.";
    db.settings.announcement =
      "Cash on delivery only. Flat ₹20 delivery to every hostel. Order window: 8:00 PM – 6:00 AM.";
    db.version = 8;
  }

  // v9: delivery codes are opt-in and ETAs start at 30 min.
  if (fromVersion < 9) {
    db.settings.codEnabled = true;
    db.settings.requireDeliveryOtp = false;
    db.settings.minEtaMinutes = 30;
    db.settings.etaOptions = [30, 45, 60, 90];
    db.settings.paymentNote = "Pay the delivery partner when your order arrives.";
    db.settings.announcement = "Flat ₹20 delivery to every hostel. Order window: 8:00 PM – 6:00 AM.";
    db.version = 9;
  }

  // v10: cash on delivery is the only payment path.
  if (fromVersion < 10) {
    db.settings.codEnabled = true;
    db.settings.paymentNote = "Pay the delivery partner when your order arrives.";
    db.version = 10;
  }

  // v11: the pilot requires the delivery code by default. Runs once for older
  // databases; after this the owner can still turn it off in settings.
  if (fromVersion < 11) {
    db.settings.requireDeliveryOtp = true;
    db.version = 11;
  }

  // v12: encrypt the admin TOTP seed at rest. New writes are sealed by the
  // adapter; this migrates databases created before that change.
  if (fromVersion < 12) {
    for (const admin of db.adminUsers) {
      if (admin.totpSecret && !isSealedTotpSecret(admin.totpSecret)) {
        admin.totpSecret = sealTotpSecret(admin.totpSecret);
      }
    }
    db.version = 12;
  }

  // v13 (D-028): exact legacy COD defaults -> neutral payment wording.
  // Only the shipped default strings are upgraded; owner-customised copy
  // (editable in Admin -> Settings) is never touched.
  if (fromVersion < 13) {
    if (
      db.settings.paymentNote === "Cash on delivery only. Pay the delivery partner when your order arrives."
    ) {
      db.settings.paymentNote = "Amount payable at checkout.";
    }
    if (
      db.settings.announcement ===
      "Cash on delivery only. Flat ₹20 delivery to every hostel. Order window: 8:00 PM – 6:00 AM."
    ) {
      db.settings.announcement =
        "Flat ₹20 delivery to every hostel. Order window: 8:00 PM – 6:00 AM.";
    }
    const copy = db.settings.storefrontCopy;
    if (copy) {
      if (copy.trustPaymentTitle === "Cash on delivery") {
        copy.trustPaymentTitle = DEFAULT_STOREFRONT_COPY.trustPaymentTitle;
      }
      if (copy.trustPaymentHint === "pay at your gate" || copy.trustPaymentHint === "pay when your order arrives") {
        copy.trustPaymentHint = DEFAULT_STOREFRONT_COPY.trustPaymentHint;
      }
    }
    db.version = 13;
  }

  db.settings.deliveryFee ??= 2000;
  db.settings.deliveryStartHour ??= 20;
  db.settings.deliveryEndHour ??= 6;
  db.settings.themeId ??= "midnight";
  db.settings.codEnabled ??= true;
  db.settings.requireDeliveryOtp ??= true;
  db.settings.requireDeliveryAcceptance ??= false;
  db.settings.minEtaMinutes ??= 30;
  db.settings.etaOptions = (Array.isArray(db.settings.etaOptions) ? db.settings.etaOptions : [])
    .map(Number)
    .filter((minutes) => Number.isFinite(minutes) && minutes >= db.settings.minEtaMinutes);
  if (db.settings.etaOptions.length === 0) db.settings.etaOptions = [30, 45, 60, 90];
  db.settings.paymentNote ||= "Pay the delivery partner when your order arrives.";
  db.settings.storefrontCopy = {
    ...DEFAULT_STOREFRONT_COPY,
    ...(db.settings.storefrontCopy ?? {}),
  };
  // The shipped footer/announcement used to claim "Online payment only", which
  // is false as soon as the owner enables cash on delivery. Upgrade only the
  // exact old defaults; custom owner copy is never touched.
  const LEGACY_ONLINE_ONLY =
    "Online payment only. Flat ₹20 delivery to every hostel. Order window: 8:00 PM – 6:00 AM.";
  if (db.settings.storefrontCopy.footerNote === LEGACY_ONLINE_ONLY) {
    db.settings.storefrontCopy.footerNote = DEFAULT_STOREFRONT_COPY.footerNote;
  }
  if (db.settings.announcement === LEGACY_ONLINE_ONLY) {
    db.settings.announcement = DEFAULT_STOREFRONT_COPY.footerNote;
  }
  // Curated hero selection: keep it in memory when an older database has none.
  // It is persisted with the next settings write; the data file is never edited
  // out-of-band.
  if (!Array.isArray(db.settings.heroProductIds) || db.settings.heroProductIds.length === 0) {
    db.settings.heroProductIds = pickDefaultHeroProductIds(db.products);
  }
  for (const order of db.orders) {
    order.paymentStatus ??= order.paymentMode === "cod" ? "cod_due" : order.paidAt ? "paid" : "pending";
    order.paymentProvider ??= null;
    order.paymentRef ??= null;
    order.paymentId ??= null;
    order.paymentUtr ??= null;
    order.paidAt ??= null;
    order.refundedAt ??= null;
    order.refundRef ??= null;
    order.paymentPendingAt ??= null;
  }

  return db;
}

/* ------------------------------ Supabase ------------------------------ */

async function supabaseFetch(pathname: string, init: RequestInit, timeoutMs = 10_000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(`${SUPABASE_URL}/rest/v1/${pathname}`, {
      ...init,
      signal: controller.signal,
      headers: {
        apikey: SUPABASE_KEY,
        Authorization: `Bearer ${SUPABASE_KEY}`,
        "Content-Type": "application/json",
        ...(init.headers ?? {}),
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

async function loadFromSupabase(): Promise<{ db: MockDb; version: number }> {
  const response = await supabaseFetch("app_state?id=eq.true&select=data,version", { method: "GET" });
  if (!response.ok) throw new Error(`Supabase state read failed: ${response.status}`);
  const rows = (await response.json()) as { data: MockDb; version: number }[];
  if (rows.length === 0) {
    // First run: seed and create the row.
    const seeded = normalize(createSeedDb());
    const created = await supabaseFetch("app_state", {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({ id: true, data: seeded, version: 0 }),
    });
    if (!created.ok) throw new Error(`Supabase state init failed: ${created.status}`);
    return { db: seeded, version: 0 };
  }
  const row = rows[0]!;
  if (!isValidDb(row.data)) throw new Error("Supabase app_state contains an invalid database");
  return { db: normalize(row.data), version: row.version ?? 0 };
}

async function saveToSupabase(db: MockDb, expectedVersion: number): Promise<number> {
  const nextVersion = expectedVersion + 1;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const response = await supabaseFetch(`app_state?id=eq.true&version=eq.${expectedVersion}`, {
      method: "PATCH",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({ data: db, version: nextVersion, updated_at: new Date().toISOString() }),
    });
    if (!response.ok) throw new Error(`Supabase state write failed: ${response.status}`);
    const rows = (await response.json()) as { version: number }[];
    if (rows.length > 0) return nextVersion;
    // Someone else wrote first: reload and retry with their version.
    const fresh = await loadFromSupabase();
    cached = { db: fresh.db, version: fresh.version, mtimeMs: Date.now() };
    expectedVersion = fresh.version;
    await sleep(20 * (attempt + 1));
  }
  throw new Error("Supabase state write failed: too many concurrent updates");
}

/* ------------------------------- Local -------------------------------- */

async function persistLocal(db: MockDb): Promise<void> {
  const json = JSON.stringify(db, null, 2);
  await fs.mkdir(/* turbopackIgnore: true */ path.dirname(DB_PATH), { recursive: true });
  const tmp = `${DB_PATH}.${process.pid}.${randomUUID()}.tmp`;
  const handle = await fs.open(/* turbopackIgnore: true */ tmp, "w");
  try {
    await handle.writeFile(json, "utf8");
    await handle.sync();
  } finally {
    await handle.close();
  }

  // Windows can hold the target file briefly locked; retry the atomic rename,
  // then fall back to an in-place fsynced write. Only throw if both fail.
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    try {
      await fs.rename(/* turbopackIgnore: true */ tmp, DB_PATH);
      cached = { db, version: 0, mtimeMs: (await fs.stat(/* turbopackIgnore: true */ DB_PATH)).mtimeMs };
      await fs.writeFile(/* turbopackIgnore: true */ BACKUP_PATH, json, "utf8").catch(() => undefined);
      return;
    } catch (error) {
      lastError = error;
      await sleep(25 * (attempt + 1));
    }
  }

  try {
    const handle = await fs.open(/* turbopackIgnore: true */ DB_PATH, "w");
    try {
      await handle.writeFile(json, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fs.unlink(/* turbopackIgnore: true */ tmp).catch(() => undefined);
    cached = { db, version: 0, mtimeMs: (await fs.stat(/* turbopackIgnore: true */ DB_PATH)).mtimeMs };
    await fs.writeFile(/* turbopackIgnore: true */ BACKUP_PATH, json, "utf8").catch(() => undefined);
    return;
  } catch (error) {
    lastError = error;
    await fs.unlink(/* turbopackIgnore: true */ tmp).catch(() => undefined);
  }
  throw new Error(`Could not persist database: ${String(lastError)}`);
}

async function loadLocal(): Promise<MockDb> {
  const stat = await fs.stat(/* turbopackIgnore: true */ DB_PATH);
  if (cached && cached.mtimeMs === stat.mtimeMs) return cached.db;
  const raw = await fs.readFile(/* turbopackIgnore: true */ DB_PATH, "utf8");
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    // Try the backup before giving up — never silently reseed live data.
    try {
      const backup = await fs.readFile(/* turbopackIgnore: true */ BACKUP_PATH, "utf8");
      parsed = JSON.parse(backup);
    } catch {
      throw new Error("Database file is corrupt and no valid backup exists. Restore .data/mock-db.json manually.");
    }
  }
  if (!isValidDb(parsed)) throw new Error("Database file is invalid. Restore .data/mock-db.json manually.");
  const db = normalize(parsed as MockDb);
  cached = { db, version: 0, mtimeMs: stat.mtimeMs };
  return db;
}

async function seedLocal(): Promise<MockDb> {
  const seeded = normalize(createSeedDb());
  await persistLocal(seeded);
  return seeded;
}

/* ------------------------------ Public API ---------------------------- */

async function loadState(): Promise<{ db: MockDb; version: number }> {
  if (configuredMode() === "supabase") {
    if (cached && cached.db) return { db: cached.db, version: cached.version };
    const state = await loadFromSupabase();
    cached = { db: state.db, version: state.version, mtimeMs: Date.now() };
    return state;
  }
  try {
    const db = await loadLocal();
    return { db, version: 0 };
  } catch (error) {
    // A missing file on first run is fine; corruption is not.
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { db: await seedLocal(), version: 0 };
    }
    throw error;
  }
}

async function persistState(db: MockDb, version: number): Promise<void> {
  if (configuredMode() === "supabase") {
    const next = await saveToSupabase(db, version);
    if (cached) cached.version = next;
    return;
  }
  await persistLocal(db);
}

/** Snapshot for rollback when a mutation fails to persist. */
function snapshot(db: MockDb): string {
  return JSON.stringify(db);
}

export async function readDb<T>(fn: (db: MockDb) => T): Promise<T> {
  const { db } = await loadState();
  return fn(db);
}

export async function mutateDb<T>(fn: (db: MockDb) => T): Promise<T> {
  return withLock(async () => {
    const { db, version } = await loadState();
    const before = snapshot(db);
    let result: T;
    try {
      result = fn(db);
      await persistState(db, version);
      return result;
    } catch (error) {
      // Roll back in-memory changes so nothing is "placed" that was not saved.
      const rolledBack = JSON.parse(before) as MockDb;
      if (cached) cached.db = rolledBack;
      throw error;
    }
  });
}

export async function resetDb(): Promise<void> {
  if (process.env.E2E_MODE !== "1") {
    throw new Error("resetDb is only allowed when E2E_MODE=1");
  }
  await withLock(async () => {
    const seeded = normalize(createSeedDb());
    await persistState(seeded, 0);
    cached = { db: seeded, version: 0, mtimeMs: Date.now() };
  });
}

export function dbFilePath(): string {
  return DB_PATH;
}
