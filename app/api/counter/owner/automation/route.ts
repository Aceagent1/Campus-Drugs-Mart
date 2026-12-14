/**
 * Automation email settings + actions: GET /api/counter/owner/automation
 * and POST /api/counter/owner/automation { action }.
 *
 * Permissions (chosen, documented):
 *  - GET settings, action "preview", action "send-daily" (signed-in user):
 *    counter:reports (manager + owner; cashiers cannot see sales totals).
 *  - action "send-test", action "update-settings": counter:settings
 *    (owner only — sending mail and changing recipients are settings).
 *  - action "send-daily" from the host cron (scripts/mailer): no counter
 *    session, but header `x-automation-cron-secret` must match the server env
 *    AUTOMATION_CRON_SECRET (constant-time compare, min length 16, fail
 *    closed). The cron path can ONLY trigger send-daily, still respects the
 *    daily-closing toggle and same-day dedupe, and is rate limited.
 *
 * Gates: hidden (404) unless COUNTER_ENABLED and AUTOMATION_ENABLED are on,
 * like the reorder routes. Every response is no-store (via _shared).
 * Settings live in lib/notifications/mailer/settings (in-memory, env-seeded).
 *
 * GET also carries read-only computed alerts (`alerts`, lib/automation/alerts):
 * dead stock (no finalized sale in the last 30 IST days, value locked at cost)
 * and a 7-day expiry watch that is only computed when MEDICINE_MODULE is on.
 * POST responses keep the settings-only payload. Alerts send nothing.
 */

import crypto from "node:crypto";
import type { NextResponse } from "next/server";
import { flags } from "@/lib/inventory/flags";
import { getCounterServices } from "@/lib/inventory/services";
import { InventoryError } from "@/lib/inventory/types";
import { checkRateLimit, getClientIp } from "@/lib/security/counter/compat";
import { counterJson, withCounter } from "../../_shared";
import { buildDailyClosing, todayIstDay, type DailyClosing } from "@/lib/notifications/mailer/daily-closing";
import { mailerStatus, sendMail, sanitiseSingleLine } from "@/lib/notifications/mailer/mailer";
import {
  getAutomationRules,
  getAutomationSettings,
  recordLastSend,
  updateAutomationSettings,
  type AutomationSettings,
  type AutomationSettingsPatch,
  type LastSendRecord,
} from "@/lib/notifications/mailer/settings";
import { testEmailMessage } from "@/lib/notifications/mailer/templates";
import { computeAutomationAlerts } from "@/lib/automation/alerts";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const ACTIONS = ["preview", "send-test", "send-daily", "update-settings"] as const;
type AutomationAction = (typeof ACTIONS)[number];

interface AutomationPostBody {
  action?: unknown;
  recipients?: unknown;
  recipientsText?: unknown;
  schedule?: unknown;
  dailyClosingEnabled?: unknown;
  purchaseListEnabled?: boolean;
  /** IST day for preview/send-daily (default: today). */
  day?: unknown;
  /** Manual send-daily bypasses same-day dedupe when true. */
  force?: unknown;
}

/** 404 while AUTOMATION_ENABLED is off (mirrors owner/reorder/_shared gate). */
function automationGate(): NextResponse | null {
  if (!flags.automationEnabled) {
    return counterJson({ error: "Not found.", code: "NOT_FOUND" }, 404);
  }
  return null;
}

function fail(message: string, status = 400): never {
  throw new InventoryError("VALIDATION_ERROR", status, sanitiseSingleLine(message));
}

/** Constant-time cron-secret check. Fail closed when unset/short. Never logs the secret. */
export function hasValidCronSecret(request: Request): boolean {
  const expected = process.env.AUTOMATION_CRON_SECRET?.trim() ?? "";
  if (expected.length < 16) return false;
  const provided = request.headers.get("x-automation-cron-secret")?.trim() ?? "";
  if (!provided) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function settingsPayload(settings: AutomationSettings) {
  return {
    settings,
    rules: getAutomationRules(settings),
    mailer: mailerStatus(),
    automationEnabled: true,
  };
}

/** Top rows shown on the automation page; counts/totals always cover all rows. */
const ALERT_ROWS_SHOWN = 10;

/**
 * Read-only computed alerts from live repository data (sales/stock/items,
 * plus batches only when MEDICINE_MODULE is on). Never throws into the
 * settings read: on failure both rules come back null with an honest notice.
 */
async function alertsPayload() {
  const generatedAt = new Date().toISOString();
  try {
    const repo = getCounterServices().repo;
    const today = todayIstDay();
    const medicineModule = flags.medicineModule;
    const [sales, stock, items] = await Promise.all([repo.listSales(), repo.listStock(), repo.listItems()]);
    const batches = medicineModule ? await repo.listBatches() : [];
    const alerts = computeAutomationAlerts({ items, stock, sales, batches, medicineModule, today });
    return {
      generatedAt,
      today,
      deadStock: { ...alerts.deadStock, rows: alerts.deadStock.rows.slice(0, ALERT_ROWS_SHOWN) },
      expiryWatch: { ...alerts.expiryWatch, rows: alerts.expiryWatch.rows.slice(0, ALERT_ROWS_SHOWN) },
      notice: null as string | null,
    };
  } catch {
    return {
      generatedAt,
      today: todayIstDay(),
      deadStock: null,
      expiryWatch: null,
      notice: "Computed alerts could not be calculated right now. Settings above are unaffected.",
    };
  }
}

async function closingFor(body: AutomationPostBody): Promise<DailyClosing> {
  const day = typeof body.day === "string" && body.day.trim() ? body.day.trim() : todayIstDay();
  try {
    return await buildDailyClosing(getCounterServices().repo, day);
  } catch (error) {
    if (error instanceof RangeError) fail("day must be a valid IST date (YYYY-MM-DD).");
    throw error;
  }
}

function requireRecipients(settings: AutomationSettings): string[] {
  if (settings.recipients.length === 0) {
    fail("No email recipients configured. Set MAIL_RECIPIENTS or save recipients in automation settings.");
  }
  return settings.recipients;
}

interface SendDailyOutcome {
  ok: boolean;
  skipped: boolean;
  reason?: string;
  day: string;
  summary: DailyClosing["summary"];
  recipients: string[];
  messageId?: string;
  error?: string;
  mode?: string;
  attempts?: number;
  lastSend: LastSendRecord | null;
}

/**
 * Send today's closing email. Cron calls are skipped when the daily-closing
 * toggle is off; both cron and manual calls are deduped per IST day unless
 * force=true (manual "send now" passes force).
 */
async function executeSendDaily(body: AutomationPostBody, via: "cron" | "user"): Promise<SendDailyOutcome> {
  const settings = getAutomationSettings();
  const recipients = requireRecipients(settings);
  const closing = await closingFor(body);
  const base = { day: closing.day, summary: closing.summary, recipients };

  if (via === "cron" && !settings.dailyClosingEnabled) {
    return { ...base, ok: false, skipped: true, reason: "daily-closing-disabled", lastSend: settings.lastSend };
  }
  const force = body.force === true;
  const last = settings.lastSend;
  if (!force && last?.action === "send-daily" && last.ok && last.day === closing.day) {
    return { ...base, ok: false, skipped: true, reason: "already-sent-today", lastSend: last };
  }

  const result = await sendMail({ to: recipients, subject: closing.email.subject, text: closing.email.text, html: closing.email.html });
  const recorded = recordLastSend({
    action: "send-daily",
    ok: result.ok,
    messageId: result.messageId,
    error: result.error,
    day: closing.day,
  });
  return {
    ...base,
    ok: result.ok,
    skipped: false,
    messageId: result.messageId,
    error: result.error,
    mode: result.mode,
    attempts: result.attempts,
    lastSend: recorded.lastSend,
  };
}

async function handleAction(body: AutomationPostBody, via: "cron" | "user"): Promise<NextResponse> {
  const action = typeof body.action === "string" ? body.action : "";
  if (!(ACTIONS as readonly string[]).includes(action)) {
    fail(`Unknown action. Use one of: ${ACTIONS.join(", ")}.`);
  }
  const typed = action as AutomationAction;

  if (typed === "update-settings") {
    const patch: AutomationSettingsPatch = {};
    if ("recipients" in body || "recipientsText" in body) {
      if (typeof body.recipientsText === "string") {
        patch.recipients = body.recipientsText.split(/[,;\n]+/).map((part) => part.trim()).filter(Boolean);
      } else if (Array.isArray(body.recipients)) {
        patch.recipients = body.recipients.map((value) => String(value));
      } else if (body.recipients !== undefined) {
        fail("recipients must be a list of email addresses or a recipientsText string.");
      }
    }
    if ("schedule" in body && body.schedule !== undefined) {
      if (typeof body.schedule !== "string") fail("schedule must be a HH:MM string.");
      patch.schedule = body.schedule;
    }
    if ("dailyClosingEnabled" in body && body.dailyClosingEnabled !== undefined) {
      patch.dailyClosingEnabled = body.dailyClosingEnabled as boolean;
    }
    if ("purchaseListEnabled" in body && body.purchaseListEnabled !== undefined) {
      patch.purchaseListEnabled = body.purchaseListEnabled as boolean;
    }
    let updated: AutomationSettings;
    try {
      updated = updateAutomationSettings(patch);
    } catch (error) {
      fail(error instanceof Error ? error.message : "Invalid automation settings.");
    }
    return counterJson(settingsPayload(updated));
  }

  if (typed === "preview") {
    const settings = getAutomationSettings();
    const closing = await closingFor(body);
    return counterJson({
      day: closing.day,
      summary: closing.summary,
      subject: closing.email.subject,
      text: closing.email.text,
      recipients: settings.recipients,
      mailerMode: mailerStatus().mode,
      sent: false,
    });
  }

  if (typed === "send-test") {
    const recipients = requireRecipients(getAutomationSettings());
    const template = testEmailMessage();
    const result = await sendMail({ to: recipients, subject: template.subject, text: template.text, html: template.html });
    const recorded = recordLastSend({ action: "send-test", ok: result.ok, messageId: result.messageId, error: result.error });
    return counterJson({
      ok: result.ok,
      messageId: result.messageId ?? null,
      error: result.error ?? null,
      mode: result.mode,
      attempts: result.attempts,
      recipients,
      lastSend: recorded.lastSend,
    });
  }

  // send-daily
  const outcome = await executeSendDaily(body, via);
  return counterJson({ ...outcome, messageId: outcome.messageId ?? null, error: outcome.error ?? null });
}

function bucketFor(action: string): { bucket: string; limit: number } {
  switch (action) {
    case "send-test":
      return { bucket: "automation-send-test", limit: 5 };
    case "send-daily":
      return { bucket: "automation-send-daily", limit: 10 };
    case "update-settings":
      return { bucket: "automation-settings-write", limit: 30 };
    default:
      return { bucket: "automation-preview", limit: 30 };
  }
}

export async function GET(request: Request): Promise<NextResponse> {
  const disabled = automationGate();
  if (disabled) return disabled;
  return withCounter(request, "counter:reports", { bucket: "automation-settings-read", limit: 60 }, async () =>
    counterJson({ ...settingsPayload(getAutomationSettings()), alerts: await alertsPayload() })
  );
}

export async function POST(request: Request): Promise<NextResponse> {
  const disabled = automationGate();
  if (disabled) return disabled;

  // Peek at the action (on a clone, so withCounter can still read the body)
  // to pick the permission and to recognise the cron-secret path.
  let peek: AutomationPostBody = {};
  try {
    peek = (await request.clone().json()) as AutomationPostBody;
  } catch {
    peek = {};
  }
  const action = typeof peek.action === "string" ? peek.action : "";

  if (action === "send-daily" && hasValidCronSecret(request)) {
    if (!flags.counterEnabled) {
      return counterJson({ error: "Not found.", code: "NOT_FOUND" }, 404);
    }
    const rate = checkRateLimit(`automation-cron:${getClientIp(request)}`, 10, 60_000);
    if (!rate.allowed) {
      const retryAfterSec = Math.max(1, Math.ceil((rate.resetAt - Date.now()) / 1000));
      return counterJson(
        { error: "Too many requests. Please wait a moment.", code: "RATE_LIMITED" },
        429,
        { "Retry-After": String(retryAfterSec) }
      );
    }
    try {
      return await handleAction(peek, "cron");
    } catch (err) {
      if (err instanceof InventoryError) {
        return counterJson({ error: err.message, code: err.code }, err.statusCode);
      }
      return counterJson({ error: "Automation request failed. Please retry.", code: "INTERNAL_ERROR" }, 500);
    }
  }

  const permission = action === "send-test" || action === "update-settings" ? "counter:settings" : "counter:reports";
  const { bucket, limit } = bucketFor(action);
  return withCounter(request, permission, { bucket, limit, requireSameOrigin: true }, async (ctx) => {
    const body = await ctx.body<AutomationPostBody>();
    return handleAction(body, "user");
  });
}
