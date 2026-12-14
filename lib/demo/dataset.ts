/**
 * Synthetic demo dataset (owner: B9 DEMO).
 *
 * Pure and deterministic: `buildDemoDataset(nowIso, catalogue?, seed?)` uses
 * a seeded PRNG (mulberry32) and no `Date.now()` / `Math.random()`, so the
 * same inputs always produce the identical dataset. It contains no real
 * customer data (names/phones are always null) and no real sales — item
 * names/prices optionally come from the storefront catalogue (read-only,
 * via the caller), otherwise from a small built-in fictional list.
 *
 * Sales are expressed as `SaleInput[]` (not finished `Sale[]`) on purpose:
 * seeding replays them through the repository's `completeSale`, so GST,
 * invoice numbering, cash-session rules and stock checks behave exactly as
 * on the real counter, and the seeded sales are real ledger sales in the
 * demo repository instead of hand-rolled rows that could drift from the
 * billing rules. `occurredAt` carries the synthetic timestamp (the
 * repository treats it as an offline-synced sale time).
 *
 * Money is integer paise throughout. Times are ISO-8601 UTC; rush windows
 * are 08:30–09:59 IST (03:30–04:59 UTC) and 18:30–19:59 IST (13:00–14:59
 * UTC), with fewer sales on Saturday/Sunday.
 */

import { computeGstBill } from "@/lib/billing/gst";
import { financialYearFor } from "@/lib/billing/invoice-number";
import type { InventoryRepository, SaleContext } from "@/lib/inventory/repository";
import type {
  HeldBill,
  ItemInput,
  PurchaseOrder,
  SaleInput,
  Supplier,
} from "@/lib/inventory/types";

export const DEMO_DEVICE_ID = "demo-device-1";
export const DEMO_OWNER_ID = "demo-owner";
export const DEMO_CASHIER_ID = "demo-cashier";
export const DEMO_DEFAULT_SEED = 20261213;
export const DEMO_ITEM_COUNT = 40;
export const DEMO_SALES_DAYS = 14;
/** Opening cash for the seeded demo drawer session, paise (₹1,000). */
export const DEMO_OPENING_CASH_PAISE = 100_000;

/**
 * Minimal catalogue shape the dataset builder needs. The demo page maps
 * storefront `Product` rows (via `listProducts`) onto this; tests pass
 * stubs. `pricePaise`/`mrpPaise` mirror the storefront's paise fields.
 */
export interface DemoCatalogueProduct {
  id: string;
  name: string;
  categoryId?: string | null;
  pricePaise?: number;
  mrpPaise?: number;
  rxRequired?: boolean;
}

/** Map a storefront Product onto the demo catalogue shape. */
export function toDemoCatalogueProduct(product: {
  id: string;
  name: string;
  categoryId: string;
  price: number;
  mrp: number;
  rxRequired?: boolean;
}): DemoCatalogueProduct {
  return {
    id: product.id,
    name: product.name,
    categoryId: product.categoryId,
    pricePaise: product.price,
    mrpPaise: product.mrp,
    rxRequired: Boolean(product.rxRequired),
  };
}

export interface DemoOpeningStockEntry {
  itemId: string;
  /** Total opening quantity (must cover seeded sales + desired ending stock). */
  quantity: number;
  /** Present only for the near-expiry item: this portion arrives as a batch. */
  batch?: { batchNo: string; expiryDate: string; quantity: number };
}

export type DemoPurchaseOrderDraft = Omit<
  PurchaseOrder,
  "id" | "poNumber" | "createdAt" | "updatedAt"
>;

export interface DemoDataset {
  /** The `nowIso` the dataset was built for (normalised ISO string). */
  generatedAt: string;
  seed: number;
  deviceId: string;
  ownerId: string;
  cashierId: string;
  items: ItemInput[];
  suppliers: Supplier[];
  openingStock: DemoOpeningStockEntry[];
  /** 14 calendar days (YYYY-MM-DD, UTC) the synthetic sales span. */
  days: string[];
  sales: SaleInput[];
  /** The one batch near expiry (also referenced from openingStock). */
  nearExpiryBatch: { itemId: string; batchNo: string; expiryDate: string; quantity: number; costPaise: number };
  draftPurchaseOrder: DemoPurchaseOrderDraft;
  heldBill: Omit<HeldBill, "id" | "createdAt">;
  /** Items whose seeded ending stock is at/below reorder level. */
  lowStockItemIds: string[];
  stats: {
    itemCount: number;
    saleCount: number;
    unitsSold: number;
    /** Ending stock per item after the seeded sales. */
    endingStockByItem: Record<string, number>;
  };
}

/* --------------------------------- PRNG --------------------------------- */

function hashSeed(seed: number): number {
  // mulberry32 state must be a non-zero 32-bit int.
  let h = (seed >>> 0) || 1;
  h ^= h << 13;
  h ^= h >> 17;
  h ^= h << 5;
  return h >>> 0 || 1;
}

function mulberry32(seed: number): () => number {
  let a = hashSeed(seed);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ------------------------------ Date helpers ----------------------------- */

function datePartUtc(iso: string): string {
  return iso.slice(0, 10);
}

function addDays(dateStr: string, delta: number): string {
  const date = new Date(`${dateStr}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().slice(0, 10);
}

function weekdayUtc(dateStr: string): number {
  return new Date(`${dateStr}T00:00:00Z`).getUTCDay();
}

function atUtc(dateStr: string, hour: number, minute: number): string {
  const [y = "2026", m = "01", d = "01"] = dateStr.split("-");
  return new Date(
    Date.UTC(Number(y), Number(m) - 1, Number(d), hour, minute, 0)
  ).toISOString();
}

/* --------------------------- Fallback catalogue -------------------------- */

/** Fictional generic items used only when no storefront catalogue is given. */
const FALLBACK_NAMES: readonly string[] = [
  "Demo Paracetamol 500mg", "Demo Ibuprofen 200mg", "Demo Cetirizine 10mg",
  "Demo Vitamin C tablets", "Demo ORS sachets", "Demo Antiseptic liquid 100ml",
  "Demo Bandage roll", "Demo Digital thermometer", "Demo Face wash 100ml",
  "Demo Moisturiser 50ml", "Demo Sunscreen SPF 50", "Demo Hand sanitiser 200ml",
  "Demo Soap bar", "Demo Shampoo 180ml", "Demo Toothpaste 150g",
  "Demo Mouthwash 250ml", "Demo Hair oil 100ml", "Demo Comb",
  "Demo Cotton buds pack", "Demo Energy drink 250ml", "Demo Biscuits pack",
  "Demo Instant noodles pack", "Demo Chocolate bar", "Demo Milk powder 200g",
  "Demo Tea bags pack", "Demo Notebook A5", "Demo Pen pack",
  "Demo Glue stick", "Demo Sticky notes", "Demo Scissors",
  "Demo Detergent 500g", "Demo Dishwash bar", "Demo Floor cleaner 500ml",
  "Demo Tissue box", "Demo Wet wipes pack", "Demo Sanitiser spray",
  "Demo Water bottle 1L", "Demo Umbrella", "Demo Raincoat pack",
  "Demo First-aid strips pack",
];

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function fallbackCatalogue(): DemoCatalogueProduct[] {
  return FALLBACK_NAMES.map((name, index) => ({
    id: `demo-${slugify(name)}`,
    name,
    categoryId: index < 8 ? "demo-medicines" : index < 20 ? "demo-personal-care" : "demo-daily-needs",
    mrpPaise: 5000 + ((index * 137) % 40) * 100,
    rxRequired: false,
  }));
}

/* ------------------------------ Item mapping ----------------------------- */

function gstRateForCategory(categoryId: string | null | undefined): number {
  const cat = (categoryId ?? "").toLowerCase();
  if (cat.includes("medicine")) return 1200;
  if (cat.includes("snack") || cat.includes("food") || cat.includes("drink")) return 500;
  if (cat.includes("skin") || cat.includes("personal")) return 1800;
  return 1200;
}

function hsnForCategory(categoryId: string | null | undefined): string {
  const cat = (categoryId ?? "").toLowerCase();
  if (cat.includes("medicine")) return "3004";
  if (cat.includes("skin") || cat.includes("personal")) return "3304";
  if (cat.includes("snack") || cat.includes("food") || cat.includes("drink")) return "2106";
  return "9999";
}

function pickCatalogue(
  catalogue: readonly DemoCatalogueProduct[] | null | undefined,
  rand: () => number
): DemoCatalogueProduct[] {
  const source = catalogue && catalogue.length > 0 ? [...catalogue] : fallbackCatalogue();
  // Deterministic regardless of input order: sort by id, then seeded shuffle.
  const sorted = source
    .filter((p) => p.id && p.name)
    .sort((a, b) => a.id.localeCompare(b.id));
  for (let i = sorted.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = sorted[i]!;
    sorted[i] = sorted[j]!;
    sorted[j] = tmp;
  }
  return sorted.slice(0, DEMO_ITEM_COUNT);
}

/* ------------------------------- Builder --------------------------------- */

/** Item indexes (after deterministic picking) that end low on stock. */
const LOW_STOCK_INDEXES = [0, 1, 2, 3] as const;
/** Index of the item carrying the near-expiry batch; excluded from seeded sales. */
const NEAR_EXPIRY_INDEX = 5;

export function buildDemoDataset(
  nowIso: string,
  catalogue?: readonly DemoCatalogueProduct[] | null,
  seed: number = DEMO_DEFAULT_SEED
): DemoDataset {
  const parsed = Date.parse(nowIso);
  if (!Number.isFinite(parsed)) {
    throw new RangeError(`buildDemoDataset: invalid nowIso "${nowIso}"`);
  }
  const generatedAt = new Date(parsed).toISOString();
  const today = datePartUtc(generatedAt);
  const rand = mulberry32(seed);

  const picked = pickCatalogue(catalogue, rand);

  const suppliers: Supplier[] = [
    {
      id: "demo-supplier-1",
      name: "Demo Supplier A (fictional)",
      phone: null,
      email: null,
      address: null,
      leadTimeDays: 2,
      isActive: true,
    },
    {
      id: "demo-supplier-2",
      name: "Demo Supplier B (fictional)",
      phone: null,
      email: null,
      address: null,
      leadTimeDays: 4,
      isActive: true,
    },
  ];

  const items: ItemInput[] = picked.map((product, index) => {
    const mrpRaw = product.mrpPaise ?? product.pricePaise ?? 10_000;
    const mrpPaise = Math.max(100, Math.round(mrpRaw));
    return {
      id: product.id,
      name: product.name,
      categoryId: product.categoryId ?? null,
      hsn: hsnForCategory(product.categoryId),
      gstRateBps: gstRateForCategory(product.categoryId),
      mrpPaise,
      costPaise: Math.max(10, Math.round(mrpPaise * 0.65)),
      supplierId: index % 2 === 0 ? "demo-supplier-1" : "demo-supplier-2",
      reorderLevel: 4 + (index % 5),
      shelfLifeDays: index === NEAR_EXPIRY_INDEX ? 60 : null,
      isActive: true,
      isPrescriptionRequired: Boolean(product.rxRequired),
      barcodes: [{ code: `890${String(index + 1).padStart(10, "0")}` }],
    };
  });

  /* Sales: 14 complete days ending yesterday, morning + evening rushes. */
  const days: string[] = [];
  for (let offset = DEMO_SALES_DAYS; offset >= 1; offset--) {
    days.push(addDays(today, -offset));
  }

  const salesPool = items.filter((_, index) => index !== NEAR_EXPIRY_INDEX);
  const sales: SaleInput[] = [];
  const soldByItem = new Map<string, number>();
  let saleCounter = 0;

  const makeSale = (dateStr: string, rush: "morning" | "evening"): void => {
    const lineCount = 1 + Math.floor(rand() * 3); // 1..3 distinct items
    const chosen = new Set<number>();
    while (chosen.size < Math.min(lineCount, salesPool.length)) {
      chosen.add(Math.floor(rand() * salesPool.length));
    }
    const lines = [...chosen].map((poolIndex) => {
      const item = salesPool[poolIndex]!;
      const quantity = 1 + Math.floor(rand() * 3); // 1..3 units
      soldByItem.set(item.id!, (soldByItem.get(item.id!) ?? 0) + quantity);
      return { itemId: item.id!, quantity };
    });

    const bill = computeGstBill(
      lines.map((line) => {
        const item = items.find((i) => i.id === line.itemId)!;
        return { mrpPaise: item.mrpPaise, quantity: line.quantity, gstRateBps: item.gstRateBps };
      }),
      0
    );
    const paymentMode = rand() < 0.75 ? "cash" : "upi_manual";
    const hour = rush === "morning" ? 3 + Math.floor(rand() * 2) : 13 + Math.floor(rand() * 2);
    const minute = Math.floor(rand() * 60);
    saleCounter += 1;
    sales.push({
      clientUuid: `demo-sale-${String(saleCounter).padStart(4, "0")}`,
      deviceId: DEMO_DEVICE_ID,
      cashierId: DEMO_CASHIER_ID,
      lines,
      paymentMode,
      cashReceivedPaise: paymentMode === "cash" ? bill.totals.totalPaise : undefined,
      customerName: null,
      customerPhone: null,
      occurredAt: atUtc(dateStr, hour, minute),
    });
  };

  for (const dateStr of days) {
    const dow = weekdayUtc(dateStr);
    const weekend = dow === 0 || dow === 6;
    const total = weekend ? 3 + Math.floor(rand() * 2) : 7 + Math.floor(rand() * 3);
    const morning = Math.ceil(total / 2);
    for (let i = 0; i < morning; i++) makeSale(dateStr, "morning");
    for (let i = morning; i < total; i++) makeSale(dateStr, "evening");
  }
  sales.sort((a, b) => String(a.occurredAt).localeCompare(String(b.occurredAt)));

  /* Ending stock targets: a few low, the rest healthy. */
  const endingStockByItem: Record<string, number> = {};
  for (const [index, item] of items.entries()) {
    const reorder = item.reorderLevel;
    endingStockByItem[item.id!] = LOW_STOCK_INDEXES.includes(index as (typeof LOW_STOCK_INDEXES)[number])
      ? Math.max(0, reorder - 2)
      : reorder + 6 + Math.floor(rand() * 18);
  }

  const nearExpiryItem = items[NEAR_EXPIRY_INDEX] ?? items[0]!;
  const nearExpiryQty = Math.max(5, endingStockByItem[nearExpiryItem.id!] ?? 10);
  const nearExpiryBatch = {
    itemId: nearExpiryItem.id!,
    batchNo: "DEMO-BATCH-001",
    expiryDate: addDays(today, 21),
    quantity: nearExpiryQty,
    costPaise: nearExpiryItem.costPaise,
  };

  const openingStock: DemoOpeningStockEntry[] = items.map((item) => {
    const sold = soldByItem.get(item.id!) ?? 0;
    const ending = endingStockByItem[item.id!] ?? 0;
    const entry: DemoOpeningStockEntry = { itemId: item.id!, quantity: sold + ending };
    if (item.id === nearExpiryItem.id) {
      entry.batch = {
        batchNo: nearExpiryBatch.batchNo,
        expiryDate: nearExpiryBatch.expiryDate,
        quantity: nearExpiryBatch.quantity,
      };
    }
    return entry;
  });

  const lowStockItemIds = items
    .filter((item) => (endingStockByItem[item.id!] ?? 0) <= item.reorderLevel)
    .map((item) => item.id!);

  const poLines = LOW_STOCK_INDEXES.slice(0, 3)
    .map((index) => items[index]!)
    .filter(Boolean)
    .map((item) => ({
      itemId: item.id!,
      nameSnapshot: item.name,
      quantity: 25,
      unitCostPaise: item.costPaise,
    }));
  const draftPurchaseOrder: DemoPurchaseOrderDraft = {
    supplierId: "demo-supplier-1",
    status: "draft",
    lines: poLines,
    totalCostPaise: poLines.reduce((sum, line) => sum + line.quantity * line.unitCostPaise, 0),
    createdBy: DEMO_OWNER_ID,
    approvedBy: null,
    notes: "Demo draft PO — fictional supplier, do not send.",
  };

  const heldItem = items[6] ?? items[0]!;
  const heldBill: DemoDataset["heldBill"] = {
    deviceId: DEMO_DEVICE_ID,
    label: "Demo held bill",
    lines: [{ itemId: heldItem.id!, quantity: 2 }],
    customerName: null,
    customerPhone: null,
  };

  return {
    generatedAt,
    seed,
    deviceId: DEMO_DEVICE_ID,
    ownerId: DEMO_OWNER_ID,
    cashierId: DEMO_CASHIER_ID,
    items,
    suppliers,
    openingStock,
    days,
    sales,
    nearExpiryBatch,
    draftPurchaseOrder,
    heldBill,
    lowStockItemIds,
    stats: {
      itemCount: items.length,
      saleCount: sales.length,
      unitsSold: [...soldByItem.values()].reduce((sum, q) => sum + q, 0),
      endingStockByItem,
    },
  };
}

/* --------------------------- Repository seeding -------------------------- */

/**
 * Seed a fresh repository (in practice a `MemoryInventoryRepository`) with
 * the demo dataset so counter/reports/reorder flows work on it unchanged.
 *
 * Order matters: suppliers → items → invoice block + open cash session →
 * opening stock (goods-received movements; the near-expiry portion via
 * `receiveBatch`) → seeded sales replayed through `completeSale` with an
 * owner context → draft PO → held bill. Using `completeSale` (rather than
 * raw sale movements) means invoice numbers, GST totals and cash-session
 * rules are exercised exactly as in production. Assumes an empty/compatible
 * repository and `MEDICINE_MODULE` off (the default): with it on, FEFO is
 * only planned for items that have batches, and the near-expiry item is
 * excluded from seeded sales so its batch is never oversold.
 */
export async function makeDemoRepository(
  repo: InventoryRepository,
  dataset: DemoDataset = buildDemoDataset(new Date().toISOString())
): Promise<InventoryRepository> {
  for (const supplier of dataset.suppliers) {
    await repo.saveSupplier(supplier);
  }
  for (const item of dataset.items) {
    await repo.saveItem(item);
  }

  // completeSale() looks up the block for the *current* financial year, so
  // allocate for today and (if different) for the dataset's generated date.
  const currentFy = financialYearFor(new Date()).label;
  await repo.allocateInvoiceBlock(dataset.deviceId, currentFy, 1000, "DEMO");
  const datasetFy = financialYearFor(new Date(dataset.generatedAt)).label;
  if (datasetFy !== currentFy) {
    await repo.allocateInvoiceBlock(dataset.deviceId, datasetFy, 1000, "DEMO");
  }

  await repo.openCashSession({
    deviceId: dataset.deviceId,
    cashierId: dataset.cashierId,
    openingCashPaise: DEMO_OPENING_CASH_PAISE,
  });

  for (const entry of dataset.openingStock) {
    let remaining = entry.quantity;
    if (entry.batch) {
      const item = dataset.items.find((i) => i.id === entry.itemId);
      await repo.receiveBatch({
        itemId: entry.itemId,
        batchNo: entry.batch.batchNo,
        expiryDate: entry.batch.expiryDate,
        quantity: entry.batch.quantity,
        costPaise: item?.costPaise ?? 0,
        supplierId: item?.supplierId ?? null,
        actorId: dataset.ownerId,
      });
      remaining -= entry.batch.quantity;
    }
    if (remaining > 0) {
      await repo.applyMovement({
        itemId: entry.itemId,
        type: "goods_received",
        quantityDelta: remaining,
        refType: "demo_opening",
        refId: null,
        reason: "Demo opening stock",
        actorId: dataset.ownerId,
      });
    }
  }

  const ctx: SaleContext = {
    actorId: dataset.ownerId,
    actorRole: "owner",
    deviceId: dataset.deviceId,
  };
  for (const sale of dataset.sales) {
    await repo.completeSale(sale, ctx);
  }

  await repo.savePurchaseOrder(dataset.draftPurchaseOrder);
  await repo.holdBill(dataset.heldBill);

  return repo;
}
