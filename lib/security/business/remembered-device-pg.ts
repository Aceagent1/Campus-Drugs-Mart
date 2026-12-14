/**
 * Postgres-backed remembered-device registry (migration 207, D-039).
 *
 * The registry contract (lib/security/business/remember-device.ts) is
 * SYNCHRONOUS — login-time registration and redirect resolution read it
 * inline — so this implementation keeps an in-memory cache and treats
 * Postgres as write-through persistence:
 *
 * - The constructor starts an async load of every row into the cache.
 *   `ready()` resolves when that load has finished (async callers such as
 *   the devices settings route await it before listing). Load errors are
 *   logged and swallowed: the registry starts with whatever is cached
 *   (empty) and login/redirect checks never break because of the store.
 * - `register()` / `revoke()` update the cache synchronously, then queue
 *   an upsert / revoked_at UPDATE behind all earlier writes (a serial
 *   write chain, so a revoke can never overtake its register). Write
 *   failures are logged and swallowed the same way.
 * - `flush()` resolves once every queued write has completed, for
 *   callers that must not return before a revocation is durable.
 * - Row<->record mapping converts ms epochs to timestamptz at this edge
 *   (same helpers as PostgresHubOwnerStore in hub-owner.ts).
 *
 * Cache coherence on warm-up: rows loaded from Postgres only fill cache
 * gaps — a device registered or revoked locally while the load ran wins
 * over the loaded snapshot, and revocations union (revoked is monotonic;
 * re-registering never clears a revocation, matching the in-memory
 * registry).
 */
import type { SqlExecutor } from "@/lib/inventory/postgres-repository";
import {
  deviceKindForRole,
  normalizeBusinessRole,
  type BusinessRole,
  type DeviceKind,
  type RememberedDeviceRecord,
  type RememberedDeviceRegistry,
  type RememberedDeviceView,
} from "./remember-device";

type Row = Record<string, unknown>;

function toStr(value: unknown): string {
  if (typeof value === "string") return value;
  if (value == null) return "";
  return String(value);
}

function optStr(value: unknown): string | null {
  return value == null ? null : toStr(value);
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

const DEVICE_KINDS = new Set<string>(["owner", "counter", "staff"]);

function recordFromRow(row: Row): RememberedDeviceRecord | null {
  const role = normalizeBusinessRole(row.role);
  if (!role) return null;
  const kindValue = toStr(row.device_kind);
  const deviceKind: DeviceKind = DEVICE_KINDS.has(kindValue)
    ? (kindValue as DeviceKind)
    : deviceKindForRole(role);
  const label = optStr(row.label);
  return {
    deviceId: toStr(row.device_id),
    actorId: toStr(row.actor_id),
    role: role as BusinessRole,
    deviceKind,
    ...(label ? { label } : {}),
    issuedAtMs: toMs(row.issued_at),
    expiresAtMs: toMs(row.expires_at),
  };
}

export class PostgresRememberedDeviceRegistry implements RememberedDeviceRegistry {
  private readonly records = new Map<string, RememberedDeviceRecord>();
  private readonly revocations = new Set<string>();
  private readonly readyPromise: Promise<void>;
  private writeTail: Promise<void> = Promise.resolve();

  constructor(private readonly executor: SqlExecutor) {
    // Load first; queued writes chain behind it so DB writes stay in the
    // order register()/revoke() were called relative to the warm-up.
    this.readyPromise = this.load().catch((error: unknown) => {
      console.error(
        "[remember-device] failed to load remembered devices from Postgres; starting with an empty cache",
        error,
      );
    });
    this.writeTail = this.readyPromise;
  }

  /** Resolves once the initial Postgres load has finished (never rejects). */
  ready(): Promise<void> {
    return this.readyPromise;
  }

  /** Resolves once every queued persistence write has completed. */
  async flush(): Promise<void> {
    let tail = this.writeTail;
    await tail;
    while (tail !== this.writeTail) {
      tail = this.writeTail;
      await tail;
    }
  }

  register(record: RememberedDeviceRecord): void {
    this.records.set(record.deviceId, { ...record });
    const snapshot = { ...record };
    this.enqueueWrite(() =>
      this.executor.query(
        `insert into remembered_devices(device_id, actor_id, role, device_kind, label, issued_at, expires_at, revoked_at)
         values($1, $2, $3, $4, $5, $6::timestamptz, $7::timestamptz, null)
         on conflict (device_id) do update set
           actor_id = excluded.actor_id,
           role = excluded.role,
           device_kind = excluded.device_kind,
           label = excluded.label,
           issued_at = excluded.issued_at,
           expires_at = excluded.expires_at`,
        [
          snapshot.deviceId,
          snapshot.actorId,
          snapshot.role,
          snapshot.deviceKind,
          snapshot.label ?? null,
          new Date(snapshot.issuedAtMs).toISOString(),
          new Date(snapshot.expiresAtMs).toISOString(),
        ],
      ),
    );
  }

  get(deviceId: string): RememberedDeviceView | null {
    const record = this.records.get(deviceId);
    if (!record) return null;
    return { ...record, revoked: this.revocations.has(record.deviceId) };
  }

  list(actorId?: string): RememberedDeviceView[] {
    return [...this.records.values()]
      .filter((record) => !actorId || record.actorId === actorId)
      .map((record) => ({ ...record, revoked: this.revocations.has(record.deviceId) }))
      .sort((a, b) => b.issuedAtMs - a.issuedAtMs);
  }

  revoke(deviceId: string): boolean {
    const id = deviceId.trim();
    if (!id) return false;
    this.revocations.add(id);
    this.enqueueWrite(() =>
      this.executor.query(
        "update remembered_devices set revoked_at = coalesce(revoked_at, $2::timestamptz) where device_id = $1",
        [id, new Date().toISOString()],
      ),
    );
    return this.records.has(id) || this.revocations.has(id);
  }

  isRevoked(deviceId: string): boolean {
    return this.revocations.has(deviceId);
  }

  private async load(): Promise<void> {
    const { rows } = await this.executor.query<Row>(
      "select device_id, actor_id, role, device_kind, label, issued_at, expires_at, revoked_at from remembered_devices",
    );
    for (const row of rows) {
      const record = recordFromRow(row);
      if (!record || !record.deviceId) continue;
      // Local writes made while the load ran win over the snapshot;
      // revocations union (see file header).
      if (!this.records.has(record.deviceId)) {
        this.records.set(record.deviceId, record);
      }
      if (row.revoked_at != null) {
        this.revocations.add(record.deviceId);
      }
    }
  }

  private enqueueWrite(operation: () => Promise<unknown>): void {
    this.writeTail = this.writeTail
      .then(operation)
      .then(
        () => undefined,
        (error: unknown) => {
          console.error("[remember-device] failed to persist remembered device change", error);
        },
      );
  }
}
