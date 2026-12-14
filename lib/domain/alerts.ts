/**
 * Shared rules for browser alert permission so the UI and tests agree on when a
 * toggle may ask for permission, and when it must stay off.
 *
 * Permission is only ever requested after an explicit user tap. Nothing here
 * touches the browser APIs directly.
 */
export type AlertPermission = NotificationPermission | "unsupported";

export const ALERTS_REASON =
  "We only send the alerts you choose. You can turn them off anytime.";

export const NOTIFICATIONS_BLOCKED_REASON =
  "Notifications are blocked in your browser. The site still works normally; allow alerts in browser settings if you change your mind.";

/** A push toggle is on only when the browser allows alerts *and* a subscription exists. */
export function pushAlertsEnabled(
  permission: AlertPermission,
  hasSubscription: boolean,
): boolean {
  return permission === "granted" && hasSubscription;
}

/** The browser prompt may only be shown from the undecided state. */
export function canRequestAlertPermission(permission: AlertPermission): boolean {
  return permission === "default";
}

export function blockedAlertReason(permission: AlertPermission): string | null {
  return permission === "denied" ? NOTIFICATIONS_BLOCKED_REASON : null;
}

/** One-line status for the staff console, where sound alerts work without push. */
export function staffAlertsStatus(
  alertsOn: boolean,
  permission: AlertPermission,
): string | null {
  if (!alertsOn) return null;
  if (permission === "denied") {
    return "Sound alerts are on. Browser notifications are blocked in your browser settings.";
  }
  if (permission === "unsupported") {
    return "Sound alerts are on. This browser has no notification support.";
  }
  if (permission === "granted") return "Sound and browser notifications are on.";
  return "Sound alerts are on. Allow browser notifications to get alerts outside this tab.";
}
