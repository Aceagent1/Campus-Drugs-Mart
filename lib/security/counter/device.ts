/**
 * Counter device enrolment. Each billing device gets an id, an invoice
 * prefix and a one-time secret (shown once at enrolment, stored hashed).
 * A device can only sync sales under its own id when it presents the secret.
 */

import crypto from "node:crypto";

export interface CounterDeviceRecord {
  id: string;
  name: string;
  /** Invoice number prefix, e.g. "C1". */
  invoicePrefix: string;
  /** sha256 of the device secret (hex). High-entropy secret, fast hash is fine. */
  secretHash: string;
  isActive: boolean;
  enrolledAt: string;
}

export interface DeviceStore {
  get(id: string): Promise<CounterDeviceRecord | null>;
  save(record: CounterDeviceRecord): Promise<void>;
  list(): Promise<CounterDeviceRecord[]>;
  findByPrefix(prefix: string): Promise<CounterDeviceRecord | null>;
}

export function assertInvoicePrefix(prefix: string): void {
  if (!/^[A-Z0-9]{1,8}$/.test(prefix)) {
    throw new Error('Invoice prefix must be 1-8 uppercase letters/digits (e.g. "C1").');
  }
}

function hashSecret(secret: string): string {
  return crypto.createHash("sha256").update(secret, "utf8").digest("hex");
}

/** Creates a device. The returned secret is shown to the operator exactly once. */
export async function enrollDevice(
  store: DeviceStore,
  input: { name: string; invoicePrefix: string }
): Promise<{ device: CounterDeviceRecord; secret: string }> {
  const name = input.name.trim();
  if (!name) throw new Error("Device name is required.");
  const prefix = input.invoicePrefix.trim().toUpperCase();
  assertInvoicePrefix(prefix);
  if (await store.findByPrefix(prefix)) {
    throw new Error(`Invoice prefix "${prefix}" is already used by another device.`);
  }

  const secret = crypto.randomBytes(24).toString("base64url");
  const device: CounterDeviceRecord = {
    id: crypto.randomUUID(),
    name,
    invoicePrefix: prefix,
    secretHash: hashSecret(secret),
    isActive: true,
    enrolledAt: new Date().toISOString(),
  };
  await store.save(device);
  return { device, secret };
}

export async function verifyDeviceSecret(
  store: DeviceStore,
  deviceId: string,
  secret: string
): Promise<boolean> {
  const device = await store.get(deviceId);
  if (!device || !device.isActive) return false;
  const expected = Buffer.from(device.secretHash, "hex");
  const actual = Buffer.from(hashSecret(secret), "hex");
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

export class MemoryDeviceStore implements DeviceStore {
  private readonly devices = new Map<string, CounterDeviceRecord>();

  public async get(id: string): Promise<CounterDeviceRecord | null> {
    return this.devices.get(id) ?? null;
  }

  public async save(record: CounterDeviceRecord): Promise<void> {
    this.devices.set(record.id, record);
  }

  public async list(): Promise<CounterDeviceRecord[]> {
    return [...this.devices.values()];
  }

  public async findByPrefix(prefix: string): Promise<CounterDeviceRecord | null> {
    return [...this.devices.values()].find((d) => d.invoicePrefix === prefix) ?? null;
  }
}
