/**
 * Pure readiness evaluation (D-040): `npm run readiness`.
 *
 * No process.env, no fs, no DB and no adapter imports here — the CLI
 * (scripts/readiness.ts) probes the real environment and passes plain
 * booleans/counts in. Secret VALUES are never copied into a line: names,
 * present/missing, "length OK"/"too short" and counts only.
 *
 * Production gating mirrors the launch guard (D-035): missing env names,
 * short secrets and blank legal values only FAIL when
 * NODE_ENV=production. Outside production they are SKIP lines with the
 * detail still printed, so a local run exits 0. Hard failures in any
 * environment: DEMO_MODE on in production, and — when DATABASE_URL is
 * set — a missing migration marker or an incomplete DB probe.
 */

export type ReadinessStatus = "PASS" | "FAIL" | "SKIP";

export type ReadinessEnv = Record<string, string | undefined>;

export interface ReadinessLegalIssue {
  field: string;
  label: string;
}

export interface ReadinessCounts {
  gstUnverified?: number;
  unverifiedStock?: number;
}

export interface ReadinessInput {
  env: ReadinessEnv;
  legalIssues: readonly ReadinessLegalIssue[];
  /** Marker id -> present/enabled. Omit when no DB probe ran. */
  markers?: Readonly<Record<string, boolean>>;
  counts?: ReadinessCounts;
  /**
   * False (default) when DB settings were not read — the CLI cannot use
   * the storefront adapter because a read can seed-write (see
   * scripts/readiness.ts). Emits the SKIP line for the DB side.
   */
  dbSettingsRead?: boolean;
}

export interface ReadinessResult {
  lines: string[];
  /** Number of FAIL lines; the CLI exits 1 only when this is > 0. */
  failures: number;
  failureLines: string[];
}

export function formatReadinessLine(
  status: ReadinessStatus,
  label: string,
  detail: string,
): string {
  return `[${status}] ${label} — ${detail}`;
}

/** Env names whose presence is reported (names only, never values). */
export const READINESS_ENV_NAMES = [
  "DATABASE_URL",
  "DATA_ADAPTER",
  "APP_SESSION_SECRET",
  "OTP_PEPPER",
  "SESSION_SECRET",
] as const;

/** Secrets length-checked in production (D-035, launch-guard names). */
export const READINESS_SECRET_NAMES = [
  "APP_SESSION_SECRET",
  "OTP_PEPPER",
  "SESSION_SECRET",
] as const;

export const MIN_SECRET_LENGTH = 32;

/** Flags printed ON/OFF; values are not secret. "true"-only parsing
 *  mirrors lib/inventory/flags.ts and lib/demo/flags.ts. */
export const READINESS_FLAG_NAMES = [
  "COUNTER_ENABLED",
  "AUTOMATION_ENABLED",
  "MEDICINE_MODULE",
  "DEMO_MODE",
] as const;

export const MIGRATION_MARKERS: readonly { id: string; label: string; missingDetail: string }[] = [
  { id: "app_state_table", label: "Migration marker app_state table", missingDetail: "table missing (000)" },
  { id: "counter_items_table", label: "Migration marker counter_items table", missingDetail: "table missing (200)" },
  { id: "counter_cashiers_table", label: "Migration marker counter_cashiers table", missingDetail: "table missing (204)" },
  { id: "counter_devices_table", label: "Migration marker counter_devices table", missingDetail: "table missing (204)" },
  { id: "counter_hub_owner_table", label: "Migration marker counter_hub_owner table", missingDetail: "table missing (204)" },
  { id: "counter_items_tax_unverified_column", label: "Migration marker counter_items.tax_unverified column", missingDetail: "column missing (206)" },
  { id: "remembered_devices_table", label: "Migration marker remembered_devices table", missingDetail: "table missing (207)" },
  { id: "app_state_rls_enabled", label: "Migration marker app_state RLS enabled", missingDetail: "RLS not enabled (0002)" },
];

function present(env: ReadinessEnv, name: string): boolean {
  return typeof env[name] === "string" && env[name]!.trim().length > 0;
}

function isProduction(env: ReadinessEnv): boolean {
  return (env.NODE_ENV ?? "").trim().toLowerCase() === "production";
}

/** Raw flag parsing, mirroring lib/inventory/flags.ts (`=== "true"`). */
function flagOn(env: ReadinessEnv, name: string): boolean {
  return (env[name] ?? "").trim().toLowerCase() === "true";
}

export function evaluateReadiness(input: ReadinessInput): ReadinessResult {
  const { env, legalIssues, markers, counts } = input;
  const production = isProduction(env);
  const hasDb = present(env, "DATABASE_URL");
  const lines: string[] = [];
  const add = (status: ReadinessStatus, label: string, detail: string) => {
    lines.push(formatReadinessLine(status, label, detail));
  };

  // 1. Env names present (by name only).
  for (const name of READINESS_ENV_NAMES) {
    if (present(env, name)) {
      add("PASS", `Env ${name}`, "present");
    } else if (production) {
      add("FAIL", `Env ${name}`, "missing");
    } else {
      add("SKIP", `Env ${name}`, "missing (not required outside production)");
    }
  }

  // 2. Secret lengths, production only. Never the value, never its length.
  for (const name of READINESS_SECRET_NAMES) {
    if (!production) {
      add("SKIP", `Secret length ${name}`, "skipped outside production");
    } else if (!present(env, name)) {
      add("SKIP", `Secret length ${name}`, "missing (see env check above)");
    } else if (env[name]!.trim().length >= MIN_SECRET_LENGTH) {
      add("PASS", `Secret length ${name}`, "length OK");
    } else {
      add("FAIL", `Secret length ${name}`, "too short");
    }
  }

  // 3. Flags ON/OFF. DEMO_MODE on in production is the only flag failure.
  for (const name of READINESS_FLAG_NAMES) {
    const on = flagOn(env, name);
    if (name === "DEMO_MODE" && on && production) {
      add("FAIL", `Flag ${name}`, "ON in production (must be OFF)");
    } else {
      add("PASS", `Flag ${name}`, on ? "ON" : "OFF");
    }
  }

  // 4. Migration markers (only with DATABASE_URL; else SKIP per marker).
  for (const marker of MIGRATION_MARKERS) {
    if (!hasDb) {
      add("SKIP", marker.label, "no DATABASE_URL set");
    } else if (!markers) {
      add("FAIL", marker.label, "database probe did not complete");
    } else if (markers[marker.id] === true) {
      add("PASS", marker.label, "present");
    } else {
      add("FAIL", marker.label, marker.missingDetail);
    }
  }

  // 5. Blank legal values. Labels only — blanks have no value to leak.
  if (legalIssues.length === 0) {
    add("PASS", "Legal values", "all filled");
  } else if (production) {
    add("FAIL", "Legal values", `blank: ${legalIssues.map((i) => i.label).join(", ")}`);
  } else {
    add(
      "SKIP",
      "Legal values",
      `blank (launch-blocking in production): ${legalIssues.map((i) => i.label).join(", ")}`,
    );
  }
  if (!input.dbSettingsRead) {
    add(
      "SKIP",
      "Legal DB settings",
      "not read (adapter read can seed-write; env-only check above)",
    );
  }

  // 6. Counts (DATABASE_URL set only).
  const countLine = (label: string, value: number | undefined) => {
    if (!hasDb) {
      add("SKIP", label, "no DATABASE_URL set");
    } else if (typeof value === "number" && Number.isFinite(value)) {
      add("PASS", label, `count: ${value}`);
    } else {
      add("FAIL", label, "database probe did not complete");
    }
  };
  countLine("GST-unverified items", counts?.gstUnverified);
  countLine("Unverified-stock items", counts?.unverifiedStock);

  const failureLines = lines.filter((line) => line.startsWith("[FAIL]"));
  return { lines, failures: failureLines.length, failureLines };
}
