/**
 * Feature flags for the counter/stock/automation modules.
 * Defaults are OFF so the live storefront is unaffected.
 * Operator docs: docs/counter/FLAGS.md. Read at call time (not import time)
 * so a deployment can flip them without code changes.
 */

function flag(name: string): boolean {
  return process.env[name]?.trim().toLowerCase() === "true";
}

export const flags = {
  get counterEnabled(): boolean {
    return flag("COUNTER_ENABLED");
  },
  get automationEnabled(): boolean {
    return flag("AUTOMATION_ENABLED");
  },
  get medicineModule(): boolean {
    return flag("MEDICINE_MODULE");
  },
};

/** Safety buffer (units) below which the storefront hides an item. Config via env, default 0. */
export function storefrontSafetyBuffer(): number {
  const raw = Number(process.env.STOREFRONT_SAFETY_BUFFER ?? "0");
  return Number.isInteger(raw) && raw >= 0 ? raw : 0;
}
