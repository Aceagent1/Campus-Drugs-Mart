/**
 * Storefront catalogue -> counter item master sync (pure planning + apply).
 *
 * Source shape: the storefront `Product` (types/index.ts:38). Money there is
 * ALREADY integer paise: `price` = selling price in paise, `mrp` = printed MRP
 * in paise (seed sets both from the owner price list, data/seed.ts). So
 * mrpPaise here is `product.mrp` when it is a positive safe integer, falling
 * back to `product.price`. No rupee conversion happens anywhere in this file.
 *
 * `Item.sourceProductId` (D-039) now persists the counter<->storefront
 * link (counter_items.source_product_id, migration 202) and sync writes
 * it on create/update. The sidecar below still carries the fields Item
 * has no home for (imagePath, categoryName, needs* flags); idempotency
 * is via the sidecar map (sourceProductId -> itemId) — and, once linked,
 * via the item's own sourceProductId (existingFromItemsAndSidecar) —
 * NOT via a fabricated item id (Postgres counter_items.id is uuid).
 *
 * Never-invent rules enforced here:
 * - barcodes start EMPTY (never guessed from name/slug/price);
 * - GST / HSN / cost stay null in the sidecar row (needsTaxReview: true).
 *   On --apply a *repository placeholder* (gstRateBps 0, hsn "", costPaise 0)
 *   is stored only because the frozen Item fields are non-nullable; updates
 *   always preserve any already-reviewed tax/cost values.
 * - opening stock is 0: no stock movement is posted by a catalogue sync.
 */

import type { InventoryRepository } from "./repository";
import type { Item } from "./types";

/** Structural subset of the storefront Product actually used (types/index.ts). */
export interface StorefrontProductLike {
  id: string;
  name: string;
  categoryId: string;
  /** selling price, integer paise (types/index.ts:44-45) */
  price: number;
  /** printed MRP, integer paise (types/index.ts:46-47) */
  mrp: number;
  imageUrl?: string | null;
  rxRequired?: boolean;
  archived?: boolean;
}

export interface StorefrontCategoryLike {
  id: string;
  name: string;
}

export type CatalogImageKind = "none" | "svg" | "raster" | "remote";

export interface CatalogRow {
  sourceProductId: string;
  name: string;
  /** storefront category id (e.g. "cat_skincare") - kept in sidecar only */
  categoryId: string | null;
  categoryName: string | null;
  /** printed MRP in paise (product.mrp, fallback product.price) */
  mrpPaise: number;
  /** selling price in paise (product.price) */
  pricePaise: number;
  imagePath: string | null;
  imageKind: CatalogImageKind;
  isPrescriptionRequired: boolean;
  /** Opening units posted on create, marked unverified until a stock count (D-013). */
  openingStock: number;
  needsBarcode: true;
  needsTaxReview: true;
  /** Sidecar placeholders: unknown from the storefront, never invented. */
  hsn: null;
  gstRateBps: null;
  costPaise: null;
  barcodes: [];
}

export interface CatalogSidecarEntry {
  sourceProductId: string;
  itemId: string;
  imagePath: string | null;
  categoryName: string | null;
  needsBarcode: boolean;
  needsTaxReview: boolean;
}

/** sourceProductId -> entry. Persisted by the CLI --state file. */
export type CatalogSidecar = Record<string, CatalogSidecarEntry>;

/** An existing counter item plus what the sidecar knows about it. */
export interface ExistingCatalogItem {
  item: Item;
  sourceProductId: string | null;
  imagePath?: string | null;
}

export function imageKindFor(imagePath: string | null | undefined): CatalogImageKind {
  if (!imagePath?.trim()) return "none";
  const value = imagePath.trim();
  if (/^https?:\/\//i.test(value)) return "remote";
  const ext = value.toLowerCase().split(/[?#]/)[0]?.split(".").pop() ?? "";
  if (ext === "svg") return "svg";
  if (["jpg", "jpeg", "png", "webp", "avif"].includes(ext)) return "raster";
  return "none";
}

export function mapProductToCatalogRow(
  product: StorefrontProductLike,
  categoriesById?: ReadonlyMap<string, string>
): CatalogRow {
  const sourceProductId = product.id?.trim() ?? "";
  const name = product.name?.trim().replace(/\s+/g, " ") ?? "";
  if (!sourceProductId) throw new RangeError("catalogue product is missing an id (sourceProductId)");
  if (!name) throw new RangeError(`catalogue product ${sourceProductId} is missing a name`);
  if (!Number.isSafeInteger(product.price) || product.price < 0) {
    throw new RangeError(`catalogue product ${sourceProductId} price must be integer paise >= 0`);
  }
  const mrpPaise =
    Number.isSafeInteger(product.mrp) && product.mrp > 0 ? product.mrp : product.price;
  const imagePath = product.imageUrl?.trim() ? product.imageUrl.trim() : null;
  return {
    sourceProductId,
    name,
    categoryId: product.categoryId?.trim() ? product.categoryId.trim() : null,
    categoryName: product.categoryId ? (categoriesById?.get(product.categoryId) ?? null) : null,
    mrpPaise,
    pricePaise: product.price,
    imagePath,
    imageKind: imageKindFor(imagePath),
    isPrescriptionRequired: product.rxRequired === true,
    openingStock: 50,
    needsBarcode: true,
    needsTaxReview: true,
    hsn: null,
    gstRateBps: null,
    costPaise: null,
    barcodes: [],
  };
}

export function mapProductsToCatalogRows(
  products: readonly StorefrontProductLike[],
  categories: readonly StorefrontCategoryLike[] = []
): CatalogRow[] {
  const byId = new Map(categories.map((c) => [c.id, c.name]));
  return products.map((p) => mapProductToCatalogRow(p, byId));
}

/* ------------------------------ Thumbnails ------------------------------ */

export const CATALOG_THUMB_WIDTHS = [96, 320] as const;

/** Filesystem-safe stem for a sourceProductId, e.g. "prd_soap-100g". */
export function sanitizeSourceProductIdForFile(sourceProductId: string): string {
  const clean = sourceProductId.replace(/[^A-Za-z0-9_-]+/g, "_").replace(/^_+|_+$/g, "");
  return clean || "unknown";
}

export interface ThumbPaths {
  thumb96Path: string;
  thumb320Path: string;
  thumb96File: string;
  thumb320File: string;
}

export function thumbPathsFor(
  sourceProductId: string,
  thumbUrlPrefix = "/catalog-thumbs"
): ThumbPaths {
  const stem = sanitizeSourceProductIdForFile(sourceProductId);
  const prefix = thumbUrlPrefix.replace(/\/+$/, "");
  return {
    thumb96Path: `${prefix}/${stem}-96.webp`,
    thumb320Path: `${prefix}/${stem}-320.webp`,
    thumb96File: `${stem}-96.webp`,
    thumb320File: `${stem}-320.webp`,
  };
}

export type ThumbSkipReason = "no-image" | "svg" | "remote-or-unsupported" | null;

export interface ThumbPlanEntry extends ThumbPaths {
  sourceProductId: string;
  imagePath: string | null;
  canThumbnail: boolean;
  skipReason: ThumbSkipReason;
}

/** Pure plan only - no sharp, no fs. The CLI executes this plan. */
export function thumbPlanForRow(row: CatalogRow): ThumbPlanEntry {
  const paths = thumbPathsFor(row.sourceProductId);
  let skipReason: ThumbSkipReason = null;
  if (row.imageKind === "none" || !row.imagePath) skipReason = "no-image";
  else if (row.imageKind === "svg") skipReason = "svg";
  else if (row.imageKind === "remote") skipReason = "remote-or-unsupported";
  return {
    sourceProductId: row.sourceProductId,
    imagePath: row.imagePath,
    canThumbnail: skipReason === null,
    skipReason,
    ...paths,
  };
}

/* --------------------------------- Plan --------------------------------- */

export interface CatalogPlanUpdate {
  row: CatalogRow;
  existing: Item;
  changes: string[];
}

export interface CatalogPlanDuplicate {
  row: CatalogRow;
  reason: string;
  conflictingItemId: string | null;
  conflictingItemName: string | null;
}

export interface CatalogPlanSkip {
  row: CatalogRow;
  existing: Item;
  reason: "unchanged";
}

export interface CatalogPlanSummary {
  total: number;
  create: number;
  update: number;
  skip: number;
  duplicate: number;
  noImage: number;
  thumbSkipped: number;
  needsBarcode: number;
  needsTaxReview: number;
}

export interface CatalogPlan {
  create: CatalogRow[];
  update: CatalogPlanUpdate[];
  skip: CatalogPlanSkip[];
  duplicate: CatalogPlanDuplicate[];
  /** Rows (create+update+skip) with no usable image; still imported. */
  noImage: CatalogRow[];
  thumbPlan: ThumbPlanEntry[];
  summary: CatalogPlanSummary;
}

function normalizedName(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * Build an idempotent plan. Matching precedence:
 * 1. sidecar sourceProductId -> existing item id (authoritative);
 * 2. an existing entry explicitly carrying the same sourceProductId;
 * 3. otherwise a same-name existing item is a DUPLICATE (never auto-merged),
 *    and a repeated sourceProductId inside `rows` is a DUPLICATE.
 */
export function buildCatalogPlan(
  rows: readonly CatalogRow[],
  existing: readonly ExistingCatalogItem[] = [],
  sidecar: CatalogSidecar = {}
): CatalogPlan {
  const bySourceId = new Map<string, ExistingCatalogItem>();
  const byItemId = new Map<string, ExistingCatalogItem>();
  const byName = new Map<string, ExistingCatalogItem>();
  for (const entry of existing) {
    byItemId.set(entry.item.id, entry);
    if (entry.sourceProductId) bySourceId.set(entry.sourceProductId, entry);
    const key = normalizedName(entry.item.name);
    if (!byName.has(key)) byName.set(key, entry);
  }
  for (const [sourceProductId, sidecarEntry] of Object.entries(sidecar)) {
    const linked = byItemId.get(sidecarEntry.itemId);
    if (linked && !bySourceId.has(sourceProductId)) {
      bySourceId.set(sourceProductId, { ...linked, sourceProductId });
    }
  }

  const create: CatalogRow[] = [];
  const update: CatalogPlanUpdate[] = [];
  const skip: CatalogPlanSkip[] = [];
  const duplicate: CatalogPlanDuplicate[] = [];
  const accepted: CatalogRow[] = [];
  const seenSourceIds = new Set<string>();

  for (const row of rows) {
    if (seenSourceIds.has(row.sourceProductId)) {
      duplicate.push({
        row,
        reason: `sourceProductId ${row.sourceProductId} appears more than once in the catalogue input`,
        conflictingItemId: null,
        conflictingItemName: null,
      });
      continue;
    }
    seenSourceIds.add(row.sourceProductId);

    const matched = bySourceId.get(row.sourceProductId);
    if (matched) {
      const changes: string[] = [];
      if (matched.item.name !== row.name) changes.push("name");
      if (matched.item.mrpPaise !== row.mrpPaise) changes.push("mrpPaise");
      if (changes.length > 0) update.push({ row, existing: matched.item, changes });
      else skip.push({ row, existing: matched.item, reason: "unchanged" });
      accepted.push(row);
      continue;
    }

    const nameClash = byName.get(normalizedName(row.name));
    if (nameClash) {
      duplicate.push({
        row,
        reason: `an item named "${nameClash.item.name}" already exists but is not linked to sourceProductId ${row.sourceProductId}`,
        conflictingItemId: nameClash.item.id,
        conflictingItemName: nameClash.item.name,
      });
      continue;
    }

    create.push(row);
    accepted.push(row);
  }

  const thumbPlan = accepted.map(thumbPlanForRow);
  const noImage = accepted.filter((r) => r.imageKind === "none" || !r.imagePath);
  return {
    create,
    update,
    skip,
    duplicate,
    noImage,
    thumbPlan,
    summary: {
      total: rows.length,
      create: create.length,
      update: update.length,
      skip: skip.length,
      duplicate: duplicate.length,
      noImage: noImage.length,
      thumbSkipped: thumbPlan.filter((t) => !t.canThumbnail).length,
      needsBarcode: accepted.filter((r) => r.needsBarcode).length,
      needsTaxReview: accepted.filter((r) => r.needsTaxReview).length,
    },
  };
}

/* --------------------------------- Apply -------------------------------- */

export interface CatalogApplyResult {
  created: number;
  updated: number;
  skipped: number;
  duplicates: number;
  /** Merged sidecar to persist (previous entries preserved). */
  sidecar: CatalogSidecar;
  itemIdBySourceId: Record<string, string>;
}

function sidecarEntry(row: CatalogRow, itemId: string): CatalogSidecarEntry {
  return {
    sourceProductId: row.sourceProductId,
    itemId,
    imagePath: row.imagePath,
    categoryName: row.categoryName,
    needsBarcode: true,
    needsTaxReview: true,
  };
}

/**
 * Apply a plan through the repository. Creates use the documented
 * placeholders for the frozen non-nullable tax/cost fields and carry NO
 * barcodes; each created item then receives its opening stock (50 units,
 * marked unverified until a stock count - D-013). Updates touch only
 * name/MRP and preserve barcodes, GST, HSN, cost, stock and flags.
 */
export async function applyCatalogPlan(
  repo: InventoryRepository,
  plan: CatalogPlan,
  options: { sidecar?: CatalogSidecar } = {}
): Promise<CatalogApplyResult> {
  const sidecar: CatalogSidecar = { ...(options.sidecar ?? {}) };
  const itemIdBySourceId: Record<string, string> = {};
  for (const [sourceProductId, entry] of Object.entries(sidecar)) {
    itemIdBySourceId[sourceProductId] = entry.itemId;
  }

  let created = 0;
  for (const row of plan.create) {
    const item = await repo.saveItem({
      name: row.name,
      sourceProductId: row.sourceProductId,
      // Counter categories are a separate id space (uuid in Postgres);
      // the storefront category is kept in the sidecar, never copied here.
      categoryId: null,
      hsn: "",
      gstRateBps: 0,
      mrpPaise: row.mrpPaise,
      costPaise: 0,
      supplierId: null,
      reorderLevel: 0,
      shelfLifeDays: null,
      isActive: true,
      isPrescriptionRequired: row.isPrescriptionRequired,
      // Placeholder GST 0 above was never verified (D-038): block at sale
      // until the owner sets a real GST rate in Products.
      taxUnverified: true,
      barcodes: [],
    });
    if (row.openingStock > 0) {
      await repo.applyMovement({
        itemId: item.id,
        type: "goods_received",
        quantityDelta: row.openingStock,
        reason: "Opening stock (unverified)",
        refType: "catalog_sync",
        refId: row.sourceProductId,
        actorId: "catalog-sync",
      });
    }
    sidecar[row.sourceProductId] = sidecarEntry(row, item.id);
    itemIdBySourceId[row.sourceProductId] = item.id;
    created++;
  }

  let updated = 0;
  for (const entry of plan.update) {
    const item = await repo.saveItem({
      ...entry.existing,
      name: entry.row.name,
      mrpPaise: entry.row.mrpPaise,
      sourceProductId: entry.row.sourceProductId,
    });
    sidecar[entry.row.sourceProductId] = sidecarEntry(entry.row, item.id);
    itemIdBySourceId[entry.row.sourceProductId] = item.id;
    updated++;
  }

  for (const entry of plan.skip) {
    sidecar[entry.row.sourceProductId] = sidecarEntry(entry.row, entry.existing.id);
    itemIdBySourceId[entry.row.sourceProductId] = entry.existing.id;
  }

  return {
    created,
    updated,
    skipped: plan.skip.length,
    duplicates: plan.duplicate.length,
    sidecar,
    itemIdBySourceId,
  };
}

/** Rebuild ExistingCatalogItem[] from repo items + a sidecar (CLI/route use). */
export function existingFromItemsAndSidecar(
  items: readonly Item[],
  sidecar: CatalogSidecar = {}
): ExistingCatalogItem[] {
  const sourceByItemId = new Map<string, string>();
  for (const [sourceProductId, entry] of Object.entries(sidecar)) {
    sourceByItemId.set(entry.itemId, sourceProductId);
  }
  return items.map((item) => ({
    item,
    sourceProductId: item.sourceProductId ?? sourceByItemId.get(item.id) ?? null,
    imagePath: sidecar[sourceByItemId.get(item.id) ?? ""]?.imagePath ?? null,
  }));
}
