/**
 * Demand calendar: holidays, exams, vacations and events that shift demand.
 * Configured by the owner; unknown dates are neutral (factor 1).
 */

export type CalendarEventKind = "holiday" | "exam" | "vacation" | "event";

export interface CalendarEvent {
  /** YYYY-MM-DD */
  date: string;
  kind: CalendarEventKind;
  /** Multiplier applied to forecast demand on that date (e.g. 1.5 exams, 0.3 vacation). */
  factor: number;
  label?: string;
}

export class DemandCalendar {
  private readonly byDate = new Map<string, CalendarEvent>();

  constructor(events: CalendarEvent[]) {
    for (const event of events) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(event.date)) {
        throw new RangeError(`Invalid calendar date "${event.date}"`);
      }
      if (!Number.isFinite(event.factor) || event.factor < 0 || event.factor > 5) {
        throw new RangeError(`Calendar factor must be 0..5 for ${event.date}`);
      }
      this.byDate.set(event.date, event);
    }
  }

  factorFor(date: string): number {
    return this.byDate.get(date)?.factor ?? 1;
  }

  eventFor(date: string): CalendarEvent | null {
    return this.byDate.get(date) ?? null;
  }

  /** Mean factor over an inclusive date range, used to scale multi-day forecasts. */
  averageFactor(from: string, to: string): number {
    const start = Date.parse(`${from}T00:00:00Z`);
    const end = Date.parse(`${to}T00:00:00Z`);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return 1;
    const days = Math.round((end - start) / 86_400_000) + 1;
    let sum = 0;
    for (let i = 0; i < days; i++) {
      const date = new Date(start + i * 86_400_000).toISOString().slice(0, 10);
      sum += this.factorFor(date);
    }
    return sum / days;
  }
}
