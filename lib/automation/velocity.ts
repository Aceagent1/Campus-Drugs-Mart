/**
 * Sales-velocity model for reorder automation.
 * 28-day window by default, smoothed, with day-of-week factors.
 * Pure and deterministic: the caller supplies the daily history.
 *
 * Stockout handling (v2): a day the item was out of stock tells us nothing
 * about demand - sales were censored by empty shelves, not by customers.
 * When the caller passes `stockoutDays` (YYYY-MM-DD business days), those
 * days are excluded from BOTH the numerator (their partly-censored sales are
 * not counted) and the denominator (they are not counted as zero-demand
 * days). Plain maths: avgPerDay = includedQty / includedDays.
 * Exclusion applies when `ignoreStockoutDays` is true; supplying
 * `stockoutDays` alone also turns it on (an explicit
 * `ignoreStockoutDays: false` disables it). With neither supplied the
 * behaviour is unchanged from v1: every window day counts, zeros included.
 * Example: 100 units sold on the 2 in-stock days of a 28-day window, with
 * the other 26 days flagged stockout, averages 100/2 = 50/day - not 100/28.
 */

export interface DailySales {
  /** YYYY-MM-DD (Asia/Kolkata business day) */
  date: string;
  quantity: number;
}

export interface VelocityModel {
  windowDays: number;
  /** Units per day over the window (zero-sales days included, unless stockout days are excluded). */
  avgPerDay: number;
  stdDevPerDay: number;
  /** Relative demand per weekday, index 0 = Sunday … 6 = Saturday. Clamped to 0.5..2. */
  dowFactors: number[];
  /** Units counted in the average (sales on excluded stockout days are not counted). */
  totalQty: number;
  activeDays: number;
  /** Days actually averaged over: windowDays minus excluded stockout days. Absent on hand-built models. */
  effectiveDays?: number;
  /** Window days dropped as stockouts. Absent on hand-built models. */
  excludedStockoutDays?: number;
}

export interface VelocityOptions {
  windowDays?: number;
  today?: string;
  /** Business days (YYYY-MM-DD) the item was out of stock; excluded from numerator and denominator when stockout exclusion is on. */
  stockoutDays?: ReadonlySet<string>;
  /** Exclude `stockoutDays`. Defaults to true when a set is supplied, false when it is not. */
  ignoreStockoutDays?: boolean;
}

function addDays(iso: string, days: number): string {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function weekdayOf(iso: string): number {
  return new Date(`${iso}T00:00:00Z`).getUTCDay();
}

export function computeVelocity(
  dailySales: DailySales[],
  options: VelocityOptions = {}
): VelocityModel {
  const windowDays = options.windowDays ?? 28;
  if (!Number.isInteger(windowDays) || windowDays < 7 || windowDays > 365) {
    throw new RangeError(`windowDays must be 7..365, got ${windowDays}`);
  }
  const today = options.today ?? new Date().toISOString().slice(0, 10);

  const byDate = new Map<string, number>();
  for (const entry of dailySales) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(entry.date)) {
      throw new RangeError(`Invalid sales date "${entry.date}"`);
    }
    if (!Number.isFinite(entry.quantity) || entry.quantity < 0) {
      throw new RangeError(`Invalid quantity for ${entry.date}`);
    }
    byDate.set(entry.date, (byDate.get(entry.date) ?? 0) + entry.quantity);
  }

  // Stockout exclusion (see header): drop flagged days entirely before any
  // statistic, so they contribute neither sales nor a zero-demand day.
  if (options.stockoutDays) {
    for (const date of options.stockoutDays) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        throw new RangeError(`Invalid stockout date "${date}"`);
      }
    }
  }
  const ignoreStockoutDays =
    options.ignoreStockoutDays ?? (options.stockoutDays !== undefined);
  const stockoutDays = ignoreStockoutDays ? options.stockoutDays : undefined;

  const allDates: string[] = [];
  const allWindow: number[] = [];
  for (let offset = windowDays - 1; offset >= 0; offset--) {
    const date = addDays(today, -offset);
    allDates.push(date);
    allWindow.push(byDate.get(date) ?? 0);
  }
  const dates: string[] = [];
  const window: number[] = [];
  let excludedStockoutDays = 0;
  for (let index = 0; index < allDates.length; index++) {
    const date = allDates[index] ?? "";
    if (stockoutDays?.has(date)) {
      excludedStockoutDays++;
      continue;
    }
    dates.push(date);
    window.push(allWindow[index] ?? 0);
  }
  const effectiveDays = window.length;

  const totalQty = window.reduce((sum, q) => sum + q, 0);
  const avgPerDay = effectiveDays > 0 ? totalQty / effectiveDays : 0;
  const variance =
    effectiveDays > 0
      ? window.reduce((sum, q) => sum + (q - avgPerDay) ** 2, 0) / effectiveDays
      : 0;

  // Day-of-week factors only when there is enough signal; otherwise neutral.
  const dowTotals = [0, 0, 0, 0, 0, 0, 0];
  const dowCounts = [0, 0, 0, 0, 0, 0, 0];
  dates.forEach((date, index) => {
    const dow = weekdayOf(date);
    dowTotals[dow] = (dowTotals[dow] ?? 0) + (window[index] ?? 0);
    dowCounts[dow] = (dowCounts[dow] ?? 0) + 1;
  });
  const dowFactors = dowTotals.map((total, dow) => {
    if (avgPerDay <= 0) return 1;
    const count = dowCounts[dow] ?? 0;
    if (count === 0) return 1;
    const factor = total / count / avgPerDay;
    return Math.min(2, Math.max(0.5, factor));
  });

  return {
    windowDays,
    avgPerDay,
    stdDevPerDay: Math.sqrt(variance),
    dowFactors,
    totalQty,
    activeDays: window.filter((q) => q > 0).length,
    effectiveDays,
    excludedStockoutDays,
  };
}
