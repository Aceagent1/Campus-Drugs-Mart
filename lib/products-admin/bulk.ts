/**
 * Pure bulk-edit planner for counter items (products admin screen).
 *
 * The planner never writes and never invents values:
 * - `gstRateBps` is copied into a patch ONLY when the caller supplies it
 *   explicitly and it is one of the Indian GST slabs below. `undefined`
 *   means "leave untouched" and is omitted from the patch - never defaulted
 *   to 0 or any other slab (D-011: GST is never guessed). An explicit `0`
 *   (exempt slab) is a real caller choice and is preserved.
 * - Only the four bulk fields are copied; any extra runtime keys on the
 *   patch object are dropped. Image changes are deliberately NOT bulk
 *   patchable here: single-row image edits must pass
 *   `validateProductImage` (./image-upload) and the existing
 *   /api/admin/uploads/product-image endpoint in the edit form.
 * - Money is integer paise throughout the counter domain
 *   (lib/inventory/types.ts); this planner touches no money fields.
 *
 * Repository validation still runs on save (saveItem re-checks GST range,
 * reorder level, barcode uniqueness); the planner's per-row errors exist so
 * the UI can show exactly which selected rows would be refused and why.
 */

import type { Item } from "@/lib/inventory/types";

/** Indian GST slabs in basis points (500 = 5%). Same set as lib/inventory/import.ts. */
export const ALLOWED_GST_BPS = [0, 25, 300, 500, 1200, 1800, 2800] as const;
export type GstRateBps = (typeof ALLOWED_GST_BPS)[number];

export function isAllowedGstBps(value: unknown): value is GstRateBps {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    (ALLOWED_GST_BPS as readonly number[]).includes(value)
  );
}

/** The only fields a bulk edit may change. Absent (`undefined`) = untouched. */
export interface BulkPatch {
  isActive?: boolean;
  reorderLevel?: number;
  /** Counter category id, or null to clear. */
  categoryId?: string | null;
  /** Explicit GST slab in basis points; never guessed (see header). */
  gstRateBps?: number;
}

/** Minimal structural view of an item the planner needs (Item satisfies it). */
export interface BulkItemLike {
  id: string;
}

export interface PlannedBulkPatch {
  id: string;
  patch: BulkPatch;
}

export interface BulkRowError {
  id: string;
  field: string;
  message: string;
}

export interface BulkPlanSummary {
  selected: number;
  valid: number;
  invalid: number;
}

export interface BulkPlan {
  patches: PlannedBulkPatch[];
  errors: BulkRowError[];
  summary: BulkPlanSummary;
}

export interface BulkPlanOptions {
  /** When provided, a non-null categoryId must be a member (counter category ids). */
  categoryIds?: ReadonlySet<string> | readonly string[];
}

const MAX_REORDER_LEVEL = 100_000;
const MAX_CATEGORY_ID_LENGTH = 120;

/** Format a GST slab for display: 500 -> "5", 25 -> "0.25", 1800 -> "18". */
export function formatGstPercent(bps: number): string {
  const percent = bps / 100;
  return Number.isInteger(percent) ? String(percent) : String(percent);
}

function validatePatch(
  patch: BulkPatch,
  options: BulkPlanOptions
): { errors: Array<{ field: string; message: string }>; clean: BulkPatch | null } {
  const errors: Array<{ field: string; message: string }> = [];
  const clean: BulkPatch = {};

  if (patch.isActive !== undefined) {
    if (typeof patch.isActive === "boolean") clean.isActive = patch.isActive;
    else errors.push({ field: "isActive", message: "Active must be true or false." });
  }

  if (patch.reorderLevel !== undefined) {
    const value = patch.reorderLevel;
    if (Number.isInteger(value) && value >= 0 && value <= MAX_REORDER_LEVEL) {
      clean.reorderLevel = value;
    } else {
      errors.push({
        field: "reorderLevel",
        message: `Reorder level must be a whole number between 0 and ${MAX_REORDER_LEVEL}.`,
      });
    }
  }

  if (patch.categoryId !== undefined) {
    if (patch.categoryId === null) {
      clean.categoryId = null;
    } else if (typeof patch.categoryId === "string") {
      const categoryId = patch.categoryId.trim();
      if (!categoryId) {
        errors.push({ field: "categoryId", message: "Category id cannot be blank; use null to clear it." });
      } else if (categoryId.length > MAX_CATEGORY_ID_LENGTH) {
        errors.push({ field: "categoryId", message: "Category id is too long." });
      } else if (
        options.categoryIds !== undefined &&
        !new Set(options.categoryIds).has(categoryId)
      ) {
        errors.push({ field: "categoryId", message: `Unknown category "${categoryId}".` });
      } else {
        clean.categoryId = categoryId;
      }
    } else {
      errors.push({ field: "categoryId", message: "Category must be text or null." });
    }
  }

  if (patch.gstRateBps !== undefined) {
    // Never invent a slab: only an explicit allowed value passes, and an
    // invalid one fails every selected row instead of being rounded/guessed.
    if (isAllowedGstBps(patch.gstRateBps)) {
      clean.gstRateBps = patch.gstRateBps;
    } else {
      errors.push({
        field: "gstRateBps",
        message: `GST must be set explicitly to one of ${ALLOWED_GST_BPS.map(
          (bps) => `${formatGstPercent(bps)}%`
        ).join(", ")}; it is never guessed.`,
      });
    }
  }

  if (
    errors.length === 0 &&
    clean.isActive === undefined &&
    clean.reorderLevel === undefined &&
    clean.categoryId === undefined &&
    clean.gstRateBps === undefined
  ) {
    errors.push({ field: "patch", message: "Nothing to change: choose a value to apply." });
  }

  return { errors, clean: errors.length === 0 ? clean : null };
}

/**
 * Plan a bulk patch over `selectedIds`. Pure: no writes, no mutation of
 * inputs. Duplicate ids are de-duplicated (first occurrence wins); unknown
 * ids and invalid patch values produce per-row errors.
 */
export function planBulkPatch(
  items: readonly BulkItemLike[],
  selectedIds: readonly string[],
  patch: BulkPatch,
  options: BulkPlanOptions = {}
): BulkPlan {
  const byId = new Map(items.map((item) => [item.id, item]));
  const { errors: patchErrors, clean } = validatePatch(patch, options);

  const seen = new Set<string>();
  const patches: PlannedBulkPatch[] = [];
  const errors: BulkRowError[] = [];
  let selected = 0;

  for (const rawId of selectedIds) {
    const id = typeof rawId === "string" ? rawId.trim() : "";
    if (!id) {
      errors.push({ id: "", field: "id", message: "Empty selection entry." });
      continue;
    }
    if (seen.has(id)) continue;
    seen.add(id);
    selected += 1;

    if (!byId.has(id)) {
      errors.push({ id, field: "id", message: "Item is not in the current list (it may have been removed)." });
      continue;
    }
    if (patchErrors.length > 0 || clean === null) {
      for (const issue of patchErrors) errors.push({ id, field: issue.field, message: issue.message });
      continue;
    }
    patches.push({ id, patch: { ...clean } });
  }

  return {
    patches,
    errors,
    summary: { selected, valid: patches.length, invalid: selected - patches.length },
  };
}

/**
 * Merge a planned patch onto a full item, producing the complete ItemInput
 * shape the owner-items API (POST /api/counter/owner/items -> saveItem)
 * requires. Fields absent from the patch keep their current values.
 */
export function applyBulkPatch<T extends Item>(item: T, patch: BulkPatch): T {
  const next: BulkPatch = {};
  if (patch.isActive !== undefined) next.isActive = patch.isActive;
  if (patch.reorderLevel !== undefined) next.reorderLevel = patch.reorderLevel;
  if (patch.categoryId !== undefined) next.categoryId = patch.categoryId;
  if (patch.gstRateBps !== undefined) next.gstRateBps = patch.gstRateBps;
  return { ...item, ...next };
}
