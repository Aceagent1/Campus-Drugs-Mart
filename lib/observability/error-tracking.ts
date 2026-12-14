/**
 * Minimal server-side error tracking.
 *
 * `reportError` always emits one structured JSON line through `console.error`.
 * When `ERROR_TRACKING_WEBHOOK_URL` is configured it also POSTs the same
 * sanitised report, best-effort, with a hard timeout. It never throws, and
 * callers should deliberately not await it so a slow webhook cannot delay an
 * error response.
 *
 * The payload intentionally contains only error/route metadata: no request
 * headers, cookies, bodies, phone numbers, tokens or other credentials.
 */

export const WEBHOOK_TIMEOUT_MS = 3000;
export const MAX_MESSAGE_LENGTH = 1000;
export const MAX_STACK_LENGTH = 3000;

const MAX_PATH_LENGTH = 512;
const MAX_ROUTE_LENGTH = 256;
const MAX_IDENTIFIER_LENGTH = 128;
const TRUNCATION_MARKER = "…[truncated]";

export interface ErrorTrackingContext {
  /** Request path, e.g. `/api/orders/[id]`; query/hash are stripped. */
  path?: string;
  /** Matched route template from Next.js, e.g. `/app/api/orders/[id]`. */
  route?: string;
  method?: string;
  digest?: string;
  runtime?: string;
}

export interface ErrorReport {
  event: "server_error";
  timestamp: string;
  message: string;
  stack?: string;
  digest?: string;
  path?: string;
  route?: string;
  method?: string;
  runtime?: string;
}

function stripControlCharacters(value: string): string {
  // Keep tab/newline for stacks; JSON.stringify escapes them onto one line.
  return value.replace(
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g,
    "",
  );
}

function truncate(value: string, maxLength: number): string {
  if (value.length <= maxLength) return value;
  const budget = Math.max(0, maxLength - TRUNCATION_MARKER.length);
  return `${value.slice(0, budget)}${TRUNCATION_MARKER}`;
}

/**
 * Remove values that must never leave the process: bearer tokens, JWTs,
 * key/value secrets, emails, phone numbers and long opaque tokens.
 */
function redactSensitive(value: string, maxLength: number): string {
  const bounded =
    value.length > maxLength * 2 ? value.slice(0, maxLength * 2) : value;

  const redacted = bounded
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]")
    .replace(
      /eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}/g,
      "[redacted-jwt]",
    )
    .replace(
      /\b(authorization|cookie|set-cookie|token|secret|password|passwd|otp|api[_-]?key|session)\b\s*[:=]\s*["']?[^\s"',;]+/gi,
      "$1=[redacted]",
    )
    .replace(
      /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
      "[redacted-email]",
    )
    .replace(/(?:\+?91[\s-]?)?[6-9]\d{9}\b/g, "[redacted-phone]")
    .replace(/\+?\d{10,15}\b/g, "[redacted-number]")
    .replace(/[A-Za-z0-9_-]{32,}/g, "[redacted-token]");

  return truncate(stripControlCharacters(redacted), maxLength);
}

function cleanIdentifier(
  value: unknown,
  maxLength: number,
): string | undefined {
  if (typeof value !== "string") return undefined;
  const cleaned = truncate(stripControlCharacters(value).trim(), maxLength);
  return cleaned || undefined;
}

/** Strip query/hash and redact opaque or phone-like path segments. */
function sanitizePath(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;

  const pathOnly = value.split(/[?#]/, 1)[0] ?? "";
  const segments = pathOnly.split("/").map((segment) => {
    if (!segment) return segment;
    if (/^[A-Za-z0-9_-]{20,}$/.test(segment) || /^\d{7,}$/.test(segment)) {
      return "[redacted]";
    }
    return segment;
  });

  const cleaned = truncate(
    stripControlCharacters(segments.join("/")),
    MAX_PATH_LENGTH,
  );
  return cleaned || undefined;
}

function readErrorMessage(error: unknown): string {
  if (typeof error === "string") return error || "Unknown error";

  if (error instanceof Error) {
    try {
      return error.message || error.name || "Error";
    } catch {
      return "Error";
    }
  }

  if (
    typeof error === "number" ||
    typeof error === "boolean" ||
    typeof error === "bigint"
  ) {
    return String(error);
  }

  if (typeof error === "object" && error !== null) {
    try {
      const message = (error as { message?: unknown }).message;
      if (typeof message === "string" && message) return message;
    } catch {
      // Fall through to a generic message; never inspect arbitrary objects.
    }
  }

  return "Unknown error";
}

function readErrorStack(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  try {
    const stack = (error as { stack?: unknown }).stack;
    return typeof stack === "string" && stack ? stack : undefined;
  } catch {
    return undefined;
  }
}

function readErrorDigest(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  try {
    return cleanIdentifier(
      (error as { digest?: unknown }).digest,
      MAX_IDENTIFIER_LENGTH,
    );
  } catch {
    return undefined;
  }
}

function safeTimestamp(now: Date): string {
  try {
    return now.toISOString();
  } catch {
    return new Date().toISOString();
  }
}

/**
 * Build the sanitised, JSON-serialisable report. Pure apart from `new Date()`,
 * which is injectable for deterministic tests.
 */
export function buildErrorReport(
  error: unknown,
  context: ErrorTrackingContext = {},
  now: Date = new Date(),
): ErrorReport {
  const safeContext =
    context && typeof context === "object" ? context : ({} as ErrorTrackingContext);

  const report: ErrorReport = {
    event: "server_error",
    timestamp: safeTimestamp(now),
    message: redactSensitive(
      readErrorMessage(error),
      MAX_MESSAGE_LENGTH,
    ),
  };

  const stack = readErrorStack(error);
  if (stack) report.stack = redactSensitive(stack, MAX_STACK_LENGTH);

  const digest =
    cleanIdentifier(safeContext.digest, MAX_IDENTIFIER_LENGTH) ??
    readErrorDigest(error);
  if (digest) report.digest = digest;

  const path = sanitizePath(safeContext.path);
  if (path) report.path = path;

  const route = cleanIdentifier(safeContext.route, MAX_ROUTE_LENGTH);
  if (route) report.route = route;

  const method = cleanIdentifier(safeContext.method, 16)?.toUpperCase();
  if (method) report.method = method;

  const runtime = cleanIdentifier(safeContext.runtime, 32);
  if (runtime) report.runtime = runtime;

  return report;
}

/**
 * Log and (optionally) forward one sanitised error report. Callers that must
 * not block should use `void reportError(...)`.
 */
export async function reportError(
  error: unknown,
  context: ErrorTrackingContext = {},
): Promise<void> {
  let report: ErrorReport;

  try {
    const safeContext =
      context && typeof context === "object"
        ? context
        : ({} as ErrorTrackingContext);
    report = buildErrorReport(error, {
      path: safeContext.path,
      route: safeContext.route,
      method: safeContext.method,
      digest: safeContext.digest,
      runtime: safeContext.runtime ?? process.env.NEXT_RUNTIME,
    });
  } catch {
    // A hostile value (e.g. a throwing getter) must not stop the log line.
    report = {
      event: "server_error",
      timestamp: new Date().toISOString(),
      message: "Unknown error",
    };
  }

  try {
    console.error(JSON.stringify(report));
  } catch {
    // Logging failures are not actionable here.
  }

  const webhookUrl = (process.env.ERROR_TRACKING_WEBHOOK_URL ?? "").trim();
  if (!webhookUrl) return;

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const controller = new AbortController();
    timer = setTimeout(() => controller.abort(), WEBHOOK_TIMEOUT_MS);

    await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(report),
      signal: controller.signal,
      cache: "no-store",
    });
  } catch {
    // Error tracking is best-effort: webhooks never affect the response.
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
