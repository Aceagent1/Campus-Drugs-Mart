/**
 * Money helpers. All amounts are integer paise (₹1 = 100 paise).
 * Pure functions only: safe on server, counter device and tests.
 */

export type Paise = number;

export function assertPaise(value: number, label = "amount"): Paise {
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(`${label} must be an integer number of paise, got ${value}`);
  }
  return value;
}

/** Round a fractional value to the nearest integer, halves away from zero. */
export function roundHalfUp(value: number): number {
  if (!Number.isFinite(value)) throw new RangeError(`Cannot round ${value}`);
  return value < 0 ? -Math.round(-value) : Math.round(value);
}

/** ₹ decimals (e.g. 12.5) to paise. */
export function rupeesToPaise(rupees: number): Paise {
  return roundHalfUp(rupees * 100);
}

export function paiseToRupees(paise: Paise): number {
  return paise / 100;
}

/** Deterministic Indian grouping: ₹1,23,456.78 (no Intl locale dependence). */
export function formatPaise(paise: Paise): string {
  assertPaise(paise);
  const negative = paise < 0;
  const abs = Math.abs(paise);
  const rupees = Math.floor(abs / 100);
  const fraction = abs % 100;
  const digits = String(rupees);
  let grouped: string;
  if (digits.length <= 3) {
    grouped = digits;
  } else {
    const last3 = digits.slice(-3);
    const rest = digits.slice(0, -3);
    grouped = rest.replace(/\B(?=(\d{2})+(?!\d))/g, ",") + "," + last3;
  }
  return `${negative ? "-" : ""}₹${grouped}.${String(fraction).padStart(2, "0")}`;
}

/**
 * Split an amount across weights with exact paise using the largest-remainder
 * method. Guarantees sum(result) === amount. Used for bill-level discounts.
 */
export function allocateProportional(amount: number, weights: number[]): number[] {
  if (!Number.isSafeInteger(amount)) throw new RangeError("amount must be integer paise");
  if (amount < 0) throw new RangeError("amount must be >= 0");
  if (weights.length === 0) return [];
  if (weights.some((w) => w < 0 || !Number.isFinite(w))) {
    throw new RangeError("weights must be finite and >= 0");
  }
  const totalWeight = weights.reduce((sum, w) => sum + w, 0);
  if (totalWeight === 0) return weights.map(() => 0);

  const raw = weights.map((w) => (amount * w) / totalWeight);
  const floors = raw.map((v) => Math.floor(v));
  let remainder = amount - floors.reduce((sum, v) => sum + v, 0);

  const order = raw
    .map((v, index) => ({ index, frac: v - Math.floor(v) }))
    .sort((a, b) => b.frac - a.frac || a.index - b.index);

  const result = floors.slice();
  for (let i = 0; i < order.length && remainder > 0; i++) {
    const idx = order[i]?.index;
    if (idx === undefined) continue;
    result[idx] = (result[idx] ?? 0) + 1;
    remainder -= 1;
  }
  return result;
}
