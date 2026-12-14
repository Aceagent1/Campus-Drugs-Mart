/**
 * Automation email settings: in-memory store with env defaults.
 *
 * Server-side only (the mailer it imports uses nodemailer). The client screen
 * talks to the automation API route instead of importing this module.
 *
 * Defaults come from env at first access: MAIL_RECIPIENTS seeds the recipient
 * list; AUTOMATION_SCHEDULE (optional, HH:MM) seeds the schedule. Everything
 * else defaults OFF — enabling the daily closing email is an explicit owner
 * action in the UI/API. State is per-process (like the counter services);
 * a restart re-seeds from env, which the README documents honestly.
 */

import { parseRecipients, validateRecipients } from "./mailer";

export interface LastSendRecord {
  action: "send-test" | "send-daily";
  ok: boolean;
  at: string;
  messageId?: string;
  error?: string;
  /** IST day (YYYY-MM-DD) for send-daily; used for same-day cron dedupe. */
  day?: string;
}

export interface AutomationSettings {
  recipients: string[];
  /** HH:MM (24h, Asia/Kolkata) the host cron is expected to call the route. */
  schedule: string;
  dailyClosingEnabled: boolean;
  /** Manual purchase-list emails allowed from the reorder flow (never automatic). */
  purchaseListEnabled: boolean;
  lastSend: LastSendRecord | null;
}

export interface AutomationSettingsPatch {
  recipients?: string[];
  schedule?: string;
  dailyClosingEnabled?: boolean;
  purchaseListEnabled?: boolean;
}

export interface AutomationRule {
  id: string;
  label: string;
  description: string;
  enabled: boolean;
  /** True when the rule can never be switched on in this build. */
  lockedOff: boolean;
}

const SCHEDULE_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
export const MAX_RECIPIENTS = 10;

const globalForSettings = globalThis as typeof globalThis & {
  __cdmAutomationSettings?: AutomationSettings;
};

function settingsFromEnv(): AutomationSettings {
  const schedule = process.env.AUTOMATION_SCHEDULE?.trim() ?? "";
  return {
    recipients: parseRecipients(process.env.MAIL_RECIPIENTS ?? ""),
    schedule: SCHEDULE_RE.test(schedule) ? schedule : "21:30",
    dailyClosingEnabled: false,
    purchaseListEnabled: false,
    lastSend: null,
  };
}

function clone(settings: AutomationSettings): AutomationSettings {
  return {
    ...settings,
    recipients: [...settings.recipients],
    lastSend: settings.lastSend ? { ...settings.lastSend } : null,
  };
}

export function getAutomationSettings(): AutomationSettings {
  globalForSettings.__cdmAutomationSettings ??= settingsFromEnv();
  return clone(globalForSettings.__cdmAutomationSettings);
}

export function isValidSchedule(value: string): boolean {
  return SCHEDULE_RE.test(value);
}

/**
 * Validate + apply a settings patch. Throws Error with a safe, user-facing
 * message on bad input (the API route converts it to a 400).
 */
export function updateAutomationSettings(patch: AutomationSettingsPatch): AutomationSettings {
  const next: AutomationSettings = getAutomationSettings();

  if (patch.recipients !== undefined) {
    if (!Array.isArray(patch.recipients) || patch.recipients.some((value) => typeof value !== "string")) {
      throw new Error("Recipients must be a list of email addresses.");
    }
    const { valid, invalid } = validateRecipients(patch.recipients);
    if (invalid.length > 0) throw new Error("One or more recipient addresses are invalid.");
    if (valid.length > MAX_RECIPIENTS) {
      throw new Error(`At most ${MAX_RECIPIENTS} recipients are allowed.`);
    }
    next.recipients = valid;
  }
  if (patch.schedule !== undefined) {
    if (typeof patch.schedule !== "string" || !SCHEDULE_RE.test(patch.schedule.trim())) {
      throw new Error("Schedule must be a time in HH:MM format (24-hour).");
    }
    next.schedule = patch.schedule.trim();
  }
  if (patch.dailyClosingEnabled !== undefined) {
    if (typeof patch.dailyClosingEnabled !== "boolean") throw new Error("dailyClosingEnabled must be true or false.");
    next.dailyClosingEnabled = patch.dailyClosingEnabled;
  }
  if (patch.purchaseListEnabled !== undefined) {
    if (typeof patch.purchaseListEnabled !== "boolean") throw new Error("purchaseListEnabled must be true or false.");
    next.purchaseListEnabled = patch.purchaseListEnabled;
  }

  globalForSettings.__cdmAutomationSettings = next;
  return clone(next);
}

export function recordLastSend(record: Omit<LastSendRecord, "at"> & { at?: string }): AutomationSettings {
  const settings = getAutomationSettings();
  settings.lastSend = {
    action: record.action,
    ok: record.ok,
    at: record.at ?? new Date().toISOString(),
    ...(record.messageId ? { messageId: record.messageId } : {}),
    ...(record.error ? { error: record.error } : {}),
    ...(record.day ? { day: record.day } : {}),
  };
  globalForSettings.__cdmAutomationSettings = settings;
  return clone(settings);
}

/** Rule list for the automation page (single source of truth for labels). */
export function getAutomationRules(settings: AutomationSettings = getAutomationSettings()): AutomationRule[] {
  return [
    {
      id: "daily-closing-email",
      label: "Daily closing email",
      description:
        "The host cron calls the automation route at the schedule time and emails the day's closing totals to the recipients.",
      enabled: settings.dailyClosingEnabled,
      lockedOff: false,
    },
    {
      id: "purchase-list-email-manual",
      label: "Purchase-list email (manual only)",
      description:
        "Allows preparing a purchase-list email from a purchase order. A person still reviews and sends it — nothing is dispatched automatically.",
      enabled: settings.purchaseListEnabled,
      lockedOff: false,
    },
    {
      id: "supplier-orders-auto-send",
      label: "Auto-sending supplier orders",
      description:
        "Always OFF in this build. Purchase orders are never sent to suppliers automatically; review the draft and share it yourself.",
      enabled: false,
      lockedOff: true,
    },
  ];
}

/** Test hook: drop in-memory settings so the next read re-seeds from env. */
export function resetAutomationSettingsForTests(): void {
  delete globalForSettings.__cdmAutomationSettings;
}
