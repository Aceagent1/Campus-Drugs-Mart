/**
 * Server-side email sender (nodemailer + Gmail SMTP), D-015.
 *
 * Mirrors the WhatsApp notifier patterns in lib/notifications/whatsapp.ts:
 *  - env-gated live/mock behaviour: without Gmail credentials (env var NAMES
 *    only: GMAIL_USER, GMAIL_APP_PASSWORD, MAIL_FROM, MAIL_RECIPIENTS) mail is
 *    captured by a mock transport instead of being sent;
 *  - never throws to callers: failures return { ok: false, error } with the
 *    error sanitised to a single line (secrets scrubbed, max 300 chars);
 *  - a dedupe-keyed send log is kept in memory, like the WhatsApp log, so a
 *    retry storm in cron cannot silently multiply sends (the route layer adds
 *    same-day dedupe for the daily closing).
 *
 * This module is SERVER ONLY (nodemailer + node:crypto). Never import it from
 * a client component. Credentials are read from process.env at call time and
 * are never logged or returned.
 */

import crypto from "node:crypto";
import nodemailer from "nodemailer";

/* ------------------------------- Types ------------------------------- */

export interface OutgoingMail {
  from: string;
  to: string[];
  subject: string;
  text: string;
  html?: string;
}

export interface CapturedMail extends OutgoingMail {
  messageId: string;
  /** ISO-8601 UTC timestamp. */
  at: string;
}

export interface MailTransportLike {
  sendMail(mail: OutgoingMail): Promise<{ messageId?: string }>;
}

export interface SendMailInput {
  to: string | string[];
  subject: string;
  text: string;
  html?: string;
  from?: string;
}

export interface SendMailResult {
  ok: boolean;
  messageId?: string;
  error?: string;
  attempts: number;
  mode: "live" | "mock";
  dedupeKey: string;
}

export interface SendMailOptions {
  /** Test hook: fake transport (retry tests). Never a real network in tests. */
  transport?: MailTransportLike;
  /** Extra attempts after the first failure (default 2 → up to 3 attempts). */
  maxRetries?: number;
  /** Base backoff in ms, doubled per retry (default 250). Tests pass 0. */
  backoffMs?: number;
  /** Test hook: override the sleep between retries. */
  sleep?: (ms: number) => Promise<void>;
}

export interface MailerStatus {
  mode: "live" | "mock";
  configured: boolean;
  /** Env var NAMES that are missing/invalid. Never values. */
  missing: string[];
  from: string;
  recipients: string[];
}

interface MailerConfig {
  user: string;
  appPassword: string;
  from: string;
  recipients: string[];
  configured: boolean;
  missing: string[];
}

interface MailSendLogEntry {
  dedupeKey: string;
  status: "sent" | "failed" | "mock";
  subject: string;
  at: string;
  error: string | null;
}

/* ---------------------------- Sanitisation --------------------------- */

/** Collapse any text to one safe line (header/log injection guard). */
export function sanitiseSingleLine(value: unknown, maxLength = 300): string {
  const text = typeof value === "string" ? value : "";
  return text
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

function scrubSecrets(text: string, secrets: readonly string[]): string {
  let out = text;
  for (const secret of secrets) {
    if (secret) out = out.split(secret).join("[redacted]");
  }
  return out;
}

/**
 * Guard applied before any transport call: recipients/subject must be
 * single-line and sane, body must be non-empty. Returns an error message or
 * null. (sendMail converts this into { ok: false } instead of throwing.)
 */
export function assertSafeMailMessage(input: SendMailInput): string | null {
  const to = parseRecipientList(input.to);
  if (to.length === 0) return "At least one valid recipient address is required.";
  const { invalid } = validateRecipients(input.to);
  if (invalid.length > 0) return "One or more recipient addresses are invalid.";
  if (!input.subject || !input.subject.trim()) return "Email subject is required.";
  if (sanitiseSingleLine(input.subject) !== input.subject.trim()) {
    return "Email subject must be a single line.";
  }
  if (!input.text || !input.text.trim()) return "Email body text is required.";
  if (input.text.includes("\u0000")) return "Email body contains invalid characters.";
  if (input.from !== undefined && input.from.trim() !== "" && !isValidEmailAddress(input.from.trim())) {
    return "Sender address is invalid.";
  }
  return null;
}

/* ------------------------------ Recipients ---------------------------- */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidEmailAddress(value: string): boolean {
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= 254 && !/[\s\u0000-\u001f\u007f]/.test(trimmed) && EMAIL_RE.test(trimmed);
}

function dedupeAddresses(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    const key = value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(value);
  }
  return out;
}

/**
 * Split a comma-separated recipient string (semicolons also accepted) into
 * valid, de-duplicated addresses. Invalid entries are reported separately by
 * validateRecipients().
 */
export function parseRecipients(raw: string | null | undefined): string[] {
  if (!raw) return [];
  const parts = raw.split(/[,;]+/).map((part) => part.trim()).filter(Boolean);
  return dedupeAddresses(parts.filter(isValidEmailAddress));
}

function parseRecipientList(input: string | string[]): string[] {
  const raw = Array.isArray(input) ? input.join(",") : input;
  return parseRecipients(raw);
}

export function validateRecipients(input: string | string[]): { valid: string[]; invalid: string[] } {
  const rawParts = (Array.isArray(input) ? input.join(",") : input)
    .split(/[,;]+/)
    .map((part) => part.trim())
    .filter(Boolean);
  const valid = dedupeAddresses(rawParts.filter(isValidEmailAddress));
  const invalid = rawParts.filter((part) => !isValidEmailAddress(part));
  return { valid, invalid };
}

/* ------------------------------- Config ------------------------------- */

function readMailerConfig(): MailerConfig {
  const user = process.env.GMAIL_USER?.trim() ?? "";
  const appPassword = process.env.GMAIL_APP_PASSWORD ?? "";
  const mailFrom = process.env.MAIL_FROM?.trim() ?? "";
  const recipients = parseRecipients(process.env.MAIL_RECIPIENTS ?? "");

  const from = mailFrom || user;
  const missing: string[] = [];
  if (!user) missing.push("GMAIL_USER");
  if (!appPassword.trim()) missing.push("GMAIL_APP_PASSWORD");
  if (from && !isValidEmailAddress(from)) missing.push("MAIL_FROM");
  if (recipients.length === 0) missing.push("MAIL_RECIPIENTS");

  return {
    user,
    appPassword,
    from,
    recipients,
    configured: Boolean(user && appPassword.trim() && from && isValidEmailAddress(from) && recipients.length > 0),
    missing,
  };
}

/** Public status for the settings UI/API: env var names only, never secrets. */
export function mailerStatus(): MailerStatus {
  const config = readMailerConfig();
  return {
    mode: config.configured ? "live" : "mock",
    configured: config.configured,
    missing: config.missing,
    from: config.from,
    recipients: config.recipients,
  };
}

export function mailerConfigured(): boolean {
  return readMailerConfig().configured;
}

/* --------------------------- Mock outbox / log ------------------------ */

const mockOutbox: CapturedMail[] = [];
const sendLog: MailSendLogEntry[] = [];
let mockSequence = 0;
let cachedLiveTransport: MailTransportLike | null = null;
let cachedLiveKey = "";

export function getMockOutbox(): CapturedMail[] {
  return [...mockOutbox];
}

export function getMailSendLog(): MailSendLogEntry[] {
  return [...sendLog];
}

export function clearMockOutboxForTests(): void {
  mockOutbox.length = 0;
  sendLog.length = 0;
  mockSequence = 0;
}

/** Test hook: clear captured mail and any cached live transport. */
export function resetMailerForTests(): void {
  clearMockOutboxForTests();
  cachedLiveTransport = null;
  cachedLiveKey = "";
}

function recordLog(entry: MailSendLogEntry): void {
  sendLog.unshift(entry);
  if (sendLog.length > 100) sendLog.length = 100;
}

function dedupeKeyFor(mail: OutgoingMail): string {
  const hash = crypto
    .createHash("sha256")
    .update(`${mail.to.join(",")}\n${mail.subject}\n${mail.text}`)
    .digest("hex");
  return `mail:${hash.slice(0, 16)}`;
}

/* ------------------------------ Transports ---------------------------- */

function createMockTransport(config: MailerConfig): MailTransportLike {
  return {
    async sendMail(mail: OutgoingMail) {
      mockSequence += 1;
      const messageId = `mock-${mockSequence}@local.invalid`;
      mockOutbox.push({ ...mail, to: [...mail.to], messageId, at: new Date().toISOString() });
      console.log(
        `[mailer] mock mode - captured "${sanitiseSingleLine(mail.subject)}" to ${mail.to.length} recipient(s); no email sent`
      );
      void config;
      return { messageId };
    },
  };
}

function createLiveTransport(config: MailerConfig): MailTransportLike {
  const transporter = nodemailer.createTransport({
    host: "smtp.gmail.com",
    port: 465,
    secure: true,
    auth: { user: config.user, pass: config.appPassword },
  });
  return {
    async sendMail(mail: OutgoingMail) {
      const info = await transporter.sendMail(mail);
      return { messageId: typeof info.messageId === "string" ? info.messageId : undefined };
    },
  };
}

/**
 * Build the transport for the current env: a nodemailer SMTP transport when
 * Gmail is configured, otherwise the capturing mock transport. An explicit
 * override (tests) is returned unchanged.
 */
export function buildTransport(override?: MailTransportLike): MailTransportLike {
  if (override) return override;
  const config = readMailerConfig();
  if (!config.configured) return createMockTransport(config);
  const key = `${config.user}\u0000${config.from}`;
  if (!cachedLiveTransport || cachedLiveKey !== key) {
    cachedLiveTransport = createLiveTransport(config);
    cachedLiveKey = key;
  }
  return cachedLiveTransport;
}

/* -------------------------------- Send -------------------------------- */

const defaultSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Send one email. NEVER throws: validation problems, transport failures and
 * exhausted retries all return { ok: false, error } with a sanitised,
 * single-line error. In mock mode the mail is captured in the in-memory
 * outbox (getMockOutbox()) and nothing touches the network.
 */
export async function sendMail(input: SendMailInput, options: SendMailOptions = {}): Promise<SendMailResult> {
  const config = readMailerConfig();
  const mode: "live" | "mock" = options.transport ? "live" : config.configured ? "live" : "mock";
  const to = parseRecipientList(input.to);
  // In mock mode (or with an injected fake transport) there may be no
  // configured sender; a placeholder keeps capture working offline. Live
  // SMTP always has a real from because `configured` requires one.
  const from = (input.from?.trim() || config.from || config.user || "mailer@localhost.invalid").trim();
  const mail: OutgoingMail = {
    from,
    to,
    subject: sanitiseSingleLine(input.subject),
    text: typeof input.text === "string" ? input.text : "",
    ...(input.html ? { html: input.html } : {}),
  };
  const dedupeKey = dedupeKeyFor(mail);

  const fail = (error: string, attempts: number): SendMailResult => {
    const safe = sanitiseSingleLine(scrubSecrets(error, [config.appPassword, config.user]), 300) || "unknown mail error";
    recordLog({ dedupeKey, status: mode === "mock" ? "mock" : "failed", subject: mail.subject, at: new Date().toISOString(), error: safe });
    return { ok: false, error: safe, attempts, mode, dedupeKey };
  };

  try {
    const validationError = assertSafeMailMessage({ ...input, from });
    if (validationError) return fail(validationError, 0);

    const transport = buildTransport(options.transport);
    const maxRetries = options.maxRetries === undefined ? 2 : Math.max(0, Math.min(5, Math.floor(options.maxRetries)));
    const backoffMs = Math.max(0, options.backoffMs ?? 250);
    const sleep = options.sleep ?? defaultSleep;

    let lastError = "unknown mail error";
    for (let attempt = 1; attempt <= maxRetries + 1; attempt += 1) {
      try {
        const info = await transport.sendMail(mail);
        recordLog({
          dedupeKey,
          status: mode === "mock" ? "mock" : "sent",
          subject: mail.subject,
          at: new Date().toISOString(),
          error: null,
        });
        return { ok: true, messageId: info.messageId, attempts: attempt, mode, dedupeKey };
      } catch (error) {
        lastError = error instanceof Error ? error.message : "unknown mail error";
        if (attempt <= maxRetries && backoffMs > 0) {
          await sleep(backoffMs * 2 ** (attempt - 1));
        }
      }
    }
    return fail(lastError, maxRetries + 1);
  } catch (error) {
    return fail(error instanceof Error ? error.message : "unknown mail error", 0);
  }
}
