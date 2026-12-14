/**
 * Cashier identity for the counter: 4–6 digit PIN, scrypt-hashed (same
 * primitive as the existing admin/staff passwords in lib/security/crypto.ts),
 * with per-cashier lockout after repeated failures.
 *
 * Storage is behind `CashierStore` so the memory implementation (tests/dev)
 * can be swapped for Postgres without changing callers.
 */

import crypto from "node:crypto";
import { hashPassword, verifyPassword } from "@/lib/security/counter/compat";
import type { CounterRole } from "./permissions";

export interface CashierRecord {
  id: string;
  name: string;
  role: Exclude<CounterRole, "owner">;
  pinHash: string;
  isActive: boolean;
  failedAttempts: number;
  lockedUntil: string | null;
  createdAt: string;
}

export interface CashierStore {
  get(id: string): Promise<CashierRecord | null>;
  save(record: CashierRecord): Promise<void>;
  list(): Promise<CashierRecord[]>;
}

export const PIN_MIN_LENGTH = 4;
export const PIN_MAX_LENGTH = 6;
export const MAX_PIN_ATTEMPTS = 5;
export const PIN_LOCK_MS = 5 * 60_000;

export function assertValidPin(pin: string): void {
  if (!new RegExp(`^\\d{${PIN_MIN_LENGTH},${PIN_MAX_LENGTH}}$`).test(pin)) {
    throw new Error(`PIN must be ${PIN_MIN_LENGTH}–${PIN_MAX_LENGTH} digits.`);
  }
  // Trivial PINs are refused at enrolment (not at login, so existing ones still work).
  if (/^(\d)\1+$/.test(pin) || ["1234", "12345", "123456", "0000", "1111"].includes(pin)) {
    throw new Error("PIN is too easy to guess. Choose a different one.");
  }
}

export async function createCashier(input: {
  name: string;
  role: "manager" | "cashier";
  pin: string;
}): Promise<CashierRecord> {
  assertValidPin(input.pin);
  const trimmed = input.name.trim();
  if (!trimmed) throw new Error("Cashier name is required.");
  return {
    id: crypto.randomUUID(),
    name: trimmed,
    role: input.role,
    pinHash: await hashPassword(input.pin),
    isActive: true,
    failedAttempts: 0,
    lockedUntil: null,
    createdAt: new Date().toISOString(),
  };
}

export type PinLoginResult =
  | { ok: true; cashier: CashierRecord }
  | { ok: false; reason: "invalid" | "locked" | "inactive"; lockedUntil?: string };

/** Verifies a PIN. Failed attempts are persisted; 5 failures lock for 5 minutes. */
export async function loginWithPin(
  store: CashierStore,
  cashierId: string,
  pin: string,
  now = new Date()
): Promise<PinLoginResult> {
  const cashier = await store.get(cashierId);
  if (!cashier || !cashier.isActive) return { ok: false, reason: "inactive" };

  if (cashier.lockedUntil && Date.parse(cashier.lockedUntil) > now.getTime()) {
    return { ok: false, reason: "locked", lockedUntil: cashier.lockedUntil };
  }

  const valid = await verifyPassword(pin, cashier.pinHash);
  if (!valid) {
    const failedAttempts = cashier.failedAttempts + 1;
    const locked = failedAttempts >= MAX_PIN_ATTEMPTS;
    await store.save({
      ...cashier,
      failedAttempts: locked ? 0 : failedAttempts,
      lockedUntil: locked ? new Date(now.getTime() + PIN_LOCK_MS).toISOString() : null,
    });
    return locked
      ? { ok: false, reason: "locked", lockedUntil: new Date(now.getTime() + PIN_LOCK_MS).toISOString() }
      : { ok: false, reason: "invalid" };
  }

  if (cashier.failedAttempts !== 0 || cashier.lockedUntil !== null) {
    await store.save({ ...cashier, failedAttempts: 0, lockedUntil: null });
  }
  return { ok: true, cashier };
}

export class MemoryCashierStore implements CashierStore {
  private readonly records = new Map<string, CashierRecord>();

  public async get(id: string): Promise<CashierRecord | null> {
    return this.records.get(id) ?? null;
  }

  public async save(record: CashierRecord): Promise<void> {
    this.records.set(record.id, record);
  }

  public async list(): Promise<CashierRecord[]> {
    return [...this.records.values()];
  }
}
