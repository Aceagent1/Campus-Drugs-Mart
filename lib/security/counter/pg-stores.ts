/**
 * Postgres implementations of the counter identity stores (D-033):
 * `PostgresCashierStore` (CashierStore, pin.ts) and `PostgresDeviceStore`
 * (DeviceStore, device.ts), backed by migration 204
 * (counter_cashiers / counter_devices). Semantics mirror the memory stores;
 * rows are read back from SQL, so a new store instance over the same
 * database sees everything a previous instance wrote (restart survival).
 *
 * All queries are parameterised ($1, $2, ...). Non-UUID ids return
 * null instead of querying a uuid column with a value Postgres would
 * reject (22P02), mirroring PostgresInventoryRepository's id guard.
 */

import type { SqlExecutor } from "@/lib/inventory/postgres-repository";
import type { CounterDeviceRecord, DeviceStore } from "./device";
import type { CashierRecord, CashierStore } from "./pin";

type Row = Record<string, unknown>;

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

function toNum(value: unknown): number {
  if (typeof value === "number") return value;
  if (typeof value === "bigint") return Number(value);
  if (typeof value === "string" && value.trim() !== "") return Number(value);
  return 0;
}

function toBool(value: unknown): boolean {
  return value === true || value === "true" || value === 1;
}

function toStr(value: unknown): string {
  if (typeof value === "string") return value;
  if (value == null) return "";
  return String(value);
}

/** timestamptz values arrive as Date (PGlite) or string (pg); normalise to ISO UTC. */
function toIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string") {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? value : parsed.toISOString();
  }
  if (typeof value === "number") return new Date(value).toISOString();
  return new Date().toISOString();
}

function cashierFromRow(row: Row): CashierRecord {
  return {
    id: toStr(row.id),
    name: toStr(row.name),
    role: toStr(row.role) as CashierRecord["role"],
    pinHash: toStr(row.pin_hash),
    isActive: toBool(row.is_active),
    failedAttempts: toNum(row.failed_attempts),
    lockedUntil: row.locked_until == null ? null : toIso(row.locked_until),
    createdAt: toIso(row.created_at),
  };
}

function deviceFromRow(row: Row): CounterDeviceRecord {
  return {
    id: toStr(row.id),
    name: toStr(row.name),
    invoicePrefix: toStr(row.invoice_prefix),
    secretHash: toStr(row.secret_hash),
    isActive: toBool(row.is_active),
    enrolledAt: toIso(row.enrolled_at),
  };
}

export class PostgresCashierStore implements CashierStore {
  constructor(private readonly executor: SqlExecutor) {}

  public async get(id: string): Promise<CashierRecord | null> {
    if (!isUuid(id)) return null;
    const { rows } = await this.executor.query<Row>(
      "select * from counter_cashiers where id = $1",
      [id],
    );
    return rows.length === 0 ? null : cashierFromRow(rows[0]!);
  }

  public async save(record: CashierRecord): Promise<void> {
    await this.executor.query(
      `insert into counter_cashiers(id, name, role, pin_hash, is_active, failed_attempts, locked_until, created_at)
       values($1, $2, $3, $4, $5, $6, $7::timestamptz, $8::timestamptz)
       on conflict (id) do update set
         name = excluded.name,
         role = excluded.role,
         pin_hash = excluded.pin_hash,
         is_active = excluded.is_active,
         failed_attempts = excluded.failed_attempts,
         locked_until = excluded.locked_until,
         created_at = excluded.created_at`,
      [
        record.id,
        record.name,
        record.role,
        record.pinHash,
        record.isActive,
        record.failedAttempts,
        record.lockedUntil,
        record.createdAt,
      ],
    );
  }

  public async list(): Promise<CashierRecord[]> {
    const { rows } = await this.executor.query<Row>(
      "select * from counter_cashiers order by created_at asc, id asc",
    );
    return rows.map(cashierFromRow);
  }
}

export class PostgresDeviceStore implements DeviceStore {
  constructor(private readonly executor: SqlExecutor) {}

  public async get(id: string): Promise<CounterDeviceRecord | null> {
    if (!isUuid(id)) return null;
    const { rows } = await this.executor.query<Row>(
      "select * from counter_devices where id = $1",
      [id],
    );
    return rows.length === 0 ? null : deviceFromRow(rows[0]!);
  }

  public async save(record: CounterDeviceRecord): Promise<void> {
    await this.executor.query(
      `insert into counter_devices(id, name, invoice_prefix, secret_hash, is_active, enrolled_at)
       values($1, $2, $3, $4, $5, $6::timestamptz)
       on conflict (id) do update set
         name = excluded.name,
         invoice_prefix = excluded.invoice_prefix,
         secret_hash = excluded.secret_hash,
         is_active = excluded.is_active,
         enrolled_at = excluded.enrolled_at`,
      [
        record.id,
        record.name,
        record.invoicePrefix,
        record.secretHash,
        record.isActive,
        record.enrolledAt,
      ],
    );
  }

  public async list(): Promise<CounterDeviceRecord[]> {
    const { rows } = await this.executor.query<Row>(
      "select * from counter_devices order by enrolled_at asc, id asc",
    );
    return rows.map(deviceFromRow);
  }

  public async findByPrefix(prefix: string): Promise<CounterDeviceRecord | null> {
    const { rows } = await this.executor.query<Row>(
      "select * from counter_devices where invoice_prefix = $1 limit 1",
      [prefix],
    );
    return rows.length === 0 ? null : deviceFromRow(rows[0]!);
  }
}

export function createPostgresCounterStores(executor: SqlExecutor): {
  cashiers: CashierStore;
  devices: DeviceStore;
} {
  return {
    cashiers: new PostgresCashierStore(executor),
    devices: new PostgresDeviceStore(executor),
  };
}
