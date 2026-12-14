/**
 * Pure helpers for the counter scan flow (known-item qty chips, unknown-
 * barcode add-item popup). Framework-free so they can be unit-tested without
 * React/DOM. The frozen `Item` type (lib/inventory/types.ts) carries no image
 * field, so `itemImageUrl` only surfaces an image if a server payload happens
 * to carry one at runtime — it never invents one.
 */
import type { ItemInput } from "@/lib/inventory/types";

/* ------------------------------ Quantity chips ----------------------------- */

/** Quick-tap quantity chips shown on every cart line (default qty stays 1). */
export const QTY_CHIPS: readonly number[] = [1, 2, 3, 4, 5];

/** Clamp a requested line quantity into 1..maxQty (maxQty floored, at least 1). */
export function clampLineQty(qty: number, maxQty: number): number {
  const cap = Math.max(1, Math.floor(Number.isFinite(maxQty) ? maxQty : 1));
  const wanted = Number.isFinite(qty) ? Math.floor(qty) : 1;
  return Math.min(cap, Math.max(1, wanted));
}

/**
 * Parse a custom-typed line quantity. Returns null for blank/non-numeric
 * input (caller keeps the current qty); valid values are clamped 1..maxQty.
 */
export function parseCustomQty(raw: string, maxQty: number): number | null {
  const trimmed = raw.trim().replace(/\D/g, "");
  if (!trimmed) return null;
  const n = Number(trimmed);
  if (!Number.isFinite(n) || n <= 0) return null;
  return clampLineQty(n, maxQty);
}

/** Quantity a chip tap should set (chips above available stock clamp down). */
export function qtyForChip(chip: number, maxQty: number): number {
  return clampLineQty(chip, maxQty);
}

/* --------------------------- Scan lookup outcome --------------------------- */

/** Shape returned by GET /api/counter/scan. */
export interface ScanLookupResult {
  found?: boolean;
  code?: string;
  item?: unknown;
  stock?: unknown;
}

/** True only when the lookup explicitly reported a miss (found === false). */
export function isUnknownScan(result: ScanLookupResult | null | undefined): boolean {
  return !!result && result.found === false;
}

/** True when the lookup found both an item and its stock level. */
export function isFoundScan(
  result: ScanLookupResult | null | undefined
): result is ScanLookupResult & { found: true; item: unknown; stock: unknown } {
  return !!result && result.found === true && !!result.item && !!result.stock;
}

/* --------------------------------- Images ---------------------------------- */

/**
 * Registered image for an item, if the payload carries one. The frozen Item
 * type has no imageUrl/imagePath, so this reads optional runtime fields only
 * and returns null otherwise (caller renders a neutral tile — no fake images).
 */
export function itemImageUrl(item: unknown): string | null {
  if (!item || typeof item !== "object") return null;
  const record = item as Record<string, unknown>;
  for (const key of ["imageUrl", "imagePath", "image", "thumbnailUrl"]) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

/** Slug accepted by POST /api/admin/uploads/product-image (`^[a-z0-9-]{2,80}$`). */
export function photoSlugFor(name: string, barcode: string): string {
  const fromName = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/g, "");
  if (fromName.length >= 2) return fromName;
  const fromBarcode = barcode
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return fromBarcode.length >= 2 ? fromBarcode : "counter-item";
}

/* ------------------------- New (unknown-barcode) item ---------------------- */

/** GST choices offered on manual creates (mirrors InventoryScreen). */
export const GST_RATE_OPTIONS: readonly string[] = ["0", "0.25", "3", "5", "12", "18", "28"];

/** Default opening stock for a product registered from a scan: one unit on hand. */
export const DEFAULT_OPENING_QTY = 1;

/** Opening stock must be a whole 1..10000 so the scanned unit can be billed. */
export const OPENING_QTY_MAX = 10000;

/** Parse the opening-qty field: blank means the default (1); else 1..10000 or null. */
export function parseOpeningQty(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return DEFAULT_OPENING_QTY;
  if (!/^\d+$/.test(trimmed)) return null;
  const n = Number(trimmed);
  if (!Number.isInteger(n) || n < 1 || n > OPENING_QTY_MAX) return null;
  return n;
}

/** Rupee string ("₹1,234.50", "50") -> integer paise (0 when unusable). */
export function rupeesToPaise(value: string): number {
  const n = Number(value.replace(/[₹,\s]/g, ""));
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : 0;
}

export interface NewItemFormValues {
  name: string;
  mrp: string;
  /** Selected GST percent as a string (e.g. "5", "0.25"); "" = not chosen. */
  gstPercent: string;
  barcode: string;
  openingQty: string;
}

/**
 * Validate the unknown-barcode form. Returns the first error message, or null
 * when valid. GST is never guessed: an explicit choice is required.
 */
export function validateNewItemForm(values: NewItemFormValues): string | null {
  if (!values.name.trim()) return "Name is required.";
  if (!values.barcode.trim()) return "Barcode is required.";
  if (rupeesToPaise(values.mrp) <= 0) return "MRP must be greater than zero.";
  if (!values.gstPercent.trim() || Number.isNaN(Number(values.gstPercent))) {
    return "Choose the item's GST % — tax rates are never guessed.";
  }
  if (parseOpeningQty(values.openingQty) === null) {
    return `Opening stock must be a whole number between 1 and ${OPENING_QTY_MAX}.`;
  }
  return null;
}

export interface BuiltNewItem {
  itemInput: ItemInput;
  openingQty: number;
}

/**
 * Build the POST /api/counter/owner/items payload (same shape as
 * InventoryScreen's createItem) plus the opening stock quantity to receive
 * afterwards. Throws Error with the validation message when invalid.
 */
export function buildNewCounterItemInput(values: NewItemFormValues): BuiltNewItem {
  const error = validateNewItemForm(values);
  if (error) throw new Error(error);
  return {
    openingQty: parseOpeningQty(values.openingQty) ?? DEFAULT_OPENING_QTY,
    itemInput: {
      name: values.name.trim(),
      categoryId: null,
      hsn: "",
      gstRateBps: Math.round(Number(values.gstPercent) * 100),
      mrpPaise: rupeesToPaise(values.mrp),
      costPaise: 0,
      supplierId: null,
      reorderLevel: 0,
      shelfLifeDays: null,
      isActive: true,
      isPrescriptionRequired: false,
      barcodes: [{ code: values.barcode.trim() }],
    },
  };
}
