/**
 * Process-wide counter services. One instance per server process.
 *
 * Selection (D-033): when DATABASE_URL is set (trim non-empty) and DEMO_MODE
 * is off, the counter runs on Postgres — PostgresInventoryRepository over a
 * pg pool (lib/inventory/pg-pool.ts) plus S2's Postgres cashier/device
 * stores — so sales/stock survive a restart. Otherwise (dev/tests/demo) the
 * memory stores are used exactly as before. The production launch guard
 * receives the truthful `isMemoryRepository` from this actual selection and
 * runs BEFORE anything is constructed.
 */

import { MemoryInventoryRepository } from "./memory-repository";
import { PostgresInventoryRepository } from "./postgres-repository";
import { createPgSqlExecutor, type PgSqlExecutor } from "./pg-pool";
import type { InventoryRepository } from "./repository";
import { MemoryCashierStore, createCashier, type CashierStore } from "@/lib/security/counter/pin";
import { MemoryDeviceStore, enrollDevice, type DeviceStore } from "@/lib/security/counter/device";
import { createPostgresCounterStores } from "@/lib/security/counter/pg-stores";
import { assertCounterProductionReady } from "@/lib/security/counter/launch-guard";

export interface CounterServices {
  repo: InventoryRepository;
  cashiers: CashierStore;
  devices: DeviceStore;
}

const globalForCounter = globalThis as typeof globalThis & {
  __cdmCounterServices?: CounterServices;
  __cdmCounterPgExecutor?: PgSqlExecutor;
};

/** Truthful selection predicate (D-033): Postgres iff DATABASE_URL set and DEMO_MODE off. */
function shouldUsePostgresCounter(): boolean {
  const databaseUrl = (process.env.DATABASE_URL ?? "").trim();
  const demoOn = (process.env.DEMO_MODE ?? "").trim().toLowerCase() === "true";
  return databaseUrl.length > 0 && !demoOn;
}

export function getCounterServices(): CounterServices {
  const usePostgres = shouldUsePostgresCounter();
  // Production launch guard (B4): refuse to run the counter on unsafe settings
  // (memory repo, DEMO_MODE, weak/missing secrets, demo escape hatch set).
  // assertCounterProductionReady() is a no-op outside production. It receives
  // the truthful memory flag from the selection above, BEFORE constructing.
  assertCounterProductionReady({ isMemoryRepository: !usePostgres });

  if (!globalForCounter.__cdmCounterServices) {
    if (usePostgres) {
      const pgExecutor = createPgSqlExecutor((process.env.DATABASE_URL ?? "").trim());
      globalForCounter.__cdmCounterPgExecutor = pgExecutor;
      const { cashiers, devices } = createPostgresCounterStores(pgExecutor);
      globalForCounter.__cdmCounterServices = {
        repo: new PostgresInventoryRepository(pgExecutor),
        cashiers,
        devices,
      };
    } else {
      globalForCounter.__cdmCounterServices = {
        repo: new MemoryInventoryRepository(),
        cashiers: new MemoryCashierStore(),
        devices: new MemoryDeviceStore(),
      };
    }
  }
  return globalForCounter.__cdmCounterServices;
}

/** Test hook: fresh services per test. Closes the pg pool when one was opened. */
export async function resetCounterServicesForTests(): Promise<void> {
  // Clear the singleton synchronously (before any await) so callers that do
  // not await this still immediately get fresh services on the next call.
  delete globalForCounter.__cdmCounterServices;
  const pgExecutor = globalForCounter.__cdmCounterPgExecutor;
  delete globalForCounter.__cdmCounterPgExecutor;
  if (pgExecutor) {
    try {
      await pgExecutor.close();
    } catch {
      // Fire-and-forget semantics for test teardown: a close failure must
      // never break the next test's setup.
    }
  }
}

export interface DevCounterSetup {
  deviceId: string;
  cashierId: string;
  pin: string;
}

/**
 * Development-only first-run provisioning: when no device exists yet,
 * creates one device, one manager cashier and an invoice block, and prints
 * the ids to the server console. Never runs in production.
 */
export async function ensureDevCounterSetup(): Promise<DevCounterSetup | null> {
  if (process.env.NODE_ENV === "production") return null;
  const services = getCounterServices();

  const existingDevices = await services.devices.list();
  if (existingDevices.length > 0) {
    // Already provisioned: reuse the first device and a cashier so the dev
    // auto-login keeps working on every visit (not only the first one).
    const device = existingDevices[0];
    const cashiers = await services.cashiers.list();
    const cashier = cashiers.find((c) => c.isActive) ?? cashiers[0];
    if (!device || !cashier) return null;
    return { deviceId: device.id, cashierId: cashier.id, pin: "" };
  }

  const { device } = await enrollDevice(services.devices, {
    name: "Counter 1 (dev)",
    invoicePrefix: "C1",
  });
  const pin = "246813";
  const cashier = await createCashier({ name: "Dev Manager", role: "manager", pin });
  await services.cashiers.save(cashier);
  const fy = new Date().getFullYear() + "-" + String((new Date().getFullYear() + 1) % 100).padStart(2, "0");
  await services.repo.allocateInvoiceBlock(device.id, fy, 100, device.invoicePrefix);

  console.log(
    `[counter dev] first-run setup: deviceId=${device.id} cashierId=${cashier.id} PIN=${pin}`
  );
  return { deviceId: device.id, cashierId: cashier.id, pin };
}
