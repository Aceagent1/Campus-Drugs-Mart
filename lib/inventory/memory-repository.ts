/**
 * In-memory InventoryRepository. Used by unit tests and as the counter
 * device's offline cache model. All mutations are serialised through a mutex
 * so concurrent sales of the last unit cannot both succeed (the Postgres
 * adapter gets the same guarantee from row locks in complete_sale()).
 *
 * Browser-safe on purpose: ids come from the global Web Crypto API
 * (`randomUUID()`), never `node:crypto`, so the demo bundle can import
 * this module in the browser (B9 fix).
 */

import { randomUUID } from "./uuid";
import { computeGstBill } from "@/lib/billing/gst";
import { financialYearFor, formatInvoiceNumber, takeNextSequence } from "@/lib/billing/invoice-number";
import { buildCreditNote } from "@/lib/billing/returns";
import { computeCashSessionTotals, reconcileCash } from "@/lib/billing/cash-session";
import { assertPaise } from "@/lib/billing/money";
import { assertAvailable, assertPhysicalStock, planFefo, toStockLevel } from "./ledger";
import type { InventoryRepository, ItemFilter, SaleContext } from "./repository";
import {
  InventoryError,
  type Batch,
  type CashSession,
  type CounterAuditEntry,
  type CreditNote,
  type HeldBill,
  type InvoiceBlock,
  type Item,
  type ItemInput,
  type PurchaseOrder,
  type Sale,
  type SaleInput,
  type SaleLine,
  type StockLevel,
  type StockMovement,
  type StockMovementInput,
  type Supplier,
} from "./types";

function normalizeBarcode(code: string): string {
  return code.replace(/[^0-9A-Za-z]/g, "").toUpperCase();
}

/** Storefront link id (D-039): trimmed non-empty string, else null. */
function normalizeSourceProductId(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function nowIso(): string {
  return new Date().toISOString();
}

interface MemoryState {
  items: Map<string, Item>;
  movements: StockMovement[];
  batches: Batch[];
  sales: Sale[];
  creditNotes: CreditNote[];
  heldBills: HeldBill[];
  cashSessions: CashSession[];
  invoiceBlocks: Map<string, InvoiceBlock>;
  audit: CounterAuditEntry[];
  suppliers: Supplier[];
  purchaseOrders: PurchaseOrder[];
}

function emptyState(): MemoryState {
  return {
    items: new Map(),
    movements: [],
    batches: [],
    sales: [],
    creditNotes: [],
    heldBills: [],
    cashSessions: [],
    invoiceBlocks: new Map(),
    audit: [],
    suppliers: [],
    purchaseOrders: [],
  };
}

export class MemoryInventoryRepository implements InventoryRepository {
  private state: MemoryState = emptyState();
  private lock: Promise<unknown> = Promise.resolve();

  /** Test hook: simulate a slow DB so concurrency tests overlap. */
  public delayMs = 0;

  private async withLock<T>(fn: () => Promise<T> | T): Promise<T> {
    const run = this.lock.then(async () => {
      if (this.delayMs > 0) await new Promise((r) => setTimeout(r, this.delayMs));
      return fn();
    });
    this.lock = run.catch(() => undefined);
    return run;
  }

  private stockOf(itemId: string): StockLevel {
    return toStockLevel(itemId, this.state.movements, nowIso());
  }

  private audit(entry: Omit<CounterAuditEntry, "id" | "createdAt">): CounterAuditEntry {
    const record: CounterAuditEntry = {
      id: randomUUID(),
      ...entry,
      createdAt: nowIso(),
    };
    this.state.audit.unshift(record);
    return record;
  }

  /* -------------------------------- Items -------------------------------- */

  public async listItems(filter: ItemFilter = {}): Promise<Item[]> {
    return this.withLock(() => {
      let items = [...this.state.items.values()];
      if (filter.activeOnly) items = items.filter((i) => i.isActive);
      if (filter.categoryId) items = items.filter((i) => i.categoryId === filter.categoryId);
      if (filter.query?.trim()) {
        const q = filter.query.trim().toLowerCase();
        items = items.filter(
          (i) =>
            i.name.toLowerCase().includes(q) ||
            i.barcodes.some((b) => b.code.toLowerCase().includes(q))
        );
      }
      if (filter.lowStockOnly) {
        items = items.filter((i) => {
          const stock = this.stockOf(i.id);
          return stock.available <= i.reorderLevel;
        });
      }
      return items.sort((a, b) => a.name.localeCompare(b.name));
    });
  }

  public async getItem(id: string): Promise<Item | null> {
    return this.withLock(() => this.state.items.get(id) ?? null);
  }

  public async getItemByBarcode(code: string): Promise<Item | null> {
    const norm = normalizeBarcode(code);
    return this.withLock(
      () =>
        [...this.state.items.values()].find((i) =>
          i.barcodes.some((b) => normalizeBarcode(b.code) === norm)
        ) ?? null
    );
  }

  public async saveItem(input: ItemInput): Promise<Item> {
    return this.withLock(() => {
      if (!input.name.trim()) {
        throw new InventoryError("VALIDATION_ERROR", 400, "Item name is required.");
      }
      if (!Number.isInteger(input.gstRateBps) || input.gstRateBps < 0 || input.gstRateBps > 2800) {
        throw new InventoryError("VALIDATION_ERROR", 400, "GST rate must be 0..2800 basis points.");
      }
      assertPaise(input.mrpPaise, "mrpPaise");
      assertPaise(input.costPaise, "costPaise");
      if (input.mrpPaise <= 0) {
        throw new InventoryError("INVALID_PRICE", 400, "MRP must be positive.");
      }
      if (input.reorderLevel < 0 || !Number.isInteger(input.reorderLevel)) {
        throw new InventoryError("VALIDATION_ERROR", 400, "Reorder level must be a non-negative integer.");
      }

      const normalized = input.barcodes.map((b) => normalizeBarcode(b.code)).filter(Boolean);
      for (const code of normalized) {
        const clash = [...this.state.items.values()].find(
          (i) =>
            i.id !== input.id &&
            i.barcodes.some((b) => normalizeBarcode(b.code) === code)
        );
        if (clash) {
          throw new InventoryError("BARCODE_IN_USE", 409, `Barcode ${code} already belongs to ${clash.name}.`);
        }
      }

      const existing = input.id ? this.state.items.get(input.id) : undefined;
      // D-039 link: explicit input wins; on update an omitted/null link
      // keeps the stored one (mirrors Postgres saveItem). The partial
      // unique index in Postgres allows one item per storefront product.
      const sourceProductId = normalizeSourceProductId(
        input.sourceProductId ?? existing?.sourceProductId
      );
      if (sourceProductId) {
        const clash = [...this.state.items.values()].find(
          (i) => i.id !== existing?.id && i.sourceProductId === sourceProductId
        );
        if (clash) {
          throw new InventoryError(
            "VALIDATION_ERROR",
            409,
            "Storefront product is already linked to another item."
          );
        }
      }
      const timestamp = nowIso();
      const item: Item = {
        ...input,
        // D-038 clearing rule: explicit input wins; on update an omitted flag
        // keeps the stored value; creates default to verified (false).
        taxUnverified: input.taxUnverified ?? existing?.taxUnverified ?? false,
        sourceProductId,
        id: existing?.id ?? input.id ?? randomUUID(),
        barcodes: input.barcodes.map((b) => ({
          ...b,
          code: normalizeBarcode(b.code),
        })).filter((b) => b.code),
        createdAt: existing?.createdAt ?? timestamp,
        updatedAt: timestamp,
      };
      this.state.items.set(item.id, item);
      return item;
    });
  }

  public async setItemActive(id: string, active: boolean): Promise<Item> {
    return this.withLock(() => {
      const item = this.state.items.get(id);
      if (!item) throw new InventoryError("ITEM_NOT_FOUND", 404, "Item not found.");
      item.isActive = active;
      item.updatedAt = nowIso();
      return item;
    });
  }

  /* -------------------------------- Ledger -------------------------------- */

  public async getStock(itemId: string): Promise<StockLevel> {
    return this.withLock(() => this.stockOf(itemId));
  }

  public async listStock(): Promise<StockLevel[]> {
    return this.withLock(() =>
      [...this.state.items.keys()].map((id) => this.stockOf(id))
    );
  }

  public async applyMovement(input: StockMovementInput): Promise<StockMovement> {
    return this.withLock(() => this.applyMovementUnlocked(input));
  }

  private applyMovementUnlocked(input: StockMovementInput): StockMovement {
    if (!this.state.items.has(input.itemId)) {
      throw new InventoryError("ITEM_NOT_FOUND", 404, "Item not found.");
    }
    if (!Number.isInteger(input.quantityDelta)) {
      throw new InventoryError("INVALID_QUANTITY", 400, "quantityDelta must be an integer.");
    }
    if (input.quantityDelta === 0 && !input.reservedDelta && input.type !== "stock_count") {
      // A zero-delta stock_count is allowed: it is the verification marker that
      // clears `unverified` when the counted quantity matches the ledger.
      throw new InventoryError("INVALID_QUANTITY", 400, "Movement must change stock.");
    }
    const stock = this.stockOf(input.itemId);
    assertPhysicalStock(stock.onHand, input.quantityDelta);
    const reservedDelta = input.reservedDelta ?? 0;
    if (stock.reserved + reservedDelta < 0) {
      throw new InventoryError("RESERVATION_CONFLICT", 409, "Reserved stock cannot go negative.");
    }
    if (reservedDelta > 0) assertAvailable(stock.onHand, stock.reserved, reservedDelta);

    if (
      ["adjustment", "damage", "stock_count"].includes(input.type) &&
      !input.reason?.trim()
    ) {
      throw new InventoryError("VALIDATION_ERROR", 400, "A reason is required for manual stock changes.");
    }

    const movement: StockMovement = {
      id: randomUUID(),
      itemId: input.itemId,
      type: input.type,
      quantityDelta: input.quantityDelta,
      reservedDelta,
      refType: input.refType ?? null,
      refId: input.refId ?? null,
      batchId: input.batchId ?? null,
      unitCostPaise: input.unitCostPaise ?? null,
      reason: input.reason ?? null,
      actorId: input.actorId,
      createdAt: nowIso(),
    };
    this.state.movements.push(movement);
    return movement;
  }

  public async listMovements(itemId?: string): Promise<StockMovement[]> {
    return this.withLock(() =>
      itemId ? this.state.movements.filter((m) => m.itemId === itemId) : [...this.state.movements]
    );
  }

  /* -------------------------------- Batches -------------------------------- */

  public async receiveBatch(input: {
    itemId: string;
    batchNo: string;
    expiryDate: string;
    quantity: number;
    costPaise: number;
    supplierId: string | null;
    actorId: string;
  }): Promise<Batch> {
    return this.withLock(() => {
      if (!this.state.items.has(input.itemId)) {
        throw new InventoryError("ITEM_NOT_FOUND", 404, "Item not found.");
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(input.expiryDate)) {
        throw new InventoryError("VALIDATION_ERROR", 400, "expiryDate must be YYYY-MM-DD.");
      }
      if (!Number.isInteger(input.quantity) || input.quantity <= 0) {
        throw new InventoryError("INVALID_QUANTITY", 400, "Batch quantity must be a positive integer.");
      }
      const batch: Batch = {
        id: randomUUID(),
        itemId: input.itemId,
        batchNo: input.batchNo.trim(),
        expiryDate: input.expiryDate,
        receivedQty: input.quantity,
        remainingQty: input.quantity,
        receivedAt: nowIso(),
        supplierId: input.supplierId,
        costPaise: input.costPaise,
      };
      this.state.batches.push(batch);
      this.applyMovementUnlocked({
        itemId: input.itemId,
        type: "goods_received",
        quantityDelta: input.quantity,
        batchId: batch.id,
        unitCostPaise: input.costPaise,
        refType: "batch",
        refId: batch.id,
        actorId: input.actorId,
      });
      return batch;
    });
  }

  public async listBatches(itemId?: string): Promise<Batch[]> {
    return this.withLock(() =>
      itemId ? this.state.batches.filter((b) => b.itemId === itemId) : [...this.state.batches]
    );
  }

  /* ----------------------------- Reservations ----------------------------- */

  public async reserve(
    orderId: string,
    lines: Array<{ itemId: string; quantity: number }>,
    actorId: string
  ): Promise<void> {
    return this.withLock(() => {
      if (this.state.movements.some((m) => m.refType === "online_order" && m.refId === orderId && m.reservedDelta > 0)) {
        throw new InventoryError("RESERVATION_CONFLICT", 409, "Order already has reservations.");
      }
      // validate everything first (all-or-nothing)
      const merged = new Map<string, number>();
      for (const line of lines) {
        if (!Number.isInteger(line.quantity) || line.quantity <= 0) {
          throw new InventoryError("INVALID_QUANTITY", 400, "Reserve quantity must be positive.");
        }
        merged.set(line.itemId, (merged.get(line.itemId) ?? 0) + line.quantity);
      }
      for (const [itemId, qty] of merged) {
        if (!this.state.items.has(itemId)) {
          throw new InventoryError("ITEM_NOT_FOUND", 404, `Item ${itemId} not found.`);
        }
        const stock = this.stockOf(itemId);
        assertAvailable(stock.onHand, stock.reserved, qty);
      }
      for (const [itemId, qty] of merged) {
        this.applyMovementUnlocked({
          itemId,
          type: "reserve",
          quantityDelta: 0,
          reservedDelta: qty,
          refType: "online_order",
          refId: orderId,
          actorId,
        });
      }
    });
  }

  public async release(orderId: string, actorId: string): Promise<void> {
    return this.withLock(() => {
      const reserved = new Map<string, number>();
      for (const m of this.state.movements) {
        if (m.refType === "online_order" && m.refId === orderId) {
          reserved.set(m.itemId, (reserved.get(m.itemId) ?? 0) + m.reservedDelta);
        }
      }
      const open = [...reserved.entries()].filter(([, qty]) => qty > 0);
      if (open.length === 0) {
        throw new InventoryError("RESERVATION_CONFLICT", 409, "No open reservation for this order.");
      }
      for (const [itemId, qty] of open) {
        this.applyMovementUnlocked({
          itemId,
          type: "release",
          quantityDelta: 0,
          reservedDelta: -qty,
          refType: "online_order",
          refId: orderId,
          actorId,
        });
      }
    });
  }

  public async convertReservation(orderId: string, actorId: string): Promise<void> {
    return this.withLock(() => {
      const reserved = new Map<string, number>();
      for (const m of this.state.movements) {
        if (m.refType === "online_order" && m.refId === orderId) {
          reserved.set(m.itemId, (reserved.get(m.itemId) ?? 0) + m.reservedDelta);
        }
      }
      const open = [...reserved.entries()].filter(([, qty]) => qty > 0);
      if (open.length === 0) {
        throw new InventoryError("RESERVATION_CONFLICT", 409, "No open reservation for this order.");
      }
      for (const [itemId, qty] of open) {
        this.applyMovementUnlocked({
          itemId,
          type: "reserve_convert",
          quantityDelta: -qty,
          reservedDelta: -qty,
          refType: "online_order",
          refId: orderId,
          actorId,
        });
      }
    });
  }

  /* --------------------------------- Sales --------------------------------- */

  public async completeSale(input: SaleInput, ctx: SaleContext): Promise<Sale> {
    return this.withLock(() => {
      const existing = this.state.sales.find((s) => s.clientUuid === input.clientUuid);
      if (existing) return existing;

      if (input.lines.length === 0) {
        throw new InventoryError("VALIDATION_ERROR", 400, "A sale needs at least one line.");
      }
      if (ctx.actorRole === "cashier") {
        const wantsDiscount =
          (input.billDiscountPaise ?? 0) > 0 ||
          input.lines.some((l) => (l.discountPaise ?? 0) > 0);
        const priceOverride = input.lines.some((l) => {
          const item = this.state.items.get(l.itemId);
          return l.unitPricePaise !== undefined && item && l.unitPricePaise !== item.mrpPaise;
        });
        if (wantsDiscount || priceOverride) {
          throw new InventoryError("DISCOUNT_NOT_ALLOWED", 403, "Cashier role cannot give discounts or override prices.");
        }
      }

      const openSession = this.state.cashSessions.find(
        (s) => s.deviceId === ctx.deviceId && s.status === "open"
      );
      if (input.paymentMode === "cash" && !openSession) {
        throw new InventoryError("CASH_SESSION_REQUIRED", 400, "Open a cash drawer session before cash billing.");
      }

      // D-038: block GST-unverified items before any stock movement.
      if (ctx.blockTaxUnverifiedItems) {
        const names: string[] = [];
        for (const line of input.lines) {
          const item = this.state.items.get(line.itemId);
          if (item?.taxUnverified && !names.includes(item.name)) names.push(item.name);
        }
        if (names.length > 0) {
          throw new InventoryError(
            "TAX_UNVERIFIED",
            422,
            `GST not verified for: ${names.join(", ")}. Set the GST rate in Products before selling.`
          );
        }
      }

      // aggregate required quantity per item for the stock check
      const needed = new Map<string, number>();
      for (const line of input.lines) {
        if (!Number.isInteger(line.quantity) || line.quantity <= 0) {
          throw new InventoryError("INVALID_QUANTITY", 400, "Line quantity must be a positive integer.");
        }
        needed.set(line.itemId, (needed.get(line.itemId) ?? 0) + line.quantity);
      }
      for (const [itemId, qty] of needed) {
        const item = this.state.items.get(itemId);
        if (!item || !item.isActive) {
          throw new InventoryError("ITEM_NOT_FOUND", 404, `Item ${itemId} is not available.`);
        }
        const stock = this.stockOf(itemId);
        if (stock.available < qty) {
          throw new InventoryError("INSUFFICIENT_STOCK", 409, `Insufficient stock for ${item.name}.`);
        }
      }

      const bill = computeGstBill(
        input.lines.map((line) => {
          const item = this.state.items.get(line.itemId)!;
          return {
            mrpPaise: line.unitPricePaise ?? item.mrpPaise,
            quantity: line.quantity,
            gstRateBps: item.gstRateBps,
            lineDiscountPaise: line.discountPaise ?? 0,
          };
        }),
        input.billDiscountPaise ?? 0
      );

      const saleId = randomUUID();
      const fy = financialYearFor(new Date()).label;
      const blockKey = `${ctx.deviceId}:${fy}`;
      const block = this.state.invoiceBlocks.get(blockKey);
      if (!block) {
        throw new InventoryError("NO_INVOICE_BLOCK", 409, "No invoice number block reserved for this device. Reserve one first.");
      }
      const { seq, block: nextBlock } = takeNextSequence({
        prefix: block.prefix,
        fyLabel: block.fyLabel,
        startSeq: block.startSeq,
        endSeq: block.endSeq,
        nextSeq: block.nextSeq,
      });
      this.state.invoiceBlocks.set(blockKey, { ...block, nextSeq: nextBlock.nextSeq });
      const invoiceNumber = formatInvoiceNumber(block.prefix, fy, seq);

      const lines: SaleLine[] = input.lines.map((line, index) => {
        const item = this.state.items.get(line.itemId)!;
        const gst = bill.lines[index]!;
        return {
          itemId: item.id,
          nameSnapshot: item.name,
          hsnSnapshot: item.hsn,
          quantity: line.quantity,
          mrpPaise: item.mrpPaise,
          unitPricePaise: line.unitPricePaise ?? item.mrpPaise,
          discountPaise: (line.discountPaise ?? 0) + (bill.allocatedDiscountPaise[index] ?? 0),
          gstRateBps: item.gstRateBps,
          taxablePaise: gst.taxablePaise,
          cgstPaise: gst.cgstPaise,
          sgstPaise: gst.sgstPaise,
          lineTotalPaise: gst.lineTotalPaise,
          batchId: line.batchId ?? null,
        };
      });

      const cashReceived =
        input.paymentMode === "cash" ? (input.cashReceivedPaise ?? bill.totals.totalPaise) : null;
      if (cashReceived !== null && cashReceived < bill.totals.totalPaise) {
        throw new InventoryError("VALIDATION_ERROR", 400, "Cash received is less than the bill total.");
      }

      // deduct physical stock (one movement per item, batches handled when enabled)
      for (const [itemId, qty] of needed) {
        let batchId: string | null = null;
        if (process.env.MEDICINE_MODULE?.trim().toLowerCase() === "true") {
          const plan = planFefo(this.state.batches, itemId, qty);
          for (const part of plan) {
            const batch = this.state.batches.find((b) => b.id === part.batchId)!;
            batch.remainingQty -= part.quantity;
          }
          batchId = plan[0]?.batchId ?? null;
        }
        this.applyMovementUnlocked({
          itemId,
          type: "sale",
          quantityDelta: -qty,
          refType: "sale",
          refId: saleId,
          batchId,
          actorId: ctx.actorId,
        });
      }

      const sale: Sale = {
        id: saleId,
        clientUuid: input.clientUuid,
        invoiceNumber,
        deviceId: ctx.deviceId,
        cashierId: ctx.actorId,
        lines,
        subtotalPaise: bill.totals.subtotalPaise,
        lineDiscountPaise: input.lines.reduce((s, l) => s + (l.discountPaise ?? 0), 0),
        billDiscountPaise: input.billDiscountPaise ?? 0,
        taxablePaise: bill.totals.taxablePaise,
        cgstPaise: bill.totals.cgstPaise,
        sgstPaise: bill.totals.sgstPaise,
        roundOffPaise: bill.totals.roundOffPaise,
        totalPaise: bill.totals.totalPaise,
        paymentMode: input.paymentMode,
        cashReceivedPaise: cashReceived,
        changePaise: cashReceived === null ? null : cashReceived - bill.totals.totalPaise,
        customerName: input.customerName?.trim() || null,
        customerPhone: input.customerPhone?.trim() || null,
        notes: input.notes?.trim() || null,
        status: "finalized",
        voidedBy: null,
        voidReason: null,
        createdAt: input.occurredAt ?? nowIso(),
        syncedFromOffline: Boolean(input.occurredAt),
      };
      this.state.sales.push(sale);

      this.audit({
        actorId: ctx.actorId,
        actorRole: ctx.actorRole,
        action: "SALE_COMPLETED",
        entityType: "sale",
        entityId: sale.id,
        summary: `Sale ${invoiceNumber} for ${bill.totals.totalPaise} paise`,
        metadata: { invoiceNumber, totalPaise: bill.totals.totalPaise },
        ipAddress: ctx.ipAddress ?? null,
      });

      return sale;
    });
  }

  public async getSale(id: string): Promise<Sale | null> {
    return this.withLock(() => this.state.sales.find((s) => s.id === id) ?? null);
  }

  public async listSales(): Promise<Sale[]> {
    return this.withLock(() => [...this.state.sales]);
  }

  public async voidSale(saleId: string, reason: string, ctx: SaleContext): Promise<Sale> {
    return this.withLock(() => {
      if (ctx.actorRole === "cashier") {
        throw new InventoryError("PERMISSION_DENIED", 403, "Only a manager or owner can void a sale.");
      }
      const sale = this.state.sales.find((s) => s.id === saleId);
      if (!sale) throw new InventoryError("SALE_NOT_FOUND", 404, "Sale not found.");
      if (sale.status === "voided") {
        throw new InventoryError("SALE_ALREADY_FINAL", 409, "Sale is already voided.");
      }
      if (!reason.trim()) throw new InventoryError("VALIDATION_ERROR", 400, "Void reason is required.");

      for (const line of sale.lines) {
        this.applyMovementUnlocked({
          itemId: line.itemId,
          type: "adjustment",
          quantityDelta: line.quantity,
          refType: "sale_void",
          refId: sale.id,
          reason: `Void ${sale.invoiceNumber}: ${reason.trim()}`,
          actorId: ctx.actorId,
        });
      }
      sale.status = "voided";
      sale.voidedBy = ctx.actorId;
      sale.voidReason = reason.trim();
      this.audit({
        actorId: ctx.actorId,
        actorRole: ctx.actorRole,
        action: "SALE_VOIDED",
        entityType: "sale",
        entityId: sale.id,
        summary: `Voided ${sale.invoiceNumber}: ${reason.trim()}`,
        metadata: null,
        ipAddress: ctx.ipAddress ?? null,
      });
      return sale;
    });
  }

  public async createCreditNote(
    saleId: string,
    returns: Array<{ itemId: string; quantity: number }>,
    reason: string,
    ctx: SaleContext
  ): Promise<CreditNote> {
    return this.withLock(() => {
      const sale = this.state.sales.find((s) => s.id === saleId);
      if (!sale) throw new InventoryError("SALE_NOT_FOUND", 404, "Sale not found.");
      if (sale.status !== "finalized") {
        throw new InventoryError("SALE_ALREADY_FINAL", 409, "Cannot return a voided sale.");
      }
      if (!reason.trim()) throw new InventoryError("VALIDATION_ERROR", 400, "Return reason is required.");

      const draft = buildCreditNote(
        sale.lines.map((l) => ({
          itemId: l.itemId,
          quantity: l.quantity,
          unitPricePaise: l.unitPricePaise,
          gstRateBps: l.gstRateBps,
          discountPaise: l.discountPaise,
        })),
        returns
      );

      const fy = financialYearFor(new Date()).label;
      const countThisFy = this.state.creditNotes.filter((c) => c.creditNoteNumber.includes(fy)).length;
      const creditNote: CreditNote = {
        id: randomUUID(),
        creditNoteNumber: `CN/${fy}/${String(countThisFy + 1).padStart(4, "0")}`,
        saleId: sale.id,
        invoiceNumber: sale.invoiceNumber,
        amountPaise: draft.amountPaise,
        reason: reason.trim(),
        lines: draft.lines.map((l) => ({ itemId: l.itemId, quantity: l.quantity, amountPaise: l.amountPaise })),
        actorId: ctx.actorId,
        createdAt: nowIso(),
      };
      for (const line of draft.lines) {
        this.applyMovementUnlocked({
          itemId: line.itemId,
          type: "return",
          quantityDelta: line.quantity,
          refType: "credit_note",
          refId: creditNote.id,
          reason: reason.trim(),
          actorId: ctx.actorId,
        });
      }
      this.state.creditNotes.push(creditNote);
      this.audit({
        actorId: ctx.actorId,
        actorRole: ctx.actorRole,
        action: "CREDIT_NOTE_CREATED",
        entityType: "credit_note",
        entityId: creditNote.id,
        summary: `Return ${creditNote.creditNoteNumber} against ${sale.invoiceNumber}`,
        metadata: { amountPaise: creditNote.amountPaise },
        ipAddress: ctx.ipAddress ?? null,
      });
      return creditNote;
    });
  }

  public async listCreditNotes(): Promise<CreditNote[]> {
    return this.withLock(() => [...this.state.creditNotes]);
  }

  /* ------------------------------- Held bills ------------------------------- */

  public async holdBill(input: Omit<HeldBill, "id" | "createdAt">): Promise<HeldBill> {
    return this.withLock(() => {
      const held: HeldBill = { ...input, id: randomUUID(), createdAt: nowIso() };
      this.state.heldBills.push(held);
      return held;
    });
  }

  public async listHeldBills(deviceId: string): Promise<HeldBill[]> {
    return this.withLock(() => this.state.heldBills.filter((h) => h.deviceId === deviceId));
  }

  public async resumeBill(id: string): Promise<HeldBill | null> {
    return this.withLock(() => {
      const held = this.state.heldBills.find((h) => h.id === id) ?? null;
      if (held) this.state.heldBills = this.state.heldBills.filter((h) => h.id !== id);
      return held;
    });
  }

  public async discardHeldBill(id: string): Promise<void> {
    return this.withLock(() => {
      this.state.heldBills = this.state.heldBills.filter((h) => h.id !== id);
    });
  }

  /* ------------------------------ Cash sessions ------------------------------ */

  public async openCashSession(input: {
    deviceId: string;
    cashierId: string;
    openingCashPaise: number;
  }): Promise<CashSession> {
    return this.withLock(() => {
      assertPaise(input.openingCashPaise);
      if (input.openingCashPaise < 0) {
        throw new InventoryError("VALIDATION_ERROR", 400, "Opening cash cannot be negative.");
      }
      if (this.state.cashSessions.some((s) => s.deviceId === input.deviceId && s.status === "open")) {
        throw new InventoryError("CASH_SESSION_ALREADY_OPEN", 409, "A cash session is already open on this device.");
      }
      const session: CashSession = {
        id: randomUUID(),
        deviceId: input.deviceId,
        cashierId: input.cashierId,
        openingCashPaise: input.openingCashPaise,
        status: "open",
        openedAt: nowIso(),
        closedAt: null,
        countedCashPaise: null,
        expectedCashPaise: null,
        variancePaise: null,
        closedBy: null,
        notes: null,
      };
      this.state.cashSessions.push(session);
      return session;
    });
  }

  public async getOpenCashSession(deviceId: string): Promise<CashSession | null> {
    return this.withLock(
      () => this.state.cashSessions.find((s) => s.deviceId === deviceId && s.status === "open") ?? null
    );
  }

  public async listClosedCashSessions(deviceId?: string, sinceIso?: string): Promise<CashSession[]> {
    return this.withLock(() => {
      const sinceMs = sinceIso ? Date.parse(sinceIso) : null;
      return this.state.cashSessions.filter((s) => {
        if (s.status !== "closed") return false;
        if (deviceId && s.deviceId !== deviceId) return false;
        if (sinceMs !== null && !Number.isNaN(sinceMs)) {
          const closedMs = Date.parse(s.closedAt ?? s.openedAt);
          if (Number.isNaN(closedMs) || closedMs < sinceMs) return false;
        }
        return true;
      });
    });
  }

  public async closeCashSession(input: {
    sessionId: string;
    countedCashPaise: number;
    actorId: string;
    notes?: string | null;
  }): Promise<CashSession> {
    return this.withLock(() => {
      const session = this.state.cashSessions.find((s) => s.id === input.sessionId);
      if (!session) throw new InventoryError("VALIDATION_ERROR", 404, "Cash session not found.");
      if (session.status === "closed") {
        throw new InventoryError("VALIDATION_ERROR", 409, "Cash session already closed.");
      }
      assertPaise(input.countedCashPaise);
      const salesInSession = this.state.sales.filter(
        (s) =>
          s.deviceId === session.deviceId &&
          s.status === "finalized" &&
          Date.parse(s.createdAt) >= Date.parse(session.openedAt)
      );
      const cashSales = salesInSession
        .filter((s) => s.paymentMode === "cash")
        .reduce((sum, s) => sum + s.totalPaise, 0);
      const upiSales = salesInSession
        .filter((s) => s.paymentMode === "upi_manual")
        .reduce((sum, s) => sum + s.totalPaise, 0);
      const cashRefunds = this.state.creditNotes
        .filter((c) => Date.parse(c.createdAt) >= Date.parse(session.openedAt))
        .reduce((sum, c) => sum + c.amountPaise, 0);

      const totals = computeCashSessionTotals({
        openingCashPaise: session.openingCashPaise,
        cashSalesPaise: cashSales,
        cashRefundsPaise: cashRefunds,
        upiSalesPaise: upiSales,
      });
      const recon = reconcileCash(input.countedCashPaise, totals.expectedCashPaise);

      session.status = "closed";
      session.closedAt = nowIso();
      session.countedCashPaise = input.countedCashPaise;
      session.expectedCashPaise = totals.expectedCashPaise;
      session.variancePaise = recon.variancePaise;
      session.closedBy = input.actorId;
      session.notes = input.notes ?? null;
      return session;
    });
  }

  /* ------------------------------ Invoice blocks ------------------------------ */

  public async allocateInvoiceBlock(deviceId: string, fyLabel: string, size: number, prefix?: string): Promise<InvoiceBlock> {
    return this.withLock(() => {
      if (!Number.isInteger(size) || size <= 0 || size > 10_000) {
        throw new InventoryError("VALIDATION_ERROR", 400, "Block size must be 1..10000.");
      }
      const key = `${deviceId}:${fyLabel}`;
      const existing = this.state.invoiceBlocks.get(key);
      const startSeq = existing ? existing.endSeq + 1 : 1;
      const block: InvoiceBlock = {
        deviceId,
        prefix: prefix ?? existing?.prefix ?? deviceId.slice(0, 4).toUpperCase(),
        fyLabel,
        startSeq,
        endSeq: startSeq + size - 1,
        nextSeq: startSeq,
      };
      this.state.invoiceBlocks.set(key, block);
      return block;
    });
  }

  /* ---------------------------- Suppliers / POs ---------------------------- */

  public async listSuppliers(): Promise<Supplier[]> {
    return this.withLock(() => [...this.state.suppliers]);
  }

  public async saveSupplier(input: Omit<Supplier, "id"> & { id?: string }): Promise<Supplier> {
    return this.withLock(() => {
      const existing = input.id ? this.state.suppliers.find((s) => s.id === input.id) : undefined;
      const supplier: Supplier = { ...input, id: existing?.id ?? input.id ?? randomUUID() };
      this.state.suppliers = [
        ...this.state.suppliers.filter((s) => s.id !== supplier.id),
        supplier,
      ];
      return supplier;
    });
  }

  public async savePurchaseOrder(
    input: Omit<PurchaseOrder, "id" | "poNumber" | "createdAt" | "updatedAt">
  ): Promise<PurchaseOrder> {
    return this.withLock(() => {
      const count = this.state.purchaseOrders.length + 1;
      const po: PurchaseOrder = {
        ...input,
        id: randomUUID(),
        poNumber: `PO/${financialYearFor(new Date()).label}/${String(count).padStart(4, "0")}`,
        createdAt: nowIso(),
        updatedAt: nowIso(),
      };
      this.state.purchaseOrders.push(po);
      return po;
    });
  }

  public async listPurchaseOrders(): Promise<PurchaseOrder[]> {
    return this.withLock(() => [...this.state.purchaseOrders]);
  }

  /* --------------------------------- Audit --------------------------------- */

  public async appendAudit(entry: Omit<CounterAuditEntry, "id" | "createdAt">): Promise<CounterAuditEntry> {
    return this.withLock(() => this.audit(entry));
  }

  public async listAudit(limit = 100): Promise<CounterAuditEntry[]> {
    return this.withLock(() => this.state.audit.slice(0, limit));
  }
}
