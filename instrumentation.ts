import type { Instrumentation } from "next";

import { reportError } from "@/lib/observability/error-tracking";

/**
 * Runs once when the Next.js server starts (not during `next build`).
 * In production an unsafe demo/mock configuration stops the process here
 * instead of silently serving a shop with fake payments or a leaked OTP.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { assertProductionConfig, trustProxyWarning } = await import("@/lib/security/launch-config");
  assertProductionConfig(process.env);
  const proxyWarning = trustProxyWarning(process.env);
  if (proxyWarning) console.warn(proxyWarning);
}

/**
 * Next.js server-error hook (App Router `instrumentation.ts`).
 * Fire-and-forget on purpose: a slow tracking webhook must not delay the
 * response. The tracker sanitises the payload and swallows all failures.
 */
export const onRequestError: Instrumentation.onRequestError = (
  error,
  request,
  context,
) => {
  void reportError(error, {
    path: request.path,
    route: context.routePath,
    method: request.method,
    runtime: process.env.NEXT_RUNTIME,
  });
};
