import { mockRepositories } from "./mock";
import { configuredMode } from "./mock/store";
import type { Repositories } from "./types";

/**
 * Single place the app decides which adapter to use.
 *
 * Both modes use the same repository implementation; the persistence layer in
 * `mock/store` switches between a local atomic JSON file and a Supabase JSONB
 * row with optimistic locking. `configuredMode()` fails fast if Supabase is
 * selected but the credentials are missing.
 */
let cached: Repositories | null = null;

export function getRepositories(): Repositories {
  if (cached) return cached;
  const mode = configuredMode();
  cached = { ...mockRepositories, mode };
  return cached;
}

export function adapterMode(): "mock" | "supabase" {
  return getRepositories().mode;
}

export type { Repositories } from "./types";
