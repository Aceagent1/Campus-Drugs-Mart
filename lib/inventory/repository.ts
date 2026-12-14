/**
 * Inventory repository contract. Both the memory adapter (tests, counter
 * offline cache) and the Postgres adapter (production, SQL functions in
 * supabase/migrations/200_counter_*.sql) implement it.
 *
 * FROZEN after Phase 1A. Change requests: BUILD/mailbox/A2.md.
 */

import type {
  Batch,
  CashSession,
  CounterAuditEntry,
  CreditNote,
  HeldBill,
  InvoiceBlock,
  Item,
  ItemInput,
  PurchaseOrder,
  Sale,
  SaleInput,
  StockLevel,
  StockMovement,
  StockMovementInput,
  Supplier,
} from "./types";

export interface SaleContext {
  actorId: string;
  actorRole: "owner" | "manager" | "cashier";
  deviceId: string;
  ipAddress?: string | null;
  /**
   * D-038: when true, completeSale rejects lines whose item has
   * `taxUnverified` set. Sales/sync routes derive this from the storefront
   * setting; absent/false = do not block.
   */
  blockTaxUnverifiedItems?: boolean;
}

/**
 * Owner setting `blockTaxUnverifiedSales` defaults ON: absent (or settings
 * not yet loaded) means GST-unverified items stay blocked; only an explicit
 * `false` (CA-approved opt-out) allows their sale.
 */
export function shouldBlockTaxUnverifiedItems(
  settings: { blockTaxUnverifiedSales?: boolean } | null | undefined
): boolean {
  return settings?.blockTaxUnverifiedSales !== false;
}

export interface ItemFilter {
  query?: string;
  categoryId?: string;
  activeOnly?: boolean;
  lowStockOnly?: boolean;
}

export interface InventoryRepository {
  /* Items */
  listItems(filter?: ItemFilter): Promise<Item[]>;
  getItem(id: string): Promise<Item | null>;
  getItemByBarcode(code: string): Promise<Item | null>;
  saveItem(input: ItemInput): Promise<Item>;
  setItemActive(id: string, active: boolean): Promise<Item>;

  /* Ledger */
  getStock(itemId: string): Promise<StockLevel>;
  listStock(): Promise<StockLevel[]>;
  applyMovement(input: StockMovementInput): Promise<StockMovement>;
  listMovements(itemId?: string): Promise<StockMovement[]>;

  /* Batches (MEDICINE_MODULE) */
  receiveBatch(input: {
    itemId: string;
    batchNo: string;
    expiryDate: string;
    quantity: number;
    costPaise: number;
    supplierId: string | null;
    actorId: string;
  }): Promise<Batch>;
  listBatches(itemId?: string): Promise<Batch[]>;

  /* Online-order reservations */
  reserve(orderId: string, lines: Array<{ itemId: string; quantity: number }>, actorId: string): Promise<void>;
  release(orderId: string, actorId: string): Promise<void>;
  convertReservation(orderId: string, actorId: string): Promise<void>;

  /* Sales */
  completeSale(input: SaleInput, ctx: SaleContext): Promise<Sale>;
  getSale(id: string): Promise<Sale | null>;
  listSales(): Promise<Sale[]>;
  voidSale(saleId: string, reason: string, ctx: SaleContext): Promise<Sale>;
  createCreditNote(
    saleId: string,
    returns: Array<{ itemId: string; quantity: number }>,
    reason: string,
    ctx: SaleContext
  ): Promise<CreditNote>;
  listCreditNotes(): Promise<CreditNote[]>;

  /* Held bills */
  holdBill(input: Omit<HeldBill, "id" | "createdAt">): Promise<HeldBill>;
  listHeldBills(deviceId: string): Promise<HeldBill[]>;
  resumeBill(id: string): Promise<HeldBill | null>;
  discardHeldBill(id: string): Promise<void>;

  /* Cash sessions */
  openCashSession(input: {
    deviceId: string;
    cashierId: string;
    openingCashPaise: number;
  }): Promise<CashSession>;
  getOpenCashSession(deviceId: string): Promise<CashSession | null>;
  /** Closed sessions (oldest first); optionally one device, closed at/after `sinceIso`. */
  listClosedCashSessions(deviceId?: string, sinceIso?: string): Promise<CashSession[]>;
  closeCashSession(input: {
    sessionId: string;
    countedCashPaise: number;
    actorId: string;
    notes?: string | null;
  }): Promise<CashSession>;

  /* Invoice number blocks */
  allocateInvoiceBlock(deviceId: string, fyLabel: string, size: number, prefix?: string): Promise<InvoiceBlock>;

  /* Suppliers & purchase orders */
  listSuppliers(): Promise<Supplier[]>;
  saveSupplier(input: Omit<Supplier, "id"> & { id?: string }): Promise<Supplier>;
  savePurchaseOrder(input: Omit<PurchaseOrder, "id" | "poNumber" | "createdAt" | "updatedAt">): Promise<PurchaseOrder>;
  listPurchaseOrders(): Promise<PurchaseOrder[]>;

  /* Audit */
  appendAudit(entry: Omit<CounterAuditEntry, "id" | "createdAt">): Promise<CounterAuditEntry>;
  listAudit(limit?: number): Promise<CounterAuditEntry[]>;
}
