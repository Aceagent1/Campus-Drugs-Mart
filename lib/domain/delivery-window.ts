/**
 * Delivery window rules, shared by server and client.
 *
 * The shop is browsable 24/7 and customers may build a cart at any time, but an
 * order can only be placed while the delivery window is open. The owner can
 * change the window from the admin panel; the defaults are 8:00 PM to 6:00 AM
 * India Standard Time (IST).
 *
 * IST is a fixed UTC+05:30 offset, so the conversion below is exact and does
 * not need a timezone database. We still use Intl for displaying local IST
 * times because that handles 12/24-hour formatting and edge cases.
 */

export const IST_TIMEZONE = "Asia/Kolkata";
export const IST_OFFSET_MINUTES = 5 * 60 + 30;
export const DEFAULT_DELIVERY_START_HOUR = 20;
export const DEFAULT_DELIVERY_END_HOUR = 6;

export interface DeliveryWindow {
  /** inclusive start hour, 0–23, in IST */
  startHour: number;
  /** exclusive end hour, 0–23, in IST */
  endHour: number;
}

export function safeHour(value: unknown, fallback: number): number {
  const numeric = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(numeric) || numeric < 0 || numeric > 23) return fallback;
  return numeric;
}

export function resolveDeliveryWindow(input: {
  deliveryStartHour?: number | null;
  deliveryEndHour?: number | null;
}): DeliveryWindow {
  const startHour = safeHour(input.deliveryStartHour, DEFAULT_DELIVERY_START_HOUR);
  let endHour = safeHour(input.deliveryEndHour, DEFAULT_DELIVERY_END_HOUR);
  // A zero-length window would make the shop impossible to order from by
  // accident. Treat equal values as a sensible one-hour window instead.
  if (endHour === startHour) endHour = (startHour + 1) % 24;
  return { startHour, endHour };
}

export function formatHour(hour: number): string {
  const normalised = ((Math.trunc(hour) % 24) + 24) % 24;
  const suffix = normalised >= 12 ? "PM" : "AM";
  const twelve = normalised % 12 === 0 ? 12 : normalised % 12;
  return `${twelve}:00 ${suffix}`;
}

export function deliveryWindowLabel(window: DeliveryWindow): string {
  return `${formatHour(window.startHour)} – ${formatHour(window.endHour)}`;
}

interface IstParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

/** Break a UTC instant into IST calendar parts, without any third-party lib. */
export function istParts(date: Date = new Date()): IstParts {
  const shifted = new Date(date.getTime() + IST_OFFSET_MINUTES * 60_000);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
    second: shifted.getUTCSeconds(),
  };
}

/** True when the delivery window is open at `now`. Overnight windows wrap. */
export function isWithinDeliveryWindow(
  now: Date,
  window: DeliveryWindow = {
    startHour: DEFAULT_DELIVERY_START_HOUR,
    endHour: DEFAULT_DELIVERY_END_HOUR,
  },
): boolean {
  const { hour } = istParts(now);
  if (window.startHour < window.endHour) {
    return hour >= window.startHour && hour < window.endHour;
  }
  return hour >= window.startHour || hour < window.endHour;
}

/**
 * The next instant the window opens. If the window is already open, this
 * returns the next opening after the current window closes, which keeps the
 * helper useful for "closes at" copy as well.
 */
export function nextWindowStart(
  now: Date,
  window: DeliveryWindow = {
    startHour: DEFAULT_DELIVERY_START_HOUR,
    endHour: DEFAULT_DELIVERY_END_HOUR,
  },
): Date {
  const parts = istParts(now);
  const currentMinutes = parts.hour * 60 + parts.minute;
  const startMinutes = window.startHour * 60;
  const isOpen = isWithinDeliveryWindow(now, window);
  const dayOffset = isOpen || currentMinutes >= startMinutes ? 1 : 0;
  const utcMs =
    Date.UTC(parts.year, parts.month - 1, parts.day + dayOffset, window.startHour, 0, 0) -
    IST_OFFSET_MINUTES * 60_000;
  return new Date(utcMs);
}

export function formatIstTime(date: Date): string {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: IST_TIMEZONE,
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(date);
}

export function formatIstDateTime(date: Date): string {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: IST_TIMEZONE,
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(date);
}

export interface DeliveryWindowStatus {
  open: boolean;
  window: DeliveryWindow;
  label: string;
  /** "2:15 PM" in IST */
  nowLabel: string;
  /** present only when closed */
  nextOpenAt: Date | null;
  nextOpenLabel: string | null;
}

export function deliveryWindowStatus(
  now: Date,
  window: DeliveryWindow,
): DeliveryWindowStatus {
  const open = isWithinDeliveryWindow(now, window);
  const nextOpenAt = open ? null : nextWindowStart(now, window);
  return {
    open,
    window,
    label: deliveryWindowLabel(window),
    nowLabel: formatIstTime(now),
    nextOpenAt,
    nextOpenLabel: nextOpenAt ? formatIstDateTime(nextOpenAt) : null,
  };
}

export function deliveryWindowNotice(status: DeliveryWindowStatus): string {
  if (status.open) {
    return `Delivery is open now and runs until ${formatHour(status.window.endHour)} IST.`;
  }
  return `Delivery runs only between ${status.label} IST. It is ${status.nowLabel} now. Your cart is saved — ordering reopens ${status.nextOpenLabel ?? "at 8:00 PM"}.`;
}
