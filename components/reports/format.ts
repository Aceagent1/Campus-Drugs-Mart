/**
 * Display helpers for the owner reports screen. Pure and client-safe: no
 * imports from the server report modules (money is already integer paise).
 */

/** Integer paise → rupee string with Indian digit grouping, e.g. ₹1,23,456.78. */
export function inr(paise: number): string {
  return `₹${(paise / 100).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

/** Today's IST calendar day (YYYY-MM-DD). */
export function istToday(nowMs: number = Date.now()): string {
  return new Date(nowMs + 330 * 60_000).toISOString().slice(0, 10);
}

/** Add calendar days to a YYYY-MM-DD date (UTC arithmetic; date-only, no DST). */
export function addIstDays(day: string, days: number): string {
  const [year = 1970, month = 1, date = 1] = day.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, date + days)).toISOString().slice(0, 10);
}

/** GST rate in basis points as a percentage label (1200 → "12%"). */
export function gstPercent(rateBps: number): string {
  const percent = rateBps / 100;
  return Number.isInteger(percent) ? `${percent}%` : `${percent.toFixed(2).replace(/0+$/, "")}%`;
}

/** ISO UTC timestamp → Asia/Kolkata display string (business days are IST). */
export function istDateTime(iso: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return iso;
  return new Date(ms).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}
