/**
 * Asia/Kolkata business-day helpers.
 *
 * India has used a fixed UTC+05:30 offset with no DST since 1945, so a business
 * day is simply [IST midnight, IST midnight + 24 h) expressed in UTC. That lets
 * us convert calendar dates with plain UTC arithmetic instead of pulling in a
 * timezone dependency (date-fns-tz is not needed for a fixed offset).
 *
 * All data timestamps are ISO-8601 UTC strings. `from` / `to` filters are IST
 * calendar dates (`YYYY-MM-DD`) and BOTH ENDS ARE INCLUSIVE: `to` covers the
 * whole IST day, i.e. the range ends at IST midnight of `to + 1 day`.
 */

export const IST_OFFSET_MINUTES = 330;

const IST_OFFSET_MS = IST_OFFSET_MINUTES * 60_000;
const DAY_MS = 86_400_000;
const IST_DAY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

export interface IstDateRange {
  /** Inclusive IST start date (`YYYY-MM-DD`). Omit for "from the beginning". */
  from?: string;
  /** Inclusive IST end date (`YYYY-MM-DD`). Omit for "until the end". */
  to?: string;
}

interface CalendarDay {
  year: number;
  month: number;
  date: number;
}

function parseIstDay(day: string): CalendarDay {
  const match = IST_DAY_PATTERN.exec(day);
  if (!match) throw new RangeError(`Expected an IST date as YYYY-MM-DD, got "${day}"`);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const date = Number(match[3]);
  // Reject impossible dates such as 2026-02-30 (Date.UTC would roll them over).
  const probe = new Date(Date.UTC(year, month - 1, date));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== date
  ) {
    throw new RangeError(`Invalid IST date "${day}"`);
  }
  return { year, month, date };
}

function formatIstDay(day: CalendarDay): string {
  const yyyy = String(day.year).padStart(4, "0");
  const mm = String(day.month).padStart(2, "0");
  const dd = String(day.date).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

/** First millisecond (UTC epoch) of an IST calendar day. */
export function istDayStartUtcMs(day: string): number {
  const { year, month, date } = parseIstDay(day);
  return Date.UTC(year, month - 1, date) - IST_OFFSET_MS;
}

/** Add (or subtract) calendar days to an IST date, handling month/year rollover. */
export function addIstDays(day: string, days: number): string {
  if (!Number.isInteger(days)) throw new RangeError(`days must be an integer, got ${days}`);
  const { year, month, date } = parseIstDay(day);
  const shifted = new Date(Date.UTC(year, month - 1, date + days));
  return formatIstDay({
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    date: shifted.getUTCDate(),
  });
}

/** IST calendar date (`YYYY-MM-DD`) of an ISO UTC timestamp. */
export function istDayKey(isoDateTime: string): string {
  const ms = Date.parse(isoDateTime);
  if (Number.isNaN(ms)) throw new RangeError(`Invalid ISO timestamp "${isoDateTime}"`);
  const shifted = new Date(ms + IST_OFFSET_MS);
  return formatIstDay({
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    date: shifted.getUTCDate(),
  });
}

/**
 * Half-open UTC bounds `[startMs, endMs)` for an inclusive IST date range.
 * Missing ends become ±Infinity so the same helper serves open-ended reports.
 */
export function istRangeBounds(range: IstDateRange = {}): { startMs: number; endMs: number } {
  const startMs = range.from ? istDayStartUtcMs(range.from) : Number.NEGATIVE_INFINITY;
  const endMs = range.to
    ? istDayStartUtcMs(range.to) + DAY_MS
    : Number.POSITIVE_INFINITY;
  return { startMs, endMs };
}

/** True when the ISO timestamp falls inside the inclusive IST date range. */
export function inIstRange(isoDateTime: string, range: IstDateRange = {}): boolean {
  const ms = Date.parse(isoDateTime);
  if (Number.isNaN(ms)) return false;
  const { startMs, endMs } = istRangeBounds(range);
  return ms >= startMs && ms < endMs;
}
