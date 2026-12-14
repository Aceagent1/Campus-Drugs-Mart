/**
 * Pure helpers for `/api/health`.
 *
 * Kept separate from the route so the payload contract and the timeout guard
 * can be unit tested without booting Next.js or touching the data layer.
 */

/** The health probe must never hang a load balancer request. */
export const HEALTH_TIMEOUT_MS = 2000;

export type AdapterMode = "mock" | "supabase";

export interface HealthPayload {
  ok: true;
  data: {
    status: "ok";
    adapter: AdapterMode;
    uptimeSeconds: number;
    timestamp: string;
  };
}

export interface UnhealthyPayload {
  ok: false;
  error: {
    code: "unhealthy";
    message: "Service unavailable.";
  };
}

/** Only non-sensitive status fields; never settings, orders or file paths. */
export function healthPayload(
  adapter: AdapterMode,
  uptimeSeconds: number,
  timestamp: string = new Date().toISOString(),
): HealthPayload {
  const uptime = Number.isFinite(uptimeSeconds)
    ? Math.max(0, Math.floor(uptimeSeconds))
    : 0;

  return {
    ok: true,
    data: {
      status: "ok",
      adapter,
      uptimeSeconds: uptime,
      timestamp,
    },
  };
}

/** A generic failure body; details stay in server logs, not the response. */
export function unhealthyPayload(): UnhealthyPayload {
  return {
    ok: false,
    error: {
      code: "unhealthy",
      message: "Service unavailable.",
    },
  };
}

/**
 * Reject if `work` does not settle within `ms`. The timer is always cleared so
 * a slow-but-successful probe cannot keep the process alive.
 */
export function withTimeout<T>(
  work: Promise<T>,
  ms: number = HEALTH_TIMEOUT_MS,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;

  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error("Health check timed out."));
    }, ms);
  });

  return Promise.race([work, timeout]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}
