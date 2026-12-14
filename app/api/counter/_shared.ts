/**
 * Shared plumbing for /api/counter/** routes:
 * flag gate → auth → permission → rate limit → handler → error mapping.
 * Every counter response is no-store.
 */

import { NextResponse } from "next/server";
import { checkRateLimit, getClientIp, verifySameOrigin } from "@/lib/security/counter/compat";
import { flags } from "@/lib/inventory/flags";
import { InventoryError } from "@/lib/inventory/types";
import { can, type Permission } from "@/lib/security/counter/permissions";
import {
  hasRecentStepUp,
  resolveCounterActor,
  STEP_UP_REQUIRED_MESSAGE,
  type CounterActor,
} from "@/lib/security/counter/session";

export { assertStepUp, hasRecentStepUp, STEP_UP_MAX_AGE_MS } from "@/lib/security/counter/session";

export const NO_STORE = { "Cache-Control": "no-store" } as const;

export function counterJson(
  body: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {}
): NextResponse {
  return NextResponse.json(body, { status, headers: { ...NO_STORE, ...extraHeaders } });
}

export interface CounterRequestContext {
  actor: CounterActor;
  clientIp: string;
  body: <T>() => Promise<T>;
}

export interface CounterRouteOptions {
  /** Rate-limit bucket name (per route). */
  bucket: string;
  limit: number;
  windowMs?: number;
  /** Require a same-origin request (mutations). */
  requireSameOrigin?: boolean;
  /**
   * D-034: require a recent TOTP step-up, either unconditionally (true) or
   * decided per actor. Enforcement applies ONLY to password-derived
   * sources (hub-session / admin-session): counter PIN sessions are exempt
   * because the manager/cashier PIN login is the device credential, and the
   * dev auto-login arrives as such a session (non-production only).
   */
  requireStepUp?: boolean | ((actor: CounterActor) => boolean);
}

/**
 * Wraps a counter route handler. Returns 404 while COUNTER_ENABLED is off so
 * the surface does not even exist for the public site.
 */
export async function withCounter(
  request: Request,
  permission: Permission,
  options: CounterRouteOptions,
  handler: (ctx: CounterRequestContext) => Promise<NextResponse>
): Promise<NextResponse> {
  if (!flags.counterEnabled) {
    return counterJson({ error: "Not found.", code: "NOT_FOUND" }, 404);
  }
  if (options.requireSameOrigin && !verifySameOrigin(request)) {
    return counterJson({ error: "Cross-origin requests are not allowed.", code: "CSRF_FORBIDDEN" }, 403);
  }

  const actor = resolveCounterActor(request);
  if (!actor) {
    return counterJson({ error: "Sign in required.", code: "UNAUTHORIZED" }, 401);
  }
  if (!can(actor.actorRole, permission)) {
    return counterJson({ error: "You do not have permission for this action.", code: "PERMISSION_DENIED" }, 403);
  }
  const stepUpRequired =
    typeof options.requireStepUp === "function"
      ? options.requireStepUp(actor)
      : options.requireStepUp === true;
  if (
    stepUpRequired &&
    (actor.source === "hub-session" || actor.source === "admin-session") &&
    !hasRecentStepUp(actor)
  ) {
    return counterJson({ error: STEP_UP_REQUIRED_MESSAGE, code: "STEP_UP_REQUIRED" }, 403);
  }

  const clientIp = getClientIp(request);
  const rate = checkRateLimit(
    `${options.bucket}:${clientIp}:${actor.actorId}`,
    options.limit,
    options.windowMs ?? 60_000
  );
  if (!rate.allowed) {
    const retryAfterSec = Math.max(1, Math.ceil((rate.resetAt - Date.now()) / 1000));
    return counterJson(
      { error: "Too many requests. Please wait a moment.", code: "RATE_LIMITED" },
      429,
      { "Retry-After": String(retryAfterSec) }
    );
  }

  try {
    return await handler({
      actor,
      clientIp,
      body: async <T>() => {
        try {
          return (await request.json()) as T;
        } catch {
          throw new InventoryError("VALIDATION_ERROR", 400, "Invalid JSON body.");
        }
      },
    });
  } catch (err) {
    if (err instanceof InventoryError) {
      return counterJson({ error: err.message, code: err.code }, err.statusCode);
    }
    const coded = err as { code?: string; statusCode?: number; message?: string };
    if (coded.code === "PERMISSION_DENIED") {
      return counterJson({ error: coded.message ?? "Permission denied.", code: "PERMISSION_DENIED" }, 403);
    }
    // Coded errors that lost their class identity across module copies
    // (dev dual-bundling can split InventoryError) still keep their
    // client-safe code/status/message instead of flattening to a 500 (T6-B1).
    if (
      typeof coded.code === "string" &&
      typeof coded.statusCode === "number" &&
      coded.statusCode >= 400 &&
      coded.statusCode < 600 &&
      typeof coded.message === "string" &&
      coded.message.length > 0
    ) {
      return counterJson({ error: coded.message, code: coded.code }, coded.statusCode);
    }
    // Never leak driver/stack details to the client.
    return counterJson({ error: "Counter request failed. Please retry.", code: "INTERNAL_ERROR" }, 500);
  }
}
