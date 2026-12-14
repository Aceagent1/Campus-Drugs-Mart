/**
 * External-id <-> local-id mapping store (in-memory).
 *
 * One external id must map to exactly one local item, and one local item to
 * exactly one external id. A second, different claim on either side is a
 * conflict: it is recorded and the existing mapping is kept (never silently
 * overwritten). Barcodes (normalised like the counter repository does) are
 * a secondary link used to auto-match catalogue entries.
 *
 * In-memory only for now; the Postgres replacement must keep the same
 * semantics (see README.md). Server-side module (no client use).
 */

import type { Item } from "@/lib/inventory/types";
import type {
  ConflictRecord,
  ExternalProduct,
  MappingEntry,
} from "./types";

export function normalizeBarcode(code: string): string {
  return code.replace(/[^0-9A-Za-z]/g, "").toUpperCase();
}

export type MappingUpsertResult =
  | { ok: true; entry: MappingEntry }
  | { ok: false; conflict: ConflictRecord };

let conflictSeq = 0;

function mappingConflict(
  input: { externalId: string; localId: string; reason: string },
  nowIso: string,
): ConflictRecord {
  conflictSeq += 1;
  return {
    id: `mapping-conflict-${conflictSeq}`,
    entity: "product",
    field: "mapping",
    externalId: input.externalId,
    localId: input.localId,
    localValue: input.reason,
    remoteValue: null,
    // The pre-existing mapping stands; the new claim is rejected.
    winner: "local",
    resolvedAt: nowIso,
  };
}

export class MappingStore {
  private byExternal = new Map<string, MappingEntry>();
  private byLocal = new Map<string, string>();
  private byBarcode = new Map<string, string>();
  private conflictLog: ConflictRecord[] = [];

  constructor(entries: readonly MappingEntry[] = []) {
    for (const entry of entries) {
      // Seeding uses the same guard as upsert, minus the clock dependency.
      this.upsert(entry, entry.lastSyncedAt ?? "1970-01-01T00:00:00.000Z");
    }
  }

  /**
   * Add or refresh a mapping. Re-asserting the same pair is fine (lastSyncedAt
   * and barcode may update); any cross-claim is a recorded conflict.
   */
  upsert(
    input: {
      externalId: string;
      localId: string;
      barcode?: string | null;
      sourceProductId?: string | null;
      lastSyncedAt?: string | null;
    },
    nowIso: string,
  ): MappingUpsertResult {
    const externalId = input.externalId.trim();
    const localId = input.localId.trim();
    if (!externalId || !localId) {
      const conflict = mappingConflict(
        { externalId, localId, reason: "empty external or local id" },
        nowIso,
      );
      this.conflictLog.push(conflict);
      return { ok: false, conflict };
    }

    const existingByExternal = this.byExternal.get(externalId);
    if (existingByExternal && existingByExternal.localId !== localId) {
      const conflict = mappingConflict(
        {
          externalId,
          localId,
          reason: `external id already maps to local item ${existingByExternal.localId}`,
        },
        nowIso,
      );
      this.conflictLog.push(conflict);
      return { ok: false, conflict };
    }

    const existingExternalForLocal = this.byLocal.get(localId);
    if (existingExternalForLocal && existingExternalForLocal !== externalId) {
      const conflict = mappingConflict(
        {
          externalId,
          localId,
          reason: `local item already maps to external id ${existingExternalForLocal}`,
        },
        nowIso,
      );
      this.conflictLog.push(conflict);
      return { ok: false, conflict };
    }

    const barcode = input.barcode?.trim() ? normalizeBarcode(input.barcode) : null;
    if (barcode) {
      const barcodeOwner = this.byBarcode.get(barcode);
      if (barcodeOwner && barcodeOwner !== externalId) {
        const conflict = mappingConflict(
          {
            externalId,
            localId,
            reason: `barcode ${barcode} already maps to external id ${barcodeOwner}`,
          },
          nowIso,
        );
        this.conflictLog.push(conflict);
        return { ok: false, conflict };
      }
    }

    const entry: MappingEntry = {
      externalId,
      localId,
      barcode: barcode ?? existingByExternal?.barcode ?? null,
      sourceProductId: input.sourceProductId ?? existingByExternal?.sourceProductId ?? null,
      lastSyncedAt: input.lastSyncedAt ?? nowIso,
    };
    this.byExternal.set(externalId, entry);
    this.byLocal.set(localId, externalId);
    if (entry.barcode) this.byBarcode.set(entry.barcode, externalId);
    return { ok: true, entry };
  }

  touch(externalId: string, nowIso: string): void {
    const entry = this.byExternal.get(externalId);
    if (entry) entry.lastSyncedAt = nowIso;
  }

  getByExternalId(externalId: string): MappingEntry | null {
    return this.byExternal.get(externalId.trim()) ?? null;
  }

  getByLocalId(localId: string): MappingEntry | null {
    const externalId = this.byLocal.get(localId.trim());
    return externalId ? (this.byExternal.get(externalId) ?? null) : null;
  }

  getByBarcode(barcode: string): MappingEntry | null {
    const externalId = this.byBarcode.get(normalizeBarcode(barcode));
    return externalId ? (this.byExternal.get(externalId) ?? null) : null;
  }

  list(): MappingEntry[] {
    return [...this.byExternal.values()].sort((a, b) =>
      a.externalId.localeCompare(b.externalId),
    );
  }

  getConflicts(): readonly ConflictRecord[] {
    return this.conflictLog;
  }
}

/**
 * Pure conflict detection over a raw entry list (e.g. imported rows): one
 * external id claimed by two locals, or one barcode claimed by two external
 * ids, each yields a conflict record. Deterministic order/ids.
 */
export function detectMappingConflicts(
  entries: readonly MappingEntry[],
  nowIso: string,
): ConflictRecord[] {
  const conflicts: ConflictRecord[] = [];
  let seq = 0;
  const push = (
    externalId: string | null,
    localId: string | null,
    reason: string,
  ): void => {
    seq += 1;
    conflicts.push({
      id: `mapping-conflict-detect-${seq}`,
      entity: "product",
      field: "mapping",
      externalId,
      localId,
      localValue: reason,
      remoteValue: null,
      winner: "local",
      resolvedAt: nowIso,
    });
  };

  const localsByExternal = new Map<string, Set<string>>();
  const externalsByBarcode = new Map<string, Set<string>>();
  for (const entry of entries) {
    const externalKey = entry.externalId.trim();
    if (!localsByExternal.has(externalKey)) localsByExternal.set(externalKey, new Set());
    localsByExternal.get(externalKey)!.add(entry.localId.trim());
    const barcode = entry.barcode ? normalizeBarcode(entry.barcode) : "";
    if (barcode) {
      if (!externalsByBarcode.has(barcode)) externalsByBarcode.set(barcode, new Set());
      externalsByBarcode.get(barcode)!.add(externalKey);
    }
  }
  for (const externalId of [...localsByExternal.keys()].sort()) {
    const locals = [...(localsByExternal.get(externalId) ?? [])].sort();
    if (locals.length > 1) {
      push(
        externalId,
        locals[0] ?? null,
        `external id ${externalId} maps to ${locals.length} local items: ${locals.join(", ")}`,
      );
    }
  }
  for (const barcode of [...externalsByBarcode.keys()].sort()) {
    const externals = [...(externalsByBarcode.get(barcode) ?? [])].sort();
    if (externals.length > 1) {
      push(
        externals[0] ?? null,
        null,
        `barcode ${barcode} maps to ${externals.length} external ids: ${externals.join(", ")}`,
      );
    }
  }
  return conflicts;
}

/**
 * Auto-link remote products to local items by barcode. Returns how many new
 * links were created. Conflicting claims are recorded by the store.
 */
export function linkByBarcode(
  store: MappingStore,
  remoteProducts: readonly ExternalProduct[],
  localItems: readonly Item[],
  nowIso: string,
): number {
  const localByBarcode = new Map<string, Item>();
  for (const item of localItems) {
    for (const barcode of item.barcodes) {
      const key = normalizeBarcode(barcode.code);
      if (key && !localByBarcode.has(key)) localByBarcode.set(key, item);
    }
  }
  let linked = 0;
  for (const product of remoteProducts) {
    if (!product.barcode || store.getByExternalId(product.externalId)) continue;
    const item = localByBarcode.get(normalizeBarcode(product.barcode));
    if (!item) continue;
    const result = store.upsert(
      {
        externalId: product.externalId,
        localId: item.id,
        barcode: product.barcode,
        lastSyncedAt: nowIso,
      },
      nowIso,
    );
    if (result.ok) linked += 1;
  }
  return linked;
}
