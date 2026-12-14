/**
 * Counter production launch guard.
 *
 * Pure, injectable checks so the guard stays unit-testable without booting
 * Next.js or a real repository (mirrors lib/security/launch-config.ts).
 *
 * `assertCounterProductionReady()` fails closed in production when the
 * counter would run on unsafe settings:
 *  - COUNTER_ENABLED on while the inventory repository is the memory one
 *    (detected via an injected probe so tests/orchestrator wiring decide
 *    what counts as memory; the default probe assumes memory unless
 *    DATA_ADAPTER=supabase selects the Postgres repository),
 *  - DEMO_MODE on (practice/demo data must never serve a live counter),
 *  - the effective counter signing secret missing or shorter than 32 chars
 *    (APP_SESSION_SECRET when compat.ts would use it, otherwise the
 *    serverSecret() path in lib/security/crypto.ts, i.e. OTP_PEPPER),
 *  - COUNTER_ALLOW_MEMORY_REPO set to any non-empty value (the demo escape
 *    hatch in lib/inventory/services.ts keys off presence, so even "false"
 *    counts as set — remove the variable entirely),
 *  - COUNTER_ENABLED on while DATA_ADAPTER is not "supabase" (D-035: the
 *    mock/other adapter is refused in production; a pg DATABASE_URL-only
 *    deployment must therefore also set DATA_ADAPTER=supabase),
 *  - any present secret (APP_SESSION_SECRET, OTP_PEPPER, SESSION_SECRET)
 *    shorter than 32 chars (D-035; the variable is named, never its value).
 *
 * Wiring into getCounterServices() / withCounter() is left to the owners of
 * those files; see BUILD/mailbox/ORCHESTRATOR.md for the exact diff.
 */

export interface CounterLaunchEnv {
  NODE_ENV?: string;
  COUNTER_ENABLED?: string;
  DEMO_MODE?: string;
  NEXT_PUBLIC_DEMO_MODE?: string;
  APP_SESSION_SECRET?: string;
  OTP_PEPPER?: string;
  SESSION_SECRET?: string;
  COUNTER_ALLOW_MEMORY_REPO?: string;
  DATA_ADAPTER?: string;
  [key: string]: string | undefined;
}

export interface CounterLaunchOptions {
  env?: CounterLaunchEnv;
  /** True when the active repository is the in-memory implementation. */
  isMemoryRepository?: boolean;
  /** Alias for isMemoryRepository. */
  memoryRepository?: boolean;
  /** Alias for isMemoryRepository. */
  isMemoryRepo?: boolean;
  /** "memory" counts as memory; anything else (e.g. "postgres") does not. */
  repositoryKind?: string;
  /** Probe evaluated lazily; overrides the boolean flags above. */
  probeMemoryRepository?: () => boolean;
}

export const MIN_COUNTER_SECRET_LENGTH = 32;

/** Every present value of these must be >= MIN_COUNTER_SECRET_LENGTH (D-035). */
const SECRET_VARIABLES = ["APP_SESSION_SECRET", "OTP_PEPPER", "SESSION_SECRET"] as const;

const TRUTHY = new Set(["1", "true", "yes", "on"]);

function isProduction(env: CounterLaunchEnv): boolean {
  return (env.NODE_ENV ?? "").trim().toLowerCase() === "production";
}

function isOn(value: string | undefined): boolean {
  return TRUTHY.has((value ?? "").trim().toLowerCase());
}

/** Effective HMAC secret compat.ts would use for counter sessions. */
function effectiveCounterSecret(env: CounterLaunchEnv): string {
  const appSecret = (env.APP_SESSION_SECRET ?? "").trim();
  // compat.getRuntimeSecret: APP_SESSION_SECRET wins from 16 chars up,
  // otherwise it falls back to serverSecret() (OTP_PEPPER).
  if (appSecret.length >= 16) return appSecret;
  return (env.OTP_PEPPER ?? "").trim();
}

function resolveIsMemoryRepository(
  env: CounterLaunchEnv,
  options: CounterLaunchOptions | undefined
): boolean {
  if (options?.probeMemoryRepository) return options.probeMemoryRepository();
  if (typeof options?.isMemoryRepository === "boolean") return options.isMemoryRepository;
  if (typeof options?.memoryRepository === "boolean") return options.memoryRepository;
  if (typeof options?.isMemoryRepo === "boolean") return options.isMemoryRepo;
  if (options?.repositoryKind !== undefined) {
    return options.repositoryKind.trim().toLowerCase() === "memory";
  }
  // Default probe: until a Postgres repository is selected via
  // DATA_ADAPTER=supabase, services fall back to the memory repository.
  return (env.DATA_ADAPTER ?? "").trim().toLowerCase() !== "supabase";
}

function parseArgs(
  optionsOrEnv?: CounterLaunchOptions | CounterLaunchEnv | boolean,
  probe?: boolean | (() => boolean) | CounterLaunchOptions
): { env: CounterLaunchEnv; options: CounterLaunchOptions } {
  let env: CounterLaunchEnv = { ...(process.env as CounterLaunchEnv) };
  let options: CounterLaunchOptions = {};

  const applyProbeArg = (value: boolean | (() => boolean) | CounterLaunchOptions) => {
    if (typeof value === "boolean") options = { ...options, isMemoryRepository: value };
    else if (typeof value === "function") options = { ...options, probeMemoryRepository: value };
    else options = { ...options, ...value };
  };

  if (typeof optionsOrEnv === "boolean") {
    options = { isMemoryRepository: optionsOrEnv };
  } else if (optionsOrEnv && typeof optionsOrEnv === "object") {
    const candidate = optionsOrEnv as CounterLaunchOptions & CounterLaunchEnv;
    if (
      candidate.env !== undefined ||
      candidate.isMemoryRepository !== undefined ||
      candidate.memoryRepository !== undefined ||
      candidate.isMemoryRepo !== undefined ||
      candidate.repositoryKind !== undefined ||
      candidate.probeMemoryRepository !== undefined
    ) {
      options = candidate as CounterLaunchOptions;
      if (candidate.env) env = candidate.env;
    } else {
      // Treated as a bare env object.
      env = candidate as CounterLaunchEnv;
    }
  }
  if (probe !== undefined) applyProbeArg(probe);
  if (options.env) env = options.env;
  return { env, options };
}

/**
 * Every reason the counter is unsafe to expose in production.
 * An empty list means the production configuration is clean.
 * Non-production environments always return an empty list.
 */
export function counterProductionIssues(
  optionsOrEnv?: CounterLaunchOptions | CounterLaunchEnv | boolean,
  probe?: boolean | (() => boolean) | CounterLaunchOptions
): string[] {
  const { env, options } = parseArgs(optionsOrEnv, probe);
  if (!isProduction(env)) return [];

  const issues: string[] = [];

  if (isOn(env.COUNTER_ENABLED) && resolveIsMemoryRepository(env, options)) {
    issues.push(
      "COUNTER_ENABLED is on but the inventory repository is the in-memory repository; sales and stock would be lost on restart. Use the Postgres repository (DATA_ADAPTER=supabase) in production."
    );
  }

  // D-035 (a): DATA_ADAPTER !== "supabase" counts as the mock adapter for
  // this guard. A pg DATABASE_URL-only deployment must therefore also set
  // DATA_ADAPTER=supabase — DATABASE_URL alone does not satisfy the guard.
  if (
    isOn(env.COUNTER_ENABLED) &&
    (env.DATA_ADAPTER ?? "").trim().toLowerCase() !== "supabase"
  ) {
    issues.push(
      "COUNTER_ENABLED is on in production but DATA_ADAPTER is not 'supabase' (mock/other adapter refused); set DATA_ADAPTER=supabase. A pg DATABASE_URL-only deployment must also set DATA_ADAPTER=supabase."
    );
  }

  // D-035 (b): every present secret must be long enough. Name the variable
  // only — never emit the value.
  for (const name of SECRET_VARIABLES) {
    const value = (env[name] ?? "").trim();
    if (value.length > 0 && value.length < MIN_COUNTER_SECRET_LENGTH) {
      issues.push(
        `${name} secret is present but shorter than ${MIN_COUNTER_SECRET_LENGTH} characters; set ${name} to at least ${MIN_COUNTER_SECRET_LENGTH} characters.`
      );
    }
  }

  if (isOn(env.DEMO_MODE) || isOn(env.NEXT_PUBLIC_DEMO_MODE)) {
    issues.push(
      "DEMO_MODE is on in production; demo/practice data must never serve a live counter."
    );
  }

  if (effectiveCounterSecret(env).length < MIN_COUNTER_SECRET_LENGTH) {
    issues.push(
      `Counter signing secret is missing or shorter than ${MIN_COUNTER_SECRET_LENGTH} characters; set APP_SESSION_SECRET (${MIN_COUNTER_SECRET_LENGTH}+ chars) or OTP_PEPPER (the serverSecret() path, ${MIN_COUNTER_SECRET_LENGTH}+ chars).`
    );
  }

  if ((env.COUNTER_ALLOW_MEMORY_REPO ?? "").trim().length > 0) {
    issues.push(
      "COUNTER_ALLOW_MEMORY_REPO is set in production; it is a demo escape hatch that loses data on restart. Remove the variable entirely."
    );
  }

  return issues;
}

export function assertCounterProductionReady(
  optionsOrEnv?: CounterLaunchOptions | CounterLaunchEnv | boolean,
  probe?: boolean | (() => boolean) | CounterLaunchOptions
): void {
  const issues = counterProductionIssues(optionsOrEnv, probe);
  if (issues.length === 0) return;
  throw new Error(
    `[counter-launch] Refusing to run the counter with an unsafe production configuration:\n- ${issues.join("\n- ")}`
  );
}

/**
 * Runs `fn` only after the launch guard passes. Sync throws happen before
 * `fn` runs; async functions are returned as-is once the guard passes.
 */
export function withLaunchGuard<T>(
  fn: () => T,
  optionsOrEnv?: CounterLaunchOptions | CounterLaunchEnv | boolean,
  probe?: boolean | (() => boolean) | CounterLaunchOptions
): T {
  assertCounterProductionReady(optionsOrEnv, probe);
  return fn();
}

/**
 * Development-only convenience gate (dev auto-login / first-run provisioning).
 *
 * Allowed only outside production and only when DEMO_MODE is not on:
 * DEMO_MODE is a practice-facing flag and must never be what enables an
 * automatic manager session. PIN login remains available in that case.
 * Wire this in place of the bare NODE_ENV check in
 * ensureDevCounterSetup() — see BUILD/mailbox/ORCHESTRATOR.md.
 */
export function isCounterDevAutoLoginAllowed(
  env: CounterLaunchEnv = { ...(process.env as CounterLaunchEnv) }
): boolean {
  if (isProduction(env)) return false;
  if (isOn(env.DEMO_MODE) || isOn(env.NEXT_PUBLIC_DEMO_MODE)) return false;
  return true;
}
