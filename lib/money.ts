/** Money helpers. All amounts are integer paise. */

export function formatPaise(paise: number): string {
  const safe = Number.isFinite(paise) ? Math.round(paise) : 0;
  const negative = safe < 0;
  const abs = Math.abs(safe);
  const rupees = Math.floor(abs / 100);
  const rest = abs % 100;
  const body =
    rest === 0
      ? String(rupees)
      : `${rupees}.${String(rest).padStart(2, "0")}`;
  return `${negative ? "-" : ""}₹${body}`;
}

export function discountPercent(price: number, mrp: number): number {
  if (!Number.isFinite(price) || !Number.isFinite(mrp) || mrp <= 0 || price >= mrp) {
    return 0;
  }
  return Math.round(((mrp - price) / mrp) * 100);
}

export function isValidPaise(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
