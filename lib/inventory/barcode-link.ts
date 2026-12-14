/**
 * Fast barcode linking for catalogue-imported items (pure machine + repo ops).
 *
 * Catalogue items arrive with `barcodes: []`. This module is the single
 * place that decides what a valid code is, which item is next, how skip /
 * save / conflict transitions work, and how an internal CDM-###### code is
 * generated. The UI (BarcodeLinkScreen) and the route
 * (app/inventory/barcodes/link/route.ts) both go through it so the pure
 * state machine tested here is the flow the owner actually uses.
 *
 * A code is any trimmed string of 4..64 characters (EAN, Code128 or QR text).
 * Storage normalisation matches the memory repository: keep letters/digits,
 * upper-case. Validation is on the raw trimmed input, per spec.
 */

import type { InventoryRepository } from "./repository";
import { InventoryError, type Item } from "./types";

/* ------------------------------- Item view ------------------------------ */

export interface BarcodeLinkItemView {
  id: string;
  name: string;
  mrpPaise: number;
  hsn: string;
  gstRateBps: number;
  barcodes: string[];
  /** sidecar/catalogue metadata when known (never on the frozen Item) */
  sourceProductId: string | null;
  imagePath: string | null;
  categoryName: string | null;
}

export function toBarcodeLinkItemView(
  item: Item,
  meta?: { sourceProductId?: string | null; imagePath?: string | null; categoryName?: string | null }
): BarcodeLinkItemView {
  return {
    id: item.id,
    name: item.name,
    mrpPaise: item.mrpPaise,
    hsn: item.hsn,
    gstRateBps: item.gstRateBps,
    barcodes: item.barcodes.map((b) => b.code),
    sourceProductId: meta?.sourceProductId ?? null,
    imagePath: meta?.imagePath ?? null,
    categoryName: meta?.categoryName ?? null,
  };
}

export function isUnlinked(view: Pick<BarcodeLinkItemView, "barcodes">): boolean {
  return view.barcodes.length === 0;
}

/* ------------------------------ Code rules ------------------------------ */

export function normalizeBarcodeCode(raw: string): string {
  return raw.replace(/[^0-9A-Za-z]/g, "").toUpperCase();
}

export type BarcodeValidation =
  | { ok: true; raw: string; code: string }
  | { ok: false; message: string };

export function validateBarcodeInput(raw: string): BarcodeValidation {
  const trimmed = (raw ?? "").trim();
  if (trimmed.length < 4 || trimmed.length > 64) {
    return { ok: false, message: "Barcode must be 4 to 64 characters (scan or type it, then press Enter)." };
  }
  const code = normalizeBarcodeCode(trimmed);
  if (code.length < 4) {
    return { ok: false, message: "Barcode needs at least 4 letters or digits." };
  }
  return { ok: true, raw: trimmed, code };
}

/* --------------------------- Internal CDM code -------------------------- */

export const INTERNAL_CODE_PREFIX = "CDM-";

export function formatInternalCode(seq: number): string {
  if (!Number.isSafeInteger(seq) || seq < 1) {
    throw new RangeError("internal code sequence must be a positive integer");
  }
  return `${INTERNAL_CODE_PREFIX}${String(seq).padStart(6, "0")}`;
}

/** Next free CDM-###### sequence above every internal code already in use. */
export function nextInternalSequence(usedCodes: readonly string[]): number {
  let max = 0;
  for (const code of usedCodes) {
    const match = /^CDM-0*(\d+)$/i.exec(code.trim());
    if (match) max = Math.max(max, Number(match[1]));
  }
  return max + 1;
}

export function generateInternalCode(usedCodes: readonly string[]): string {
  return formatInternalCode(nextInternalSequence(usedCodes));
}

/* ------------------------------ State machine --------------------------- */

export interface BarcodeConflict {
  code: string;
  itemId: string;
  conflictingItemId: string;
  conflictingItemName: string;
}

export interface BarcodeLinkState {
  items: BarcodeLinkItemView[];
  skippedIds: string[];
  conflict: BarcodeConflict | null;
  lastSaved: { itemId: string; code: string } | null;
}

export function createBarcodeLinkState(items: readonly BarcodeLinkItemView[]): BarcodeLinkState {
  return {
    items: items.map((i) => ({ ...i, barcodes: [...i.barcodes] })),
    skippedIds: [],
    conflict: null,
    lastSaved: null,
  };
}

/** First unlinked, not-skipped item in queue order (null = done or all skipped). */
export function currentItem(state: BarcodeLinkState): BarcodeLinkItemView | null {
  const skipped = new Set(state.skippedIds);
  return (
    state.items.find((i) => isUnlinked(i) && !skipped.has(i.id)) ?? null
  );
}

export interface BarcodeLinkProgress {
  linked: number;
  total: number;
  remaining: number;
  skipped: number;
  label: string;
}

export function progressOf(state: BarcodeLinkState): BarcodeLinkProgress {
  const total = state.items.length;
  const linked = state.items.filter((i) => !isUnlinked(i)).length;
  const remaining = total - linked;
  const skipped = state.items.filter(
    (i) => isUnlinked(i) && state.skippedIds.includes(i.id)
  ).length;
  return { linked, total, remaining, skipped, label: `${linked}/${total} linked` };
}

/** Move the current item to the end of the queue (it stays unlinked). */
export function skipCurrent(state: BarcodeLinkState): BarcodeLinkState {
  const current = currentItem(state);
  if (!current) return state;
  return {
    ...state,
    skippedIds: state.skippedIds.includes(current.id)
      ? state.skippedIds
      : [...state.skippedIds, current.id],
    conflict: null,
  };
}

export function resumeSkipped(state: BarcodeLinkState): BarcodeLinkState {
  return { ...state, skippedIds: [] };
}

export function markConflict(
  state: BarcodeLinkState,
  conflict: BarcodeConflict
): BarcodeLinkState {
  return { ...state, conflict, lastSaved: null };
}

export function clearConflict(state: BarcodeLinkState): BarcodeLinkState {
  return { ...state, conflict: null };
}

/**
 * Record a successful save locally. Returns the new state, or the conflict
 * state when the code is already on another item in this list.
 */
export function markLinked(
  state: BarcodeLinkState,
  itemId: string,
  rawCode: string
): BarcodeLinkState {
  const validation = validateBarcodeInput(rawCode);
  if (!validation.ok) return state;
  const clash = state.items.find(
    (i) =>
      i.id !== itemId &&
      i.barcodes.some((c) => normalizeBarcodeCode(c) === validation.code)
  );
  if (clash) {
    return markConflict(state, {
      code: validation.code,
      itemId,
      conflictingItemId: clash.id,
      conflictingItemName: clash.name,
    });
  }
  return {
    ...state,
    conflict: null,
    skippedIds: state.skippedIds.filter((id) => id !== itemId),
    lastSaved: { itemId, code: validation.code },
    items: state.items.map((i) =>
      i.id === itemId && !i.barcodes.includes(validation.code)
        ? { ...i, barcodes: [...i.barcodes, validation.code] }
        : i
    ),
  };
}

/* ------------------------------ Repository ------------------------------ */

/** First unlinked item (after optional exclusions, e.g. UI-skipped ids). */
export function pickNextUnlinked(
  items: readonly BarcodeLinkItemView[],
  excludeIds: readonly string[] = []
): BarcodeLinkItemView | null {
  const excluded = new Set(excludeIds);
  return items.find((i) => isUnlinked(i) && !excluded.has(i.id)) ?? null;
}

export interface BarcodeLinkSnapshot {
  next: BarcodeLinkItemView | null;
  items: BarcodeLinkItemView[];
  linked: number;
  total: number;
  remaining: number;
  progressLabel: string;
}

export async function getBarcodeLinkSnapshot(
  repo: InventoryRepository,
  options: {
    excludeIds?: readonly string[];
    metaByItemId?: ReadonlyMap<string, { sourceProductId?: string | null; imagePath?: string | null; categoryName?: string | null }>;
  } = {}
): Promise<BarcodeLinkSnapshot> {
  const items = (await repo.listItems()).map((item) =>
    toBarcodeLinkItemView(item, options.metaByItemId?.get(item.id))
  );
  const linked = items.filter((i) => !isUnlinked(i)).length;
  return {
    next: pickNextUnlinked(items, options.excludeIds ?? []),
    items,
    linked,
    total: items.length,
    remaining: items.length - linked,
    progressLabel: `${linked}/${items.length} linked`,
  };
}

export interface LinkBarcodeResult {
  item: Item;
  code: string;
  alreadyLinked: boolean;
}

/**
 * Link one code to one item. Throws InventoryError BARCODE_IN_USE (409,
 * details carry the conflicting item) rather than ever overwriting, and
 * VALIDATION_ERROR for codes outside 4..64 chars. An optional trimmed name
 * applies the edit-panel rename in the same save.
 */
export async function linkBarcodeToItem(
  repo: InventoryRepository,
  itemId: string,
  rawCode: string,
  options: { name?: string | null } = {}
): Promise<LinkBarcodeResult> {
  const validation = validateBarcodeInput(rawCode);
  if (!validation.ok) {
    throw new InventoryError("VALIDATION_ERROR", 400, validation.message);
  }
  const existing = await repo.getItem(itemId);
  if (!existing) {
    throw new InventoryError("ITEM_NOT_FOUND", 404, "Item not found.");
  }
  const name = options.name?.trim() ? options.name.trim().replace(/\s+/g, " ") : null;
  if (name && (name.length > 200)) {
    throw new InventoryError("VALIDATION_ERROR", 400, "Name is too long (max 200 chars).");
  }

  const clash = await repo.getItemByBarcode(validation.code);
  if (clash && clash.id !== existing.id) {
    throw new InventoryError(
      "BARCODE_IN_USE",
      409,
      `Barcode ${validation.code} is already used by ${clash.name}.`,
      { conflictingItemId: clash.id, conflictingItemName: clash.name, code: validation.code }
    );
  }

  const alreadyLinked = existing.barcodes.some(
    (b) => normalizeBarcodeCode(b.code) === validation.code
  );
  const item = await repo.saveItem({
    ...existing,
    ...(name ? { name } : {}),
    barcodes: alreadyLinked
      ? existing.barcodes
      : [...existing.barcodes, { code: validation.code }],
  });
  return { item, code: validation.code, alreadyLinked };
}

/** Rename-only save for the edit panel (no code change). */
export async function renameItem(
  repo: InventoryRepository,
  itemId: string,
  rawName: string
): Promise<Item> {
  const name = rawName.trim().replace(/\s+/g, " ");
  if (!name || name.length > 200) {
    throw new InventoryError("VALIDATION_ERROR", 400, "Name is required (max 200 chars).");
  }
  const existing = await repo.getItem(itemId);
  if (!existing) {
    throw new InventoryError("ITEM_NOT_FOUND", 404, "Item not found.");
  }
  return repo.saveItem({ ...existing, name });
}
