/** Pure bar-chart scaling helpers for the dashboard (no chart library). */

/** Largest finite positive value, or 0 for an empty / all-zero series. */
export function maxBarValue(values: readonly number[]): number {
  let max = 0;
  for (const value of values) {
    if (Number.isFinite(value) && value > max) max = value;
  }
  return max;
}

/**
 * Height of one bar as a whole-number percentage (0..100) of `max`.
 * Zero, negative or non-finite values render as 0 so an empty period shows
 * empty bars instead of invented heights.
 */
export function barHeightPercent(value: number, max: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(max) || value <= 0 || max <= 0) return 0;
  return Math.min(100, Math.round((value / max) * 100));
}

/** Heights for a whole series, scaled against its own maximum. */
export function barHeights(values: readonly number[]): number[] {
  const max = maxBarValue(values);
  return values.map((value) => barHeightPercent(value, max));
}

/** Scaled bars with their source values, for rendering + tooltips. */
export function scaledBars(values: readonly number[]): Array<{ value: number; heightPercent: number }> {
  const max = maxBarValue(values);
  return values.map((value) => ({ value, heightPercent: barHeightPercent(value, max) }));
}

/** Short axis label for an IST day key (`YYYY-MM-DD` -> `MM-DD`). */
export function dayAxisLabel(day: string): string {
  return day.length >= 10 ? day.slice(5) : day;
}
