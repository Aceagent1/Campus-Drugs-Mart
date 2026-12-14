/**
 * Counter / inventory domain contracts.
 *
 * FROZEN after Phase 1A (2026-12-13). Changes must go through the owner (A2)
 * via BUILD/mailbox/A2.md and be recorded in BUILD/STATE.md.
 *
 * Money rule: every amount is an integer number of paise (₹1 = 100 paise).
 * Time rule: all timestamps are ISO-8601 UTC strings; display converts to
 * Asia/Kolkata at the UI edge only.
 */

/** Integer paise. Use `assertPaise` at boundaries. */
export type Paise = number;

export function assertPaise(value: number, label = "amount"): Paise {
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(`${label} must be an integer number of paise, got ${value}`);
  }
  return value;
}

export type IsoDateTime = string;

/* ---------------------------------- Item ---------------------------------- */

export interface Barcode {
  /** Normalised scanner code (digits/letters, no spaces). Unique across items. */
  code: string;
  /** Optional pack-specific label, e.g. "sticker", "box". */
  label?: string;
}

export interface Item {
  id: string;
  name: string;
  categoryId: string | null;
  hsn: string;
  /** GST rate in basis points: 500 = 5%, 1200 = 12%, 1800 = 18%. */
  gstRateBps: number;
  /** Maximum retail price (tax-inclusive), paise. */
  mrpPaise: Paise;
  /** Purchase cost per unit, paise (ex-tax unless supplier bill says otherwise). */
  costPaise: Paise;
  supplierId: string | null;
  /** Reorder when available stock <= this. */
  reorderLevel: number;
  /** Shelf life from receipt, days (null = no expiry tracking). */
  shelfLifeDays: number | null;
  isActive: boolean;
  /** True for Schedule H/H1 items; enforced only when MEDICINE_MODULE is on. */
  isPrescriptionRequired: boolean;
  /**
   * True while GST was never explicitly set for this item (catalogue-synced
   * placeholder GST 0, D-038). Sales are blocked while the owner setting
   * `blockTaxUnverifiedSales` is on (default). Absent = verified (legacy rows).
   */
  taxUnverified?: boolean;
  barcodes: Barcode[];
  /**
   * Storefront Product.id this counter item was created from / links to
   * (counter_items.source_product_id, migration 202; D-039). Null for
   * counter-only items. At most one item per storefront product.
   */
  sourceProductId?: string | null;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
}

export type ItemInput = Omit<Item, "id" | "createdAt" | "updatedAt"> & { id?: string };

/* ------------------------------ Stock ledger ------------------------------ */

/**
 * Append-only movement types. Never delete or edit a row: post a reversing
 * movement (rule 7).
 * - sale / return: counter billing
 * - goods_received: supplier delivery
 * - adjustment / damage / stock_count: manual corrections (reason required)
 * - reserve / release / reserve_convert: online order lifecycle
 */
export type StockMovementType =
  | "sale"
  | "return"
  | "goods_received"
  | "adjustment"
  | "damage"
  | "stock_count"
  | "reserve"
  | "release"
  | "reserve_convert";

export interface StockMovement {
  id: string;
  itemId: string;
  type: StockMovementType;
  /** Signed units: negative reduces physical stock, positive increases. Reserve/release use 0 physical change (see reservedDelta). */
  quantityDelta: number;
  /** Signed change to the reserved pool (reserve +n, release -n, reserve_convert -n). */
  reservedDelta: number;
  /** Source document, e.g. invoice id, PO id, online order id, count id. */
  refType: string | null;
  refId: string | null;
  /** Optional medicine batch (MEDICINE_MODULE). */
  batchId: string | null;
  unitCostPaise: Paise | null;
  reason: string | null;
  actorId: string;
  createdAt: IsoDateTime;
}

export interface StockMovementInput {
  itemId: string;
  type: StockMovementType;
  quantityDelta: number;
  reservedDelta?: number;
  refType?: string | null;
  refId?: string | null;
  batchId?: string | null;
  unitCostPaise?: Paise | null;
  reason?: string | null;
  actorId: string;
}

export interface StockLevel {
  itemId: string;
  /** Sum of quantityDelta (physical on-hand). */
  onHand: number;
  /** Sum of reservedDelta (held for online orders). */
  reserved: number;
  /** onHand - reserved: what the counter/storefront may sell. */
  available: number;
  /**
   * True until a stock-count movement verifies this item's quantity.
   * Catalog-imported items start at 50 units with unverified=true
   * (DECISIONS D-013); a stock count clears it.
   */
  unverified: boolean;
  updatedAt: IsoDateTime;
}

/* --------------------------------- Batches --------------------------------- */

export interface Batch {
  id: string;
  itemId: string;
  batchNo: string;
  expiryDate: string; // YYYY-MM-DD
  receivedQty: number;
  /** Derived remaining qty (received - sold - damaged), maintained by the repository. */
  remainingQty: number;
  receivedAt: IsoDateTime;
  supplierId: string | null;
  costPaise: Paise;
}

/* ------------------------------- Reservations ------------------------------- */

export type ReservationStatus = "reserved" | "released" | "converted";

export interface Reservation {
  id: string;
  /** Online order id (external to the counter). */
  orderId: string;
  itemId: string;
  quantity: number;
  status: ReservationStatus;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
}

/* ---------------------------------- Sales ---------------------------------- */

export type PaymentMode = "cash" | "upi_manual";

export interface SaleLineInput {
  itemId: string;
  quantity: number;
  /** Override unit price in paise (manager permission required if != MRP). */
  unitPricePaise?: Paise;
  /** Line discount in paise (permission-limited). */
  discountPaise?: Paise;
  /** Medicine batch chosen (FEFO when omitted and MEDICINE_MODULE on). */
  batchId?: string | null;
}

export interface SaleInput {
  /** Client-generated UUID; makes offline sync idempotent. */
  clientUuid: string;
  deviceId: string;
  cashierId: string;
  lines: SaleLineInput[];
  /** Bill-level discount in paise (permission-limited). */
  billDiscountPaise?: Paise;
  paymentMode: PaymentMode;
  cashReceivedPaise?: Paise;
  customerName?: string | null;
  customerPhone?: string | null;
  notes?: string | null;
  /** Offline sales carry the time they were made; server keeps it if within allowed skew. */
  occurredAt?: IsoDateTime;
}

export interface SaleLine {
  itemId: string;
  nameSnapshot: string;
  hsnSnapshot: string;
  quantity: number;
  mrpPaise: Paise;
  unitPricePaise: Paise;
  discountPaise: Paise;
  gstRateBps: number;
  /** Taxable value (MRP-inclusive price minus discount, ex-tax), paise. */
  taxablePaise: Paise;
  cgstPaise: Paise;
  sgstPaise: Paise;
  lineTotalPaise: Paise;
  batchId: string | null;
}

export interface Sale {
  id: string;
  clientUuid: string;
  invoiceNumber: string;
  deviceId: string;
  cashierId: string;
  lines: SaleLine[];
  subtotalPaise: Paise;
  lineDiscountPaise: Paise;
  billDiscountPaise: Paise;
  taxablePaise: Paise;
  cgstPaise: Paise;
  sgstPaise: Paise;
  roundOffPaise: Paise;
  totalPaise: Paise;
  paymentMode: PaymentMode;
  cashReceivedPaise: Paise | null;
  changePaise: Paise | null;
  customerName: string | null;
  customerPhone: string | null;
  notes: string | null;
  status: "finalized" | "voided";
  voidedBy: string | null;
  voidReason: string | null;
  createdAt: IsoDateTime;
  /** True when the row came from an offline client and was synced later. */
  syncedFromOffline: boolean;
}

/* ------------------------------ Credit notes ------------------------------ */

export interface CreditNote {
  id: string;
  creditNoteNumber: string;
  saleId: string;
  invoiceNumber: string;
  amountPaise: Paise;
  reason: string;
  lines: Array<{ itemId: string; quantity: number; amountPaise: Paise }>;
  actorId: string;
  createdAt: IsoDateTime;
}

/* -------------------------------- Hold bills -------------------------------- */

export interface HeldBill {
  id: string;
  deviceId: string;
  label: string;
  lines: SaleLineInput[];
  customerName: string | null;
  customerPhone: string | null;
  createdAt: IsoDateTime;
}

/* ------------------------------ Cash sessions ------------------------------ */

export interface CashSession {
  id: string;
  deviceId: string;
  cashierId: string;
  openingCashPaise: Paise;
  status: "open" | "closed";
  openedAt: IsoDateTime;
  closedAt: IsoDateTime | null;
  countedCashPaise: Paise | null;
  /** Cash sales + opening - refunds at close time (computed, stored for audit). */
  expectedCashPaise: Paise | null;
  variancePaise: Paise | null;
  closedBy: string | null;
  notes: string | null;
}

/* -------------------------------- Suppliers -------------------------------- */

export interface Supplier {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  /** Days from order to delivery. */
  leadTimeDays: number;
  isActive: boolean;
}

/* ----------------------------- Purchase orders ----------------------------- */

export type PurchaseOrderStatus = "draft" | "approved" | "sent" | "received" | "cancelled";

export interface PurchaseOrderLine {
  itemId: string;
  nameSnapshot: string;
  quantity: number;
  unitCostPaise: Paise;
}

export interface PurchaseOrder {
  id: string;
  poNumber: string;
  supplierId: string;
  status: PurchaseOrderStatus;
  lines: PurchaseOrderLine[];
  totalCostPaise: Paise;
  createdBy: string;
  approvedBy: string | null;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
  notes: string | null;
}

/* ---------------------------------- Audit ---------------------------------- */

export interface CounterAuditEntry {
  id: string;
  actorId: string;
  actorRole: CounterRole;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  metadata: Record<string, unknown> | null;
  ipAddress: string | null;
  createdAt: IsoDateTime;
}

/* --------------------------------- Roles ---------------------------------- */

export type CounterRole = "owner" | "manager" | "cashier";

export interface CounterDevice {
  id: string;
  name: string;
  /** Invoice number prefix, e.g. "C1". Unique per device. */
  invoicePrefix: string;
  enrolledAt: IsoDateTime;
  isActive: boolean;
}

/* ------------------------------- Invoice blocks ------------------------------- */

export interface InvoiceBlock {
  deviceId: string;
  /** Invoice number prefix, e.g. "C1". */
  prefix: string;
  /** Financial year label, e.g. "2026-27". */
  fyLabel: string;
  startSeq: number;
  endSeq: number;
  nextSeq: number;
}

/* --------------------------------- Errors ---------------------------------- */

export type InventoryErrorCode =
  | "ITEM_NOT_FOUND"
  | "BARCODE_IN_USE"
  | "INSUFFICIENT_STOCK"
  | "INVALID_QUANTITY"
  | "INVALID_PRICE"
  | "DISCOUNT_NOT_ALLOWED"
  | "DUPLICATE_CLIENT_UUID"
  | "SALE_NOT_FOUND"
  | "SALE_ALREADY_FINAL"
  | "CASH_SESSION_REQUIRED"
  | "CASH_SESSION_ALREADY_OPEN"
  | "NO_INVOICE_BLOCK"
  | "RESERVATION_CONFLICT"
  | "PERMISSION_DENIED"
  | "STEP_UP_REQUIRED"
  | "TAX_UNVERIFIED"
  | "VALIDATION_ERROR";

export class InventoryError extends Error {
  public readonly code: InventoryErrorCode;
  public readonly statusCode: number;
  public readonly details?: Record<string, unknown>;

  constructor(
    code: InventoryErrorCode,
    statusCode: number,
    message: string,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.name = "InventoryError";
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}
