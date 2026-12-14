/**
 * DEMO_MODE flag reader (owner: B9 DEMO).
 *
 * Demo mode is OFF by default and is enabled only by setting
 * `DEMO_MODE=true` in the process environment (never via a committed
 * `.env*` value, never via a query param, cookie or any request input).
 *
 * Production expectation / launch guard: production must NEVER enable demo
 * mode. As defence in depth this reader hard-disables demo mode when
 * `NODE_ENV=production`, regardless of `DEMO_MODE`. The real launch guard
 * (`productionConfigIssues` in `lib/security/launch-config.ts`, owner B4 /
 * orchestrator) should ALSO refuse to boot when `DEMO_MODE=true` is set in
 * production — the same treatment `E2E_MODE` gets today — so a misconfigured
 * deployment fails loudly at startup instead of silently serving demo pages.
 * That guard edit is deliberately NOT made here (cross-owner change; see
 * `BUILD/mailbox/B4.md`).
 *
 * The flag is read on the server only. Demo pages gate on this reader
 * server-side and pass a plain boolean to client components; there is no
 * `NEXT_PUBLIC_DEMO_MODE` and nothing auto-enables demo mode.
 */

export interface DemoEnv {
  NODE_ENV?: string;
  DEMO_MODE?: string;
}

/**
 * True only when `DEMO_MODE=true` (case/space-insensitive, matching the
 * convention in `lib/inventory/flags.ts`) and the process is not production.
 */
export function isDemoModeEnabled(env: DemoEnv = process.env): boolean {
  if ((env.NODE_ENV ?? "").trim().toLowerCase() === "production") return false;
  return (env.DEMO_MODE ?? "").trim().toLowerCase() === "true";
}

export const demoFlags = {
  get enabled(): boolean {
    return isDemoModeEnabled();
  },
};
