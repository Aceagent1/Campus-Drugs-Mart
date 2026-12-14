/**
 * Website bridge (B3): storefront orders <-> counter stock ledger.
 *
 * Pure mapping/availability logic plus failure-safe async helpers used by:
 *  - `lib/services/orders.ts` placeOrder (reserve on order placed),
 *  - `lib/adapters/mock` transitionOrder (release on cancelled/rejected,
 *    convert on delivered — the single choke point every status change,
 *    including the stale-order cleanup, passes through),
 *  - `lib/adapters/mock` listProducts (public availability),
 *  - `app/api/counter/owner/bridge/route.ts` (owner status/unmatched report).
 *
 * Mapping precedence (per storefront product):
 *  1. sourceProductId — the catalog-sync sidecar (`CatalogSidecar`,
 *     sourceProductId -> itemId) wins, then a counter item carrying
 *     `sourceProductId` (SQL column added by migration 202; the frozen
 *     `Item` type does not carry it yet, see BUILD/mailbox/B1.md).
 *  2. Barcode fallback (application-level): a barcode on the product-like
 *     object matching a counter item barcode. The storefront `Product`
 *     type currently has no barcode field, so this only fires for
 *     product-likes that carry one (tests, future catalogue fields).
 *
 * Prices are NEVER bridged: counter MRP changes must not silently change
 * storefront prices. This file reads no price fields at all.
 *
 * Failure safety: every storefront-facing helper catches its own errors,
 * logs `console.warn` with the order ref ONLY (no customer PII, no error
 * payload), and returns a typed outcome. A bridge error never fails a
 * customer order. When COUNTER_ENABLED is off every helper is a no-op
 * returning "disabled" / the input unchanged.
 */

import { flags, storefrontSafetyBuffer } from "./flags";
import type { InventoryRepository } from "./repository";
import type { StockLevel } from "./types";

/** Ledger actor recorded on every bridge movement. */
export const BRIDGE_ACTOR = "website-bridge";

export type BridgeMatchBy = "source_product_id" | "barcode";

/** Structural subset of the storefront Product used for mapping. */
export interface BridgeProductLike {
  id: string;
  name?: string;
  /** Optional barcode(s); the storefront Product type has none today. */
  barcode?: string | null;
  barcodes?: readonly string[];
}

/** Structural subset of a counter item used for mapping. */
export interface BridgeCounterItemLike {
  id: string;
  name?: string;
  /** False hides the mapped storefront product (existing inactive rule). */
  isActive?: boolean;
  barcodes?: readonly ({ code: string } | string)[];
  /** Present after migration 202 / future repository mapping (B1). */
  sourceProductId?: string | null;
}

/** sourceProductId -> itemId (catalog-sync sidecar shape, or a plain map). */
export type BridgeSidecar = Readonly<Record<string, { itemId: string } | string>>;

export interface ProductMapping {
  /** Storefront product id — the sourceProductId lookup key. */
  sourceProductId: string;
  /** Normalised product barcode (first barcode), or null when none. */
  barcode: string | null;
  itemId: string | null;
  matchedBy: BridgeMatchBy | null;
  counterItemName: string | null;
}

export interface BridgeUnmatched {
  /** Storefront product id. */
  id: string;
  name: string;
  reason: string;
  /** "Created by catalog sync?" style hint for the owner screen. */
  hint: string;
}

export interface BridgeReserveLine {
  itemId: string;
  quantity: number;
  productId: string;
  matchedBy: BridgeMatchBy;
}

export interface BridgeAvailability {
  itemId: string;
  onHand: number;
  reserved: number;
  available: number;
  safetyBuffer: number;
  /** available > safetyBuffer and the counter item is active. */
  visible: boolean;
}

export interface BridgeOrderLike {
  id: string;
  ref?: string;
  items: readonly { productId: string; qty: number; name?: string }[];
}

export type BridgeOutcomeStatus =
  | "disabled"
  | "noop"
  | "reserved"
  | "released"
  | "converted"
  | "no_mapped_items"
  | "no_open_reservation"
  | "failed";

export interface BridgeOutcome {
  status: BridgeOutcomeStatus;
  orderRef: string | null;
  lines: BridgeReserveLine[];
  unmatched: BridgeUnmatched[];
}

export interface BridgeSummary {
  counterEnabled: boolean;
  safetyBuffer: number;
  storefrontCount: number;
  counterItemCount: number;
  mappedCount: number;
  unmatchedCount: number;
  unmatched: BridgeUnmatched[];
}

export interface BridgeServiceOptions {
  /** Explicit repository (tests, owner route). Defaults to the counter services repo. */
  repo?: InventoryRepository;
  /** Product-likes for the barcode fallback / names (order flow passes the priced products). */
  products?: readonly BridgeProductLike[];
  sidecar?: BridgeSidecar;
  /** Override the COUNTER_ENABLED flag (tests). */
  enabled?: boolean;
}

const CATALOG_SYNC_HINT =
  "Created by catalog sync? Run the catalogue sync (scripts/import/catalog/sync-catalog.ts --apply) so this product gets a counter item with source_product_id, or link a barcode to an existing counter item.";

/** Same normalisation as the inventory repositories: alphanumerics, upper-case. */
export function normalizeBridgeBarcode(code: string): string {
  return code.replace(/[^0-9A-Za-z]/g, "").toUpperCase();
}

export function productBarcodes(product: BridgeProductLike): string[] {
  const raw: string[] = [];
  if (product.barcode?.trim()) raw.push(product.barcode);
  for (const code of product.barcodes ?? []) {
    if (code?.trim()) raw.push(code);
  }
  return [...new Set(raw.map(normalizeBridgeBarcode).filter(Boolean))];
}

function itemBarcodes(item: BridgeCounterItemLike): string[] {
  const codes: string[] = [];
  for (const entry of item.barcodes ?? []) {
    const code = typeof entry === "string" ? entry : entry.code;
    if (code?.trim()) codes.push(normalizeBridgeBarcode(code));
  }
  return codes;
}

function sidecarItemId(sidecar: BridgeSidecar | undefined, sourceProductId: string): string | null {
  const entry = sidecar?.[sourceProductId];
  if (!entry) return null;
  return typeof entry === "string" ? entry : entry.itemId;
}

export interface CounterMatch<T extends BridgeCounterItemLike> {
  item: T;
  matchedBy: BridgeMatchBy;
}

/** Find the counter item for a storefront product: sourceProductId first, then barcode. */
export function findCounterItemForProduct<T extends BridgeCounterItemLike>(
  product: BridgeProductLike,
  counterItems: readonly T[],
  sidecar?: BridgeSidecar
): CounterMatch<T> | null {
  const sourceProductId = product.id?.trim() ?? "";
  if (!sourceProductId || counterItems.length === 0) return null;

  const byId = new Map(counterItems.map((item) => [item.id, item]));

  // 1a. Catalog-sync sidecar is authoritative (sourceProductId -> itemId).
  const sidecarId = sidecarItemId(sidecar, sourceProductId);
  if (sidecarId) {
    const linked = byId.get(sidecarId);
    if (linked) return { item: linked, matchedBy: "source_product_id" };
  }

  // 1b. A counter item carrying source_product_id (migration 202).
  const bySource = counterItems.find(
    (item) => item.sourceProductId?.trim() === sourceProductId
  );
  if (bySource) return { item: bySource, matchedBy: "source_product_id" };

  // 2. Barcode fallback (application-level).
  const wanted = new Set(productBarcodes(product));
  if (wanted.size > 0) {
    const byBarcode = counterItems.find((item) =>
      itemBarcodes(item).some((code) => wanted.has(code))
    );
    if (byBarcode) return { item: byBarcode, matchedBy: "barcode" };
  }

  return null;
}

/**
 * Lookup keys for a storefront product, resolved against the counter items:
 * sourceProductId first, then barcode. `itemId`/`matchedBy` are null when
 * neither key maps to a counter item.
 */
export function mapStorefrontProduct<T extends BridgeCounterItemLike>(
  product: BridgeProductLike,
  counterItems: readonly T[] = [],
  sidecar?: BridgeSidecar
): ProductMapping {
  const codes = productBarcodes(product);
  const match = findCounterItemForProduct(product, counterItems, sidecar);
  return {
    sourceProductId: product.id?.trim() ?? "",
    barcode: codes[0] ?? null,
    itemId: match?.item.id ?? null,
    matchedBy: match?.matchedBy ?? null,
    counterItemName: match?.item.name ?? null,
  };
}

function unmatchedReason(product: BridgeProductLike): string {
  if (productBarcodes(product).length > 0) {
    return "No counter item has this source_product_id and no counter item carries its barcode.";
  }
  return "No counter item has this as source_product_id, and the product carries no barcode to fall back on.";
}

function toUnmatched(product: BridgeProductLike): BridgeUnmatched {
  return {
    id: product.id,
    name: product.name?.trim() || product.id,
    reason: unmatchedReason(product),
    hint: CATALOG_SYNC_HINT,
  };
}

/** Storefront products with no counter mapping (name, id, reason). */
export function unmatchedReport<T extends BridgeCounterItemLike>(
  storefrontProducts: readonly BridgeProductLike[],
  counterItems: readonly T[],
  sidecar?: BridgeSidecar
): BridgeUnmatched[] {
  return storefrontProducts
    .filter((product) => !findCounterItemForProduct(product, counterItems, sidecar))
    .map(toUnmatched);
}

/**
 * Availability of one counter item against the safety buffer.
 * `stock` may be a StockLevel, a bare available number, or null (no level
 * recorded yet = 0 available). Visible only when the item is active and
 * available strictly exceeds the buffer.
 */
export function availabilityFor(
  counterItem: BridgeCounterItemLike,
  stock: StockLevel | number | null | undefined,
  safetyBuffer: number = storefrontSafetyBuffer()
): BridgeAvailability {
  const buffer = Number.isInteger(safetyBuffer) && safetyBuffer >= 0 ? safetyBuffer : 0;
  const onHand = typeof stock === "number" ? stock : (stock?.onHand ?? 0);
  const reserved = typeof stock === "number" ? 0 : (stock?.reserved ?? 0);
  const available = typeof stock === "number" ? stock : (stock?.available ?? onHand - reserved);
  return {
    itemId: counterItem.id,
    onHand,
    reserved,
    available,
    safetyBuffer: buffer,
    visible: counterItem.isActive !== false && available > buffer,
  };
}

export interface ReservationPlan {
  lines: BridgeReserveLine[];
  unmatched: BridgeUnmatched[];
}

/**
 * Lines to reserve for a storefront order. Duplicate order lines for one
 * counter item are merged. Unmapped lines are reported, never reserved,
 * never blocking.
 */
export function planReservation<T extends BridgeCounterItemLike>(
  order: BridgeOrderLike,
  counterItems: readonly T[],
  options: { products?: readonly BridgeProductLike[]; sidecar?: BridgeSidecar } = {}
): ReservationPlan {
  const productsById = new Map((options.products ?? []).map((p) => [p.id, p]));
  const merged = new Map<string, BridgeReserveLine>();
  const unmatched: BridgeUnmatched[] = [];

  for (const line of order.items) {
    const product: BridgeProductLike = productsById.get(line.productId) ?? {
      id: line.productId,
      name: line.name,
    };
    if (!Number.isInteger(line.qty) || line.qty <= 0) {
      unmatched.push({
        id: line.productId,
        name: product.name?.trim() || line.name || line.productId,
        reason: `Invalid quantity ${line.qty} on the order line; not reserved.`,
        hint: CATALOG_SYNC_HINT,
      });
      continue;
    }
    const match = findCounterItemForProduct(product, counterItems, options.sidecar);
    if (!match) {
      unmatched.push(toUnmatched(product));
      continue;
    }
    const existing = merged.get(match.item.id);
    if (existing) {
      existing.quantity += line.qty;
    } else {
      merged.set(match.item.id, {
        itemId: match.item.id,
        quantity: line.qty,
        productId: line.productId,
        matchedBy: match.matchedBy,
      });
    }
  }

  return { lines: [...merged.values()], unmatched };
}

/** Counts + unmatched list for the owner screen/API. */
export function summarizeBridge<T extends BridgeCounterItemLike>(
  storefrontProducts: readonly BridgeProductLike[],
  counterItems: readonly T[],
  options: { sidecar?: BridgeSidecar; safetyBuffer?: number } = {}
): BridgeSummary {
  const unmatched = unmatchedReport(storefrontProducts, counterItems, options.sidecar);
  return {
    counterEnabled: flags.counterEnabled,
    safetyBuffer: options.safetyBuffer ?? storefrontSafetyBuffer(),
    storefrontCount: storefrontProducts.length,
    counterItemCount: counterItems.length,
    mappedCount: storefrontProducts.length - unmatched.length,
    unmatchedCount: unmatched.length,
    unmatched,
  };
}

type StockIndex = ReadonlyMap<string, StockLevel | number>;

function stockIndexFrom(
  stock: ReadonlyMap<string, StockLevel | number> | readonly StockLevel[] | undefined
): StockIndex {
  if (!stock) return new Map();
  if (stock instanceof Map) return stock as StockIndex;
  return new Map((stock as readonly StockLevel[]).map((level) => [level.itemId, level]));
}

/**
 * Pure storefront visibility (used by the mock adapter's listProducts):
 * a product mapped to an inactive counter item is hidden (the existing
 * inactive rule); a product mapped to an item at/below the safety buffer
 * is shown out of stock (`inStock: false`). Unmapped products are returned
 * unchanged — the bridge never hides what it does not know about. Prices
 * and quantities are left untouched.
 */
export function applyBridgeVisibility<
  T extends { id: string; inStock: boolean },
  C extends BridgeCounterItemLike,
>(
  products: readonly T[],
  counterItems: readonly C[],
  stock: ReadonlyMap<string, StockLevel | number> | readonly StockLevel[] | undefined,
  options: { sidecar?: BridgeSidecar; safetyBuffer?: number } = {}
): T[] {
  const levels = stockIndexFrom(stock);
  const buffer = options.safetyBuffer ?? storefrontSafetyBuffer();
  const out: T[] = [];
  for (const product of products) {
    const match = findCounterItemForProduct(product, counterItems, options.sidecar);
    if (!match) {
      out.push(product);
      continue;
    }
    if (match.item.isActive === false) continue; // hidden per inactive rule
    const availability = availabilityFor(match.item, levels.get(match.item.id) ?? null, buffer);
    out.push(availability.visible ? product : { ...product, inStock: false });
  }
  return out;
}

/* ------------------------- failure-safe async ops ------------------------- */

async function defaultRepo(): Promise<InventoryRepository> {
  // Dynamic import keeps this pure module free of a static cycle with the
  // services wiring (and lets tests inject a MemoryInventoryRepository).
  const { getCounterServices } = await import("./services");
  return getCounterServices().repo;
}

function isEnabled(options: BridgeServiceOptions): boolean {
  return options.enabled ?? flags.counterEnabled;
}

function errorCode(err: unknown): string {
  if (err instanceof Error) {
    return (err as { code?: unknown }).code?.toString() || err.name || "Error";
  }
  return "Error";
}

/** Order ref only — never customer PII, never the error payload. */
function warnBridge(op: string, orderRef: string | null, err: unknown): void {
  console.warn(
    `[counter-bridge] ${op} failed orderRef=${orderRef ?? "unknown"} code=${errorCode(err)}`
  );
}

function outcome(
  status: BridgeOutcomeStatus,
  orderRef: string | null,
  lines: BridgeReserveLine[] = [],
  unmatched: BridgeUnmatched[] = []
): BridgeOutcome {
  return { status, orderRef, lines, unmatched };
}

function refOf(order: BridgeOrderLike | { id: string; ref?: string }): string {
  return order.ref?.trim() || order.id;
}

/**
 * Reserve counter stock for a newly placed storefront order (mapped lines
 * only; the repository reserve is all-or-nothing). Never throws.
 */
export async function reserveForStorefrontOrder(
  order: BridgeOrderLike,
  options: BridgeServiceOptions = {}
): Promise<BridgeOutcome> {
  const orderRef = refOf(order);
  if (!isEnabled(options)) return outcome("disabled", orderRef);
  try {
    const repo = options.repo ?? (await defaultRepo());
    const counterItems = await repo.listItems();
    const plan = planReservation(order, counterItems, {
      products: options.products,
      sidecar: options.sidecar,
    });
    if (plan.lines.length === 0) {
      return outcome("no_mapped_items", orderRef, [], plan.unmatched);
    }
    await repo.reserve(
      order.id,
      plan.lines.map((line) => ({ itemId: line.itemId, quantity: line.quantity })),
      BRIDGE_ACTOR
    );
    return outcome("reserved", orderRef, plan.lines, plan.unmatched);
  } catch (err) {
    warnBridge("reserve", orderRef, err);
    return outcome("failed", orderRef);
  }
}

/**
 * Release a reservation (order cancelled/rejected). A RESERVATION_CONFLICT
 * means nothing was open (unmapped order, or already released/converted) —
 * an expected no-op, reported without a warning. Never throws.
 */
export async function releaseForStorefrontOrder(
  order: { id: string; ref?: string },
  options: BridgeServiceOptions = {}
): Promise<BridgeOutcome> {
  const orderRef = refOf(order);
  if (!isEnabled(options)) return outcome("disabled", orderRef);
  try {
    const repo = options.repo ?? (await defaultRepo());
    await repo.release(order.id, BRIDGE_ACTOR);
    return outcome("released", orderRef);
  } catch (err) {
    if (errorCode(err) === "RESERVATION_CONFLICT") {
      return outcome("no_open_reservation", orderRef);
    }
    warnBridge("release", orderRef, err);
    return outcome("failed", orderRef);
  }
}

/** Convert a reservation into a sale movement (order delivered). Never throws. */
export async function convertForStorefrontOrder(
  order: { id: string; ref?: string },
  options: BridgeServiceOptions = {}
): Promise<BridgeOutcome> {
  const orderRef = refOf(order);
  if (!isEnabled(options)) return outcome("disabled", orderRef);
  try {
    const repo = options.repo ?? (await defaultRepo());
    await repo.convertReservation(order.id, BRIDGE_ACTOR);
    return outcome("converted", orderRef);
  } catch (err) {
    if (errorCode(err) === "RESERVATION_CONFLICT") {
      return outcome("no_open_reservation", orderRef);
    }
    warnBridge("convert", orderRef, err);
    return outcome("failed", orderRef);
  }
}

/**
 * Status dispatcher wired into the adapter's transitionOrder choke point:
 * delivered -> convert, cancelled/rejected -> release, anything else noop.
 * Never throws; a no-op while the flag is off.
 */
export async function handleOrderTransition(
  order: { id: string; ref?: string },
  toStatus: string,
  options: BridgeServiceOptions = {}
): Promise<BridgeOutcome> {
  if (toStatus === "delivered") return convertForStorefrontOrder(order, options);
  if (toStatus === "cancelled" || toStatus === "rejected") {
    return releaseForStorefrontOrder(order, options);
  }
  return outcome(isEnabled(options) ? "noop" : "disabled", refOf(order));
}

/**
 * Public catalogue availability (mock adapter listProducts). On any bridge
 * error the products are returned exactly as the storefront computed them.
 */
export async function withBridgeAvailability<
  T extends { id: string; inStock: boolean },
>(
  products: readonly T[],
  options: BridgeServiceOptions = {}
): Promise<T[]> {
  if (!isEnabled(options)) return [...products];
  try {
    const repo = options.repo ?? (await defaultRepo());
    const [counterItems, stock] = await Promise.all([repo.listItems(), repo.listStock()]);
    return applyBridgeVisibility(products, counterItems, stock, { sidecar: options.sidecar });
  } catch (err) {
    console.warn(`[counter-bridge] availability failed code=${errorCode(err)}`);
    return [...products];
  }
}
