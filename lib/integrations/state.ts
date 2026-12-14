/**
 * Process-wide integration state for the MOCK connector (server only).
 *
 * Holds the single mock connector, mapping store, processed webhook event
 * ids, originated sync ids (echo suppression), and the latest sync records
 * / conflicts for the status API + UI. Everything is in-memory and resets
 * on restart — acceptable for a labelled mock; the Postgres-backed store
 * replaces this module's internals later (see README.md).
 */

import { MappingStore } from "./mapping";
import { MockMedicalSoftwareConnector } from "./mock-connector";
import {
  DEFAULT_FIELD_WINNERS,
  type ConflictRecord,
  type FieldWinners,
  type SyncRecord,
} from "./types";

export interface IntegrationState {
  connector: MockMedicalSoftwareConnector;
  mapping: MappingStore;
  seenEventIds: Set<string>;
  seenSyncIds: Set<string>;
  records: SyncRecord[];
  conflicts: ConflictRecord[];
  lastSyncAt: string | null;
  winners: FieldWinners;
}

const globalForIntegrations = globalThis as typeof globalThis & {
  __cdmIntegrationState?: IntegrationState;
};

function freshState(): IntegrationState {
  return {
    connector: new MockMedicalSoftwareConnector(),
    mapping: new MappingStore(),
    seenEventIds: new Set<string>(),
    seenSyncIds: new Set<string>(),
    records: [],
    conflicts: [],
    lastSyncAt: null,
    winners: { ...DEFAULT_FIELD_WINNERS },
  };
}

export function getIntegrationState(): IntegrationState {
  globalForIntegrations.__cdmIntegrationState ??= freshState();
  return globalForIntegrations.__cdmIntegrationState;
}

/** Test hook: fresh mock state per test. */
export function resetIntegrationStateForTests(): void {
  delete globalForIntegrations.__cdmIntegrationState;
}

/** Merge records/conflicts keeping the newest `cap` entries, deduped by id. */
export function mergeSyncHistory(
  state: IntegrationState,
  records: readonly SyncRecord[],
  conflicts: readonly ConflictRecord[],
  cap = 200,
): void {
  const recordById = new Map(state.records.map((r) => [r.id, r]));
  for (const record of records) recordById.set(record.id, record);
  state.records = [...recordById.values()].slice(-cap);

  const conflictById = new Map(state.conflicts.map((c) => [c.id, c]));
  for (const conflict of conflicts) conflictById.set(conflict.id, conflict);
  state.conflicts = [...conflictById.values()].slice(-cap);
}
