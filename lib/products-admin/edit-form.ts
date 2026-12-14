/**
 * Pure helpers behind the products admin screen's edit form and selection.
 *
 * Model facts these helpers encode (verified in the real codebase):
 * - Counter `Item` (lib/inventory/types.ts) is the write model for this
 *   screen (POST /api/counter/owner/items -> saveItem). It has NO separate
 *   selling-price or image field: `mrpPaise` is the printed MRP in integer
 *   paise (₹1 = 100 paise) and also the counter's default charge
 *   (lib/inventory/bridge.ts: "Prices are NEVER bridged"). Storefront
 *   `Product.price`/`mrp` are likewise integer paise (types/index.ts:44-47)
 *   but belong to the admin console, not this screen.
 * - HSN/GST are blank-able in the form: blank means "keep the current
 *   value" - never a guessed default (D-011). Catalog-imported items carry
 *   placeholder gstRateBps 0 / hsn "" from catalog-sync; blank preserves
 *   whatever is stored so a name-only edit cannot silently invent tax data.
 * - A typed GST percent must be an explicit Indian slab (lib/inventory/
 *   import.ts set); anything else is an error, never rounded to a slab.
 */

import type { Barcode, Item, ItemInput } from "@/lib/inventory/types";
import { formatGstPercent, isAllowedGstBps } from "./bulk";

export interface ProductEditDraft {
  name: string;
  /** MRP in rupees as typed, e.g. "12.50". */
  mrpRupees: string;
  /** Counter category id; "" means none. */
  categoryId: string;
  /** "" = keep current HSN. */
  hsn: string;
  /** GST percent as typed, e.g. "5", "0.25". "" = keep current rate. */
  gstPercent: string;
  /** Single barcode field; "" = no barcodes. */
  barcode: string;
}

/** Integer paise -> rupees input text with two decimals ("12.50"). */
export function rupeesInputFromPaise(paise: number): string {
  return (paise / 100).toFixed(2);
}

/**
 * Rupees text -> integer paise. Accepts an optional ₹ sign, Indian digit
 * grouping commas and surrounding spaces ("₹1,234.5" -> 123450). Returns
 * null for anything that is not a plain amount with up to 2 decimals, and
 * for values that are not safe-integer paise.
 */
export function parseRupeesToPaise(value: string): number | null {
  const cleaned = value.replace(/[₹,\s]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const paise = Math.round(Number(cleaned) * 100);
  return Number.isSafeInteger(paise) ? paise : null;
}

/** Initialise the edit draft from the stored item (nothing invented). */
export function draftFromItem(item: Item): ProductEditDraft {
  return {
    name: item.name,
    mrpRupees: rupeesInputFromPaise(item.mrpPaise),
    categoryId: item.categoryId ?? "",
    hsn: item.hsn,
    gstPercent: formatGstPercent(item.gstRateBps),
    barcode: item.barcodes[0]?.code ?? "",
  };
}

export type BuildItemInputResult =
  | { ok: true; input: ItemInput }
  | { ok: false; errors: Partial<Record<keyof ProductEditDraft, string>> };

function normalizeBarcodeCode(code: string): string {
  return code.replace(/[^0-9A-Za-z]/g, "").toUpperCase();
}

/**
 * Build the full ItemInput for POST /api/counter/owner/items from a draft.
 * Fields the form does not edit (cost, supplier, shelf life, active and
 * prescription flags) are preserved from the stored item.
 */
export function buildItemInputFromDraft(item: Item, draft: ProductEditDraft): BuildItemInputResult {
  const errors: Partial<Record<keyof ProductEditDraft, string>> = {};

  const name = draft.name.trim().replace(/\s+/g, " ");
  if (name.length < 2 || name.length > 120) {
    errors.name = "Name must be 2-120 characters.";
  }

  const mrpPaise = parseRupeesToPaise(draft.mrpRupees);
  if (mrpPaise === null || mrpPaise <= 0) {
    errors.mrpRupees = "MRP must be a positive amount with up to 2 decimals.";
  }

  const categoryId = draft.categoryId.trim();
  if (categoryId.length > 120) {
    errors.categoryId = "Category is too long.";
  }

  let hsn = item.hsn;
  const hsnTyped = draft.hsn.trim();
  if (hsnTyped !== "") {
    if (/^\d{4,8}$/.test(hsnTyped)) hsn = hsnTyped;
    else errors.hsn = "HSN must be 4-8 digits (or blank to keep the current value).";
  }

  let gstRateBps = item.gstRateBps;
  const gstTyped = draft.gstPercent.trim().replace(/%$/, "").trim();
  if (gstTyped !== "") {
    if (!/^\d+(\.\d{1,2})?$/.test(gstTyped)) {
      errors.gstPercent = "Enter GST as a percent like 5 or 0.25 (or blank to keep).";
    } else {
      const bps = Math.round(Number(gstTyped) * 100);
      if (isAllowedGstBps(bps)) gstRateBps = bps;
      else errors.gstPercent = "GST must be one of 0, 0.25, 3, 5, 12, 18, 28 - it is never guessed.";
    }
  }

  let barcodes: Barcode[];
  const barcodeTyped = normalizeBarcodeCode(draft.barcode);
  const firstExisting = item.barcodes[0] ? normalizeBarcodeCode(item.barcodes[0].code) : "";
  if (barcodeTyped === "") {
    barcodes = [];
  } else if (!/^[0-9A-Z]{4,40}$/.test(barcodeTyped)) {
    errors.barcode = "Barcode must be 4-40 letters/digits.";
    barcodes = item.barcodes;
  } else if (barcodeTyped === firstExisting) {
    // Unchanged primary barcode: keep the stored list (extra codes/labels).
    barcodes = item.barcodes;
  } else {
    barcodes = [{ code: barcodeTyped }];
  }

  if (Object.keys(errors).length > 0 || mrpPaise === null) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    input: {
      id: item.id,
      name,
      categoryId: categoryId || null,
      hsn,
      gstRateBps,
      mrpPaise,
      costPaise: item.costPaise,
      supplierId: item.supplierId,
      reorderLevel: item.reorderLevel,
      shelfLifeDays: item.shelfLifeDays,
      isActive: item.isActive,
      isPrescriptionRequired: item.isPrescriptionRequired,
      // D-038 clearing choice: a non-blank GST field at submit clears the
      // unverified flag (the field is pre-filled with the current rate, so
      // any edit save that leaves it populated clears; blank preserves).
      taxUnverified: gstTyped !== "" ? false : item.taxUnverified,
      barcodes,
    },
  };
}

/* --------------------------- screen list helpers --------------------------- */

export interface ProductListRowLike {
  item: Item;
}

/** Case-insensitive substring search over name, barcodes, id and category. */
export function filterProductRows<T extends ProductListRowLike>(rows: readonly T[], query: string): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...rows];
  return rows.filter(({ item }) => {
    const haystacks = [
      item.name,
      item.id,
      item.categoryId ?? "",
      ...item.barcodes.map((b) => b.code),
    ];
    return haystacks.some((value) => value.toLowerCase().includes(q));
  });
}

/** Toggle one id in a selection list (pure; returns a new array). */
export function toggleSelectedId(selected: readonly string[], id: string): string[] {
  return selected.includes(id) ? selected.filter((entry) => entry !== id) : [...selected, id];
}

/** Select every given id, or clear when all are already selected (pure). */
export function toggleSelectAll(selected: readonly string[], ids: readonly string[]): string[] {
  const allSelected = ids.length > 0 && ids.every((id) => selected.includes(id));
  if (allSelected) {
    const remove = new Set(ids);
    return selected.filter((entry) => !remove.has(entry));
  }
  const next = [...selected];
  for (const id of ids) if (!next.includes(id)) next.push(id);
  return next;
}
