/**
 * Postgres InventoryRepository over supabase/migrations/200_counter_inventory.sql
 * (+ 201_counter_fixes.sql). Semantics mirror MemoryInventoryRepository.
 *
 * The repository talks to the database only through a small injected
 * SqlExecutor (`query(text, params)`), so production can wire a pg pool/client
 * and tests can wire an embedded Postgres (see tests/db/harness.ts). The
 * executor MUST provide `transaction(fn)` running on one dedicated
 * connection (see lib/inventory/pg-pool.ts); a bare executor is refused at
 * construction — BEGIN/COMMIT issued per-query on a pool would scatter a
 * transaction across clients (D-033).
 *
 * Money is integer paise throughout; SQL errors raised by the PL/pgSQL
 * functions (INSUFFICIENT_STOCK, RESERVATION_CONFLICT, ...) are mapped to the
 * same InventoryError codes the memory repository throws.
 */

import crypto from "node:crypto";
import { computeCashSessionTotals, reconcileCash } from "@/lib/billing/cash-session";
import { computeGstBill } from "@/lib/billing/gst";
import { financialYearFor, formatInvoiceNumber } from "@/lib/billing/invoice-number";
import { assertPaise } from "@/lib/billing/money";
import { buildCreditNote } from "@/lib/billing/returns";
import { planFefo } from "./ledger";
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

/* ------------------------------ SQL executor ------------------------------ */

export interface SqlQueryResult<T> {
  rows: T[];
}

/**
 * Minimal database surface the repository needs.
 * `query` runs one parameterised statement ($1, $2, ... placeholders).
 * `transaction` must run `fn` inside a single transaction on one dedicated
 * connection and roll back on error. It is typed optional only so plain
 * query-only executors remain expressible; PostgresInventoryRepository
 * refuses executors without it (pooled BEGIN/COMMIT is unsafe, D-033).
 * Single-connection test executors (tests/db/harness.ts) implement it with
 * BEGIN/COMMIT on their one client, which is correct there.
 */
export interface SqlExecutor {
  query<T>(text: string, params?: unknown[]): Promise<SqlQueryResult<T>>;
  transaction?<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T>;
}

type Row = Record<string, unknown>;

function normalizeBarcode(code: string): string {
  return code.replace(/[^0-9A-Za-z]/g, "").toUpperCase();
}

/** Storefront link id (D-039): trimmed non-empty string, else null (DB check 1..80). */
function normalizeSourceProductId(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function nowIso(): string {
  return new Date().toISOString();
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

function toNum(value: unknown): number {
  if (typeof value === "number") return value;
  if (typeof value === "bigint") return Number(value);
  if (typeof value === "string" && value.trim() !== "") return Number(value);
  return 0;
}

function toBool(value: unknown): boolean {
  return value === true || value === "true" || value === 1;
}

function toStr(value: unknown): string {
  if (typeof value === "string") return value;
  if (value == null) return "";
  return String(value);
}

function optStr(value: unknown): string | null {
  return value == null ? null : toStr(value);
}

/** timestamptz values arrive as Date (PGlite) or string (pg); normalise to ISO UTC. */
function toIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string") {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? value : parsed.toISOString();
  }
  if (typeof value === "number") return new Date(value).toISOString();
  return nowIso();
}

/**
 * date values arrive as a Date at LOCAL midnight (PGlite) — local getters
 * therefore recover the intended YYYY-MM-DD; string values slice directly.
 */
function toDateStr(value: unknown): string {
  if (value instanceof Date) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, "0");
    const d = String(value.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  if (typeof value === "string") return value.slice(0, 10);
  return toIso(value).slice(0, 10);
}

function parseJsonb<T>(value: unknown, fallback: T): T {
  if (value == null) return fallback;
  if (typeof value === "string") {
    try {
      return JSON.parse(value) as T;
    } catch {
      return fallback;
    }
  }
  return value as T;
}

/* ------------------------------- Error mapping ------------------------------- */

function sqlErrorCode(err: unknown): string {
  if (err && typeof err === "object" && "code" in err) {
    const code = (err as { code?: unknown }).code;
    if (typeof code === "string") return code;
  }
  return "";
}

/**
 * Map PL/pgSQL / Postgres errors onto the memory repository's error surface.
 * InventoryError and RangeError (assert/build helpers) pass through, as do
 * plain ledger Errors ("Insufficient physical stock: ...") whose messages
 * the memory repo surfaces verbatim. Recognisable SQL failures — PL/pgSQL
 * raise tokens (INSUFFICIENT_STOCK, ...) and SQLSTATE codes — map below.
 */
function mapSqlError(err: unknown): unknown {
  if (err instanceof InventoryError || err instanceof RangeError) return err;
  const message = err instanceof Error ? err.message : String(err);
  const code = sqlErrorCode(err);

  if (message.includes("ITEM_NOT_FOUND")) {
    return new InventoryError("ITEM_NOT_FOUND", 404, "Item not found.");
  }
  if (message.includes("INSUFFICIENT_STOCK")) {
    return new InventoryError("INSUFFICIENT_STOCK", 409, "Insufficient stock.");
  }
  if (message.includes("RESERVATION_CONFLICT")) {
    return new InventoryError("RESERVATION_CONFLICT", 409, "Reservation conflict.");
  }
  if (message.includes("INVALID_QUANTITY")) {
    return new InventoryError("INVALID_QUANTITY", 400, "Invalid quantity.");
  }
  if (message.includes("REASON_REQUIRED")) {
    return new InventoryError("VALIDATION_ERROR", 400, "A reason is required for manual stock changes.");
  }
  if (message.includes("INVALID_BLOCK_SIZE")) {
    return new InventoryError("VALIDATION_ERROR", 400, "Block size must be 1..10000.");
  }
  if (code === "23505" || /duplicate key|unique constraint/i.test(message)) {
    if (/barcode/i.test(message)) {
      return new InventoryError("BARCODE_IN_USE", 409, "Barcode already in use.");
    }
    if (/source_product/i.test(message)) {
      return new InventoryError("VALIDATION_ERROR", 409, "Storefront product is already linked to another item.");
    }
    if (/cash_session_open/i.test(message)) {
      return new InventoryError("CASH_SESSION_ALREADY_OPEN", 409, "A cash session is already open on this device.");
    }
    if (/client_uuid/i.test(message)) {
      return new InventoryError("DUPLICATE_CLIENT_UUID", 409, "A sale with this client UUID already exists.");
    }
    return new InventoryError("VALIDATION_ERROR", 409, "Duplicate value violates a unique constraint.");
  }
  if (code === "23503" || /foreign key/i.test(message)) {
    return new InventoryError("VALIDATION_ERROR", 400, "Referenced record does not exist.");
  }
  if (code === "23514" || /check constraint/i.test(message)) {
    if (/barcode/i.test(message)) {
      return new InventoryError("VALIDATION_ERROR", 400, "Barcode must be 4..40 alphanumeric characters.");
    }
    return new InventoryError("VALIDATION_ERROR", 400, "Value violates a database check constraint.");
  }
  if (code === "22P02") {
    return new InventoryError("VALIDATION_ERROR", 400, "Invalid identifier or value format.");
  }
  return err;
}

async function guard<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    throw mapSqlError(err);
  }
}

/* --------------------------------- Row mappers --------------------------------- */

function itemFromRow(row: Row, barcodes: Item["barcodes"]): Item {
  return {
    id: toStr(row.id),
    name: toStr(row.name),
    categoryId: optStr(row.category_id),
    hsn: toStr(row.hsn),
    gstRateBps: toNum(row.gst_rate_bps),
    mrpPaise: toNum(row.mrp_paise),
    costPaise: toNum(row.cost_paise),
    supplierId: optStr(row.supplier_id),
    reorderLevel: toNum(row.reorder_level),
    shelfLifeDays: row.shelf_life_days == null ? null : toNum(row.shelf_life_days),
    isActive: toBool(row.is_active),
    isPrescriptionRequired: toBool(row.is_prescription_required),
    taxUnverified: toBool(row.tax_unverified),
    sourceProductId: optStr(row.source_product_id),
    barcodes,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

function movementFromRow(row: Row): StockMovement {
  return {
    id: toStr(row.id),
    itemId: toStr(row.item_id),
    type: toStr(row.movement_type) as StockMovement["type"],
    quantityDelta: toNum(row.quantity_delta),
    reservedDelta: toNum(row.reserved_delta),
    refType: optStr(row.ref_type),
    refId: optStr(row.ref_id),
    batchId: optStr(row.batch_id),
    unitCostPaise: row.unit_cost_paise == null ? null : toNum(row.unit_cost_paise),
    reason: optStr(row.reason),
    actorId: toStr(row.actor_id),
    createdAt: toIso(row.created_at),
  };
}

function batchFromRow(row: Row): Batch {
  return {
    id: toStr(row.id),
    itemId: toStr(row.item_id),
    batchNo: toStr(row.batch_no),
    expiryDate: toDateStr(row.expiry_date),
    receivedQty: toNum(row.received_qty),
    remainingQty: toNum(row.remaining_qty),
    receivedAt: toIso(row.received_at),
    supplierId: optStr(row.supplier_id),
    costPaise: toNum(row.cost_paise),
  };
}

function saleLineFromRow(row: Row): SaleLine {
  return {
    itemId: toStr(row.item_id),
    nameSnapshot: toStr(row.name_snapshot),
    hsnSnapshot: toStr(row.hsn_snapshot),
    quantity: toNum(row.quantity),
    mrpPaise: toNum(row.mrp_paise),
    unitPricePaise: toNum(row.unit_price_paise),
    discountPaise: toNum(row.discount_paise),
    gstRateBps: toNum(row.gst_rate_bps),
    taxablePaise: toNum(row.taxable_paise),
    cgstPaise: toNum(row.cgst_paise),
    sgstPaise: toNum(row.sgst_paise),
    lineTotalPaise: toNum(row.line_total_paise),
    batchId: optStr(row.batch_id),
  };
}

function saleFromRow(row: Row, lines: SaleLine[]): Sale {
  return {
    id: toStr(row.id),
    clientUuid: toStr(row.client_uuid),
    invoiceNumber: toStr(row.invoice_number),
    deviceId: toStr(row.device_id),
    cashierId: toStr(row.cashier_id),
    lines,
    subtotalPaise: toNum(row.subtotal_paise),
    lineDiscountPaise: toNum(row.line_discount_paise),
    billDiscountPaise: toNum(row.bill_discount_paise),
    taxablePaise: toNum(row.taxable_paise),
    cgstPaise: toNum(row.cgst_paise),
    sgstPaise: toNum(row.sgst_paise),
    roundOffPaise: toNum(row.round_off_paise),
    totalPaise: toNum(row.total_paise),
    paymentMode: toStr(row.payment_mode) as Sale["paymentMode"],
    cashReceivedPaise: row.cash_received_paise == null ? null : toNum(row.cash_received_paise),
    changePaise: row.change_paise == null ? null : toNum(row.change_paise),
    customerName: optStr(row.customer_name),
    customerPhone: optStr(row.customer_phone),
    notes: optStr(row.notes),
    status: toStr(row.status) as Sale["status"],
    voidedBy: optStr(row.voided_by),
    voidReason: optStr(row.void_reason),
    createdAt: toIso(row.created_at),
    syncedFromOffline: toBool(row.synced_from_offline),
  };
}

function cashSessionFromRow(row: Row): CashSession {
  return {
    id: toStr(row.id),
    deviceId: toStr(row.device_id),
    cashierId: toStr(row.cashier_id),
    openingCashPaise: toNum(row.opening_cash_paise),
    status: toStr(row.status) as CashSession["status"],
    openedAt: toIso(row.opened_at),
    closedAt: row.closed_at == null ? null : toIso(row.closed_at),
    countedCashPaise: row.counted_cash_paise == null ? null : toNum(row.counted_cash_paise),
    expectedCashPaise: row.expected_cash_paise == null ? null : toNum(row.expected_cash_paise),
    variancePaise: row.variance_paise == null ? null : toNum(row.variance_paise),
    closedBy: optStr(row.closed_by),
    notes: optStr(row.notes),
  };
}

function supplierFromRow(row: Row): Supplier {
  return {
    id: toStr(row.id),
    name: toStr(row.name),
    phone: optStr(row.phone),
    email: optStr(row.email),
    address: optStr(row.address),
    leadTimeDays: toNum(row.lead_time_days),
    isActive: toBool(row.is_active),
  };
}

function purchaseOrderFromRow(row: Row): PurchaseOrder {
  return {
    id: toStr(row.id),
    poNumber: toStr(row.po_number),
    supplierId: toStr(row.supplier_id),
    status: toStr(row.status) as PurchaseOrder["status"],
    lines: parseJsonb<PurchaseOrder["lines"]>(row.lines, []),
    totalCostPaise: toNum(row.total_cost_paise),
    createdBy: toStr(row.created_by),
    approvedBy: optStr(row.approved_by),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
    notes: optStr(row.notes),
  };
}

function auditFromRow(row: Row): CounterAuditEntry {
  return {
    id: toStr(row.id),
    actorId: toStr(row.actor_id),
    actorRole: toStr(row.actor_role) as CounterAuditEntry["actorRole"],
    action: toStr(row.action),
    entityType: toStr(row.entity_type),
    entityId: toStr(row.entity_id),
    summary: toStr(row.summary),
    metadata: parseJsonb<Record<string, unknown> | null>(row.metadata, null),
    ipAddress: optStr(row.ip_address),
    createdAt: toIso(row.created_at),
  };
}

function creditNoteFromRow(row: Row): CreditNote {
  const lines = parseJsonb<Array<{ itemId: string; quantity: number; amountPaise: number }>>(row.lines, []);
  return {
    id: toStr(row.id),
    creditNoteNumber: toStr(row.credit_note_number),
    saleId: toStr(row.sale_id),
    invoiceNumber: toStr(row.invoice_number),
    amountPaise: toNum(row.amount_paise),
    reason: toStr(row.reason),
    lines: lines.map((l) => ({
      itemId: toStr(l.itemId),
      quantity: toNum(l.quantity),
      amountPaise: toNum(l.amountPaise),
    })),
    actorId: toStr(row.actor_id),
    createdAt: toIso(row.created_at),
  };
}

function heldBillFromRow(row: Row): HeldBill {
  return {
    id: toStr(row.id),
    deviceId: toStr(row.device_id),
    label: toStr(row.label),
    lines: parseJsonb<HeldBill["lines"]>(row.lines, []),
    customerName: optStr(row.customer_name),
    customerPhone: optStr(row.customer_phone),
    createdAt: toIso(row.created_at),
  };
}

/* ------------------------------ Repository ------------------------------ */

export class PostgresInventoryRepository implements InventoryRepository {
  constructor(private readonly executor: SqlExecutor) {
    if (typeof executor.transaction !== "function") {
      throw new Error(
        "PostgresInventoryRepository requires a transactional executor; pooled BEGIN/COMMIT is unsafe. " +
          "Wire lib/inventory/pg-pool.ts createPgSqlExecutor() in production (one dedicated client per transaction), " +
          "or a single-connection transaction-capable executor in tests."
      );
    }
  }

  /** Run fn in one transaction on the executor's dedicated connection. */
  private tx<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T> {
    // Constructor guarantees transaction exists.
    return this.executor.transaction!(fn);
  }

  /* ------------------------------ fetch helpers ------------------------------ */

  private async barcodesFor(tx: SqlExecutor, itemId: string): Promise<Item["barcodes"]> {
    const { rows } = await tx.query<Row>(
      "select code, label from counter_item_barcodes where item_id = $1 order by code",
      [itemId]
    );
    return rows.map((r) => ({ code: toStr(r.code), label: optStr(r.label) ?? undefined }));
  }

  private async itemByIdTx(tx: SqlExecutor, id: string): Promise<Item | null> {
    if (!isUuid(id)) return null;
    const { rows } = await tx.query<Row>("select * from counter_items where id = $1", [id]);
    if (rows.length === 0) return null;
    return itemFromRow(rows[0]!, await this.barcodesFor(tx, id));
  }

  private async stockTx(tx: SqlExecutor, itemId: string): Promise<StockLevel> {
    if (isUuid(itemId)) {
      const { rows } = await tx.query<Row>(
        `select s.item_id, s.on_hand, s.reserved, s.available,
                exists (select 1 from counter_stock_movements m
                         where m.item_id = s.item_id and m.movement_type = 'stock_count') as verified
           from counter_stock_levels s where s.item_id = $1`,
        [itemId]
      );
      if (rows.length > 0) {
        const r = rows[0]!;
        return {
          itemId,
          onHand: toNum(r.on_hand),
          reserved: toNum(r.reserved),
          available: toNum(r.available),
          unverified: !(r.verified === true || r.verified === "t"),
          updatedAt: nowIso(),
        };
      }
    }
    return { itemId, onHand: 0, reserved: 0, available: 0, unverified: true, updatedAt: nowIso() };
  }

  private async saleByIdTx(tx: SqlExecutor, id: string): Promise<Sale | null> {
    if (!isUuid(id)) return null;
    const { rows } = await tx.query<Row>("select * from counter_sales where id = $1", [id]);
    if (rows.length === 0) return null;
    const { rows: lineRows } = await tx.query<Row>(
      "select * from counter_sale_lines where sale_id = $1 order by item_id, name_snapshot",
      [id]
    );
    return saleFromRow(rows[0]!, lineRows.map(saleLineFromRow));
  }

  private async saleByClientUuidTx(tx: SqlExecutor, clientUuid: string): Promise<Sale | null> {
    const { rows } = await tx.query<Row>("select * from counter_sales where client_uuid = $1", [clientUuid]);
    if (rows.length === 0) return null;
    return this.saleByIdTx(tx, toStr(rows[0]!.id));
  }

  private async auditTx(
    tx: SqlExecutor,
    entry: Omit<CounterAuditEntry, "id" | "createdAt">
  ): Promise<CounterAuditEntry> {
    const { rows } = await tx.query<Row>(
      `insert into counter_audit_logs(actor_id, actor_role, action, entity_type, entity_id, summary, metadata, ip_address)
       values($1,$2,$3,$4,$5,$6,$7::jsonb,$8) returning *`,
      [
        entry.actorId,
        entry.actorRole,
        entry.action,
        entry.entityType,
        entry.entityId,
        entry.summary,
        entry.metadata == null ? null : JSON.stringify(entry.metadata),
        entry.ipAddress,
      ]
    );
    return auditFromRow(rows[0]!);
  }

  /**
   * One ledger movement through apply_stock_movement(). The SQL function has
   * no unit-cost parameter, so a provided unit cost is written onto the new
   * row inside the same transaction before commit.
   */
  private async applyMovementTx(tx: SqlExecutor, input: StockMovementInput): Promise<StockMovement> {
    const params: unknown[] = [
      input.itemId,
      input.type,
      input.quantityDelta,
      input.reservedDelta ?? 0,
      input.refType ?? null,
      input.refId ?? null,
      input.batchId ?? null,
      input.reason ?? null,
      input.actorId,
    ];
    const { rows } = await tx.query<Row>(
      "select apply_stock_movement($1,$2,$3,$4,$5,$6,$7,$8,$9) as id",
      params
    );
    const id = toStr(rows[0]!.id);
    if (input.unitCostPaise != null) {
      await tx.query("update counter_stock_movements set unit_cost_paise = $1 where id = $2", [
        input.unitCostPaise,
        id,
      ]);
    }
    const { rows: fresh } = await tx.query<Row>("select * from counter_stock_movements where id = $1", [id]);
    return movementFromRow(fresh[0]!);
  }

  /* ---------------------------------- Items ---------------------------------- */

  public async listItems(filter: ItemFilter = {}): Promise<Item[]> {
    return guard(async () => {
      const conditions: string[] = [];
      const params: unknown[] = [];
      if (filter.activeOnly) conditions.push("i.is_active = true");
      if (filter.categoryId) {
        params.push(filter.categoryId);
        conditions.push(`i.category_id = $${params.length}::uuid`);
      }
      if (filter.query?.trim()) {
        params.push(`%${filter.query.trim()}%`);
        conditions.push(
          `(i.name ilike $${params.length} or i.id in (select item_id from counter_item_barcodes where code ilike $${params.length}))`
        );
      }
      const where = conditions.length > 0 ? `where ${conditions.join(" and ")}` : "";
      const { rows } = await this.executor.query<Row>(
        `select i.* from counter_items i ${where} order by i.name asc`,
        params
      );
      let items = await Promise.all(
        rows.map(async (r) => itemFromRow(r, await this.barcodesFor(this.executor, toStr(r.id))))
      );
      if (filter.lowStockOnly) {
        const levels = await this.listStock();
        const byId = new Map(levels.map((l) => [l.itemId, l]));
        items = items.filter((i) => (byId.get(i.id)?.available ?? 0) <= i.reorderLevel);
      }
      return items;
    });
  }

  public async getItem(id: string): Promise<Item | null> {
    return guard(() => this.itemByIdTx(this.executor, id));
  }

  public async getItemByBarcode(code: string): Promise<Item | null> {
    return guard(async () => {
      const norm = normalizeBarcode(code);
      if (!norm) return null;
      const { rows } = await this.executor.query<Row>(
        "select item_id from counter_item_barcodes where upper(code) = $1",
        [norm]
      );
      if (rows.length === 0) return null;
      return this.itemByIdTx(this.executor, toStr(rows[0]!.item_id));
    });
  }

  public async saveItem(input: ItemInput): Promise<Item> {
    return guard(async () => {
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

      // Normalise + de-duplicate barcodes (the table PK forbids repeats).
      const seen = new Set<string>();
      const barcodes: Item["barcodes"] = [];
      for (const b of input.barcodes) {
        const code = normalizeBarcode(b.code);
        if (!code || seen.has(code)) continue;
        seen.add(code);
        barcodes.push({ code, label: b.label });
      }

      return this.tx(async (tx) => {
        for (const b of barcodes) {
          const { rows } = await tx.query<Row>(
            `select i.name from counter_item_barcodes bc join counter_items i on i.id = bc.item_id
             where bc.code = $1 and ($2::uuid is null or bc.item_id <> $2)`,
            [b.code, input.id ?? null]
          );
          if (rows.length > 0) {
            throw new InventoryError("BARCODE_IN_USE", 409, `Barcode ${b.code} already belongs to ${toStr(rows[0]!.name)}.`);
          }
        }

        const existing = input.id ? await this.itemByIdTx(tx, input.id) : null;
        const id = existing?.id ?? input.id ?? crypto.randomUUID();
        if (!isUuid(id)) {
          throw new InventoryError("VALIDATION_ERROR", 400, "Item id must be a UUID.");
        }
        // D-038 clearing rule: explicit input wins; on update an omitted flag
        // keeps the stored value; creates default to verified (false).
        const taxUnverified = input.taxUnverified ?? existing?.taxUnverified ?? false;
        // D-039 link: explicit input wins; on update an omitted/null link
        // keeps the stored source_product_id so plain edits never sever it.
        const sourceProductId = normalizeSourceProductId(
          input.sourceProductId ?? existing?.sourceProductId
        );
        const values: unknown[] = [
          id,
          input.name,
          input.categoryId,
          input.hsn,
          input.gstRateBps,
          input.mrpPaise,
          input.costPaise,
          input.supplierId,
          input.reorderLevel,
          input.shelfLifeDays,
          input.isActive,
          input.isPrescriptionRequired,
          taxUnverified,
          sourceProductId,
        ];
        if (existing) {
          await tx.query(
            `update counter_items set name=$2, category_id=$3, hsn=$4, gst_rate_bps=$5, mrp_paise=$6,
               cost_paise=$7, supplier_id=$8, reorder_level=$9, shelf_life_days=$10, is_active=$11,
               is_prescription_required=$12, tax_unverified=$13, source_product_id=$14, updated_at=now() where id=$1`,
            values
          );
        } else {
          await tx.query(
            `insert into counter_items(id,name,category_id,hsn,gst_rate_bps,mrp_paise,cost_paise,supplier_id,
               reorder_level,shelf_life_days,is_active,is_prescription_required,tax_unverified,source_product_id)
             values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
            values
          );
        }
        await tx.query("delete from counter_item_barcodes where item_id = $1", [id]);
        for (const b of barcodes) {
          await tx.query("insert into counter_item_barcodes(code,item_id,label) values($1,$2,$3)", [
            b.code,
            id,
            b.label ?? null,
          ]);
        }
        const saved = await this.itemByIdTx(tx, id);
        if (!saved) throw new InventoryError("ITEM_NOT_FOUND", 404, "Item not found.");
        return saved;
      });
    });
  }

  public async setItemActive(id: string, active: boolean): Promise<Item> {
    return guard(async () =>
      this.tx(async (tx) => {
        if (!isUuid(id)) throw new InventoryError("ITEM_NOT_FOUND", 404, "Item not found.");
        const { rows } = await tx.query<Row>(
          "update counter_items set is_active=$1, updated_at=now() where id=$2 returning *",
          [active, id]
        );
        if (rows.length === 0) throw new InventoryError("ITEM_NOT_FOUND", 404, "Item not found.");
        return itemFromRow(rows[0]!, await this.barcodesFor(tx, id));
      })
    );
  }

  /* ---------------------------------- Ledger ---------------------------------- */

  public async getStock(itemId: string): Promise<StockLevel> {
    return guard(() => this.stockTx(this.executor, itemId));
  }

  public async listStock(): Promise<StockLevel[]> {
    return guard(async () => {
      const { rows } = await this.executor.query<Row>(
        `select s.item_id, s.on_hand, s.reserved, s.available,
                exists (select 1 from counter_stock_movements m
                         where m.item_id = s.item_id and m.movement_type = 'stock_count') as verified
           from counter_stock_levels s join counter_items i on i.id = s.item_id order by i.name asc`
      );
      return rows.map((r) => ({
        itemId: toStr(r.item_id),
        onHand: toNum(r.on_hand),
        reserved: toNum(r.reserved),
        available: toNum(r.available),
        unverified: !(r.verified === true || r.verified === "t"),
        updatedAt: nowIso(),
      }));
    });
  }

  public async applyMovement(input: StockMovementInput): Promise<StockMovement> {
    return guard(async () =>
      this.tx(async (tx) => {
        // Mirror the memory repository's validation order/messages; the SQL
        // function re-checks the same invariants atomically as a backstop.
        const item = isUuid(input.itemId) ? await this.itemByIdTx(tx, input.itemId) : null;
        if (!item) throw new InventoryError("ITEM_NOT_FOUND", 404, "Item not found.");
        if (!Number.isInteger(input.quantityDelta)) {
          throw new InventoryError("INVALID_QUANTITY", 400, "quantityDelta must be an integer.");
        }
        if (input.quantityDelta === 0 && !input.reservedDelta && input.type !== "stock_count") {
          // Zero-delta stock_count = verification marker (see memory repo).
          throw new InventoryError("INVALID_QUANTITY", 400, "Movement must change stock.");
        }
        const stock = await this.stockTx(tx, input.itemId);
        if (stock.onHand + input.quantityDelta < 0) {
          throw new Error(
            `Insufficient physical stock: have ${stock.onHand}, movement ${input.quantityDelta}`
          );
        }
        const reservedDelta = input.reservedDelta ?? 0;
        if (stock.reserved + reservedDelta < 0) {
          throw new InventoryError("RESERVATION_CONFLICT", 409, "Reserved stock cannot go negative.");
        }
        if (reservedDelta > 0 && reservedDelta > stock.onHand - stock.reserved) {
          throw new Error(
            `Insufficient available stock: ${stock.onHand - stock.reserved} available, need ${reservedDelta}`
          );
        }
        if (["adjustment", "damage", "stock_count"].includes(input.type) && !input.reason?.trim()) {
          throw new InventoryError("VALIDATION_ERROR", 400, "A reason is required for manual stock changes.");
        }
        return this.applyMovementTx(tx, input);
      })
    );
  }

  public async listMovements(itemId?: string): Promise<StockMovement[]> {
    return guard(async () => {
      if (itemId !== undefined) {
        const { rows } = await this.executor.query<Row>(
          "select * from counter_stock_movements where item_id = $1 order by created_at asc",
          [itemId]
        );
        return rows.map(movementFromRow);
      }
      const { rows } = await this.executor.query<Row>(
        "select * from counter_stock_movements order by created_at asc"
      );
      return rows.map(movementFromRow);
    });
  }

  /* ---------------------------------- Batches ---------------------------------- */

  public async receiveBatch(input: {
    itemId: string;
    batchNo: string;
    expiryDate: string;
    quantity: number;
    costPaise: number;
    supplierId: string | null;
    actorId: string;
  }): Promise<Batch> {
    return guard(async () =>
      this.tx(async (tx) => {
        const item = isUuid(input.itemId) ? await this.itemByIdTx(tx, input.itemId) : null;
        if (!item) throw new InventoryError("ITEM_NOT_FOUND", 404, "Item not found.");
        if (!/^\d{4}-\d{2}-\d{2}$/.test(input.expiryDate)) {
          throw new InventoryError("VALIDATION_ERROR", 400, "expiryDate must be YYYY-MM-DD.");
        }
        if (!Number.isInteger(input.quantity) || input.quantity <= 0) {
          throw new InventoryError("INVALID_QUANTITY", 400, "Batch quantity must be a positive integer.");
        }
        const id = crypto.randomUUID();
        const { rows } = await tx.query<Row>(
          `insert into counter_batches(id,item_id,batch_no,expiry_date,received_qty,remaining_qty,cost_paise,supplier_id)
           values($1,$2,$3,$4::date,$5,$5,$6,$7) returning *`,
          [id, input.itemId, input.batchNo.trim(), input.expiryDate, input.quantity, input.costPaise, input.supplierId]
        );
        await this.applyMovementTx(tx, {
          itemId: input.itemId,
          type: "goods_received",
          quantityDelta: input.quantity,
          batchId: id,
          unitCostPaise: input.costPaise,
          refType: "batch",
          refId: id,
          actorId: input.actorId,
        });
        return batchFromRow(rows[0]!);
      })
    );
  }

  public async listBatches(itemId?: string): Promise<Batch[]> {
    return guard(async () => {
      if (itemId !== undefined) {
        const { rows } = await this.executor.query<Row>(
          "select * from counter_batches where item_id = $1 order by expiry_date asc, received_at asc",
          [itemId]
        );
        return rows.map(batchFromRow);
      }
      const { rows } = await this.executor.query<Row>(
        "select * from counter_batches order by expiry_date asc, received_at asc"
      );
      return rows.map(batchFromRow);
    });
  }

  /* ------------------------------- Reservations ------------------------------- */

  public async reserve(
    orderId: string,
    lines: Array<{ itemId: string; quantity: number }>,
    actorId: string
  ): Promise<void> {
    return guard(async () =>
      this.tx(async (tx) => {
        const { rows: existing } = await tx.query<Row>(
          `select 1 from counter_stock_movements
           where ref_type='online_order' and ref_id=$1 and reserved_delta > 0 limit 1`,
          [orderId]
        );
        if (existing.length > 0) {
          throw new InventoryError("RESERVATION_CONFLICT", 409, "Order already has reservations.");
        }
        const merged = new Map<string, number>();
        for (const line of lines) {
          if (!Number.isInteger(line.quantity) || line.quantity <= 0) {
            throw new InventoryError("INVALID_QUANTITY", 400, "Reserve quantity must be positive.");
          }
          merged.set(line.itemId, (merged.get(line.itemId) ?? 0) + line.quantity);
        }
        for (const [itemId, qty] of merged) {
          const item = isUuid(itemId) ? await this.itemByIdTx(tx, itemId) : null;
          if (!item) throw new InventoryError("ITEM_NOT_FOUND", 404, `Item ${itemId} not found.`);
          const stock = await this.stockTx(tx, itemId);
          if (qty > stock.onHand - stock.reserved) {
            throw new Error(
              `Insufficient available stock: ${stock.onHand - stock.reserved} available, need ${qty}`
            );
          }
        }
        const payload = JSON.stringify(
          [...merged.entries()].map(([itemId, quantity]) => ({ itemId, quantity }))
        );
        await tx.query("select reserve_stock($1,$2::jsonb,$3)", [orderId, payload, actorId]);
      })
    );
  }

  public async release(orderId: string, actorId: string): Promise<void> {
    return guard(async () =>
      this.tx(async (tx) => {
        await tx.query("select release_stock($1,$2)", [orderId, actorId]);
      })
    );
  }

  public async convertReservation(orderId: string, actorId: string): Promise<void> {
    return guard(async () =>
      this.tx(async (tx) => {
        await tx.query("select complete_reservation($1,$2)", [orderId, actorId]);
      })
    );
  }

  /* ----------------------------------- Sales ----------------------------------- */

  public async completeSale(input: SaleInput, ctx: SaleContext): Promise<Sale> {
    return guard(async () =>
      this.tx(async (tx) => {
        // Idempotent replay (offline sync may legitimately repeat a sale).
        const existing = await this.saleByClientUuidTx(tx, input.clientUuid);
        if (existing) return existing;

        if (input.lines.length === 0) {
          throw new InventoryError("VALIDATION_ERROR", 400, "A sale needs at least one line.");
        }

        const itemsById = new Map<string, Item>();
        for (const line of input.lines) {
          if (!itemsById.has(line.itemId)) {
            const item = await this.itemByIdTx(tx, line.itemId);
            if (item) itemsById.set(line.itemId, item);
          }
        }

        // D-038: block GST-unverified items before any stock movement.
        if (ctx.blockTaxUnverifiedItems) {
          const names: string[] = [];
          for (const line of input.lines) {
            const item = itemsById.get(line.itemId);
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

        if (ctx.actorRole === "cashier") {
          const wantsDiscount =
            (input.billDiscountPaise ?? 0) > 0 ||
            input.lines.some((l) => (l.discountPaise ?? 0) > 0);
          const priceOverride = input.lines.some((l) => {
            const item = itemsById.get(l.itemId);
            return l.unitPricePaise !== undefined && item !== undefined && l.unitPricePaise !== item.mrpPaise;
          });
          if (wantsDiscount || priceOverride) {
            throw new InventoryError("DISCOUNT_NOT_ALLOWED", 403, "Cashier role cannot give discounts or override prices.");
          }
        }

        if (input.paymentMode === "cash") {
          const { rows } = await tx.query<Row>(
            "select id from counter_cash_sessions where device_id=$1 and status='open' limit 1",
            [ctx.deviceId]
          );
          if (rows.length === 0) {
            throw new InventoryError("CASH_SESSION_REQUIRED", 400, "Open a cash drawer session before cash billing.");
          }
        }

        const needed = new Map<string, number>();
        for (const line of input.lines) {
          if (!Number.isInteger(line.quantity) || line.quantity <= 0) {
            throw new InventoryError("INVALID_QUANTITY", 400, "Line quantity must be a positive integer.");
          }
          needed.set(line.itemId, (needed.get(line.itemId) ?? 0) + line.quantity);
        }
        for (const [itemId, qty] of needed) {
          const item = itemsById.get(itemId);
          if (!item || !item.isActive) {
            throw new InventoryError("ITEM_NOT_FOUND", 404, `Item ${itemId} is not available.`);
          }
          const stock = await this.stockTx(tx, itemId);
          if (stock.available < qty) {
            throw new InventoryError("INSUFFICIENT_STOCK", 409, `Insufficient stock for ${item.name}.`);
          }
        }

        const bill = computeGstBill(
          input.lines.map((line) => {
            const item = itemsById.get(line.itemId)!;
            return {
              mrpPaise: line.unitPricePaise ?? item.mrpPaise,
              quantity: line.quantity,
              gstRateBps: item.gstRateBps,
              lineDiscountPaise: line.discountPaise ?? 0,
            };
          }),
          input.billDiscountPaise ?? 0
        );

        const cashReceived =
          input.paymentMode === "cash" ? (input.cashReceivedPaise ?? bill.totals.totalPaise) : null;
        if (cashReceived !== null && cashReceived < bill.totals.totalPaise) {
          throw new InventoryError("VALIDATION_ERROR", 400, "Cash received is less than the bill total.");
        }

        // Medicine module (flag OFF by default): plan FEFO and decrement batch
        // remainders inside this transaction, mirroring the memory repo.
        if (process.env.MEDICINE_MODULE?.trim().toLowerCase() === "true") {
          const { rows: batchRows } = await tx.query<Row>("select * from counter_batches");
          const batches = batchRows.map(batchFromRow);
          for (const [itemId, qty] of needed) {
            const plan = planFefo(batches, itemId, qty);
            for (const part of plan) {
              await tx.query(
                "update counter_batches set remaining_qty = remaining_qty - $1 where id = $2",
                [part.quantity, part.batchId]
              );
            }
          }
        }

        // Claim the next invoice sequence from the earliest block (for this
        // device/FY) that still has numbers, under a row lock.
        const fyLabel = financialYearFor(new Date()).label;
        const { rows: blockRows } = await tx.query<Row>(
          `select * from counter_invoice_blocks
           where device_id=$1 and fy_label=$2 and next_seq <= end_seq
           order by start_seq asc limit 1 for update`,
          [ctx.deviceId, fyLabel]
        );
        if (blockRows.length === 0) {
          throw new InventoryError("NO_INVOICE_BLOCK", 409, "No invoice number block reserved for this device. Reserve one first.");
        }
        const block = blockRows[0]!;
        const seq = toNum(block.next_seq);
        const prefix = toStr(block.prefix);
        await tx.query("update counter_invoice_blocks set next_seq = next_seq + 1 where id = $1", [
          toStr(block.id),
        ]);
        const invoiceNumber = formatInvoiceNumber(prefix, fyLabel, seq);

        const lines: SaleLine[] = input.lines.map((line, index) => {
          const item = itemsById.get(line.itemId)!;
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

        const salePayload = {
          subtotalPaise: bill.totals.subtotalPaise,
          lineDiscountPaise: input.lines.reduce((s, l) => s + (l.discountPaise ?? 0), 0),
          billDiscountPaise: input.billDiscountPaise ?? 0,
          taxablePaise: bill.totals.taxablePaise,
          cgstPaise: bill.totals.cgstPaise,
          sgstPaise: bill.totals.sgstPaise,
          roundOffPaise: bill.totals.roundOffPaise,
          totalPaise: bill.totals.totalPaise,
          changePaise: cashReceived === null ? null : cashReceived - bill.totals.totalPaise,
          syncedFromOffline: Boolean(input.occurredAt),
          occurredAt: input.occurredAt ?? null,
        };

        const { rows: saleRows } = await tx.query<Row>(
          `select complete_sale($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10,$11::jsonb) as id`,
          [
            input.clientUuid,
            invoiceNumber,
            ctx.deviceId,
            ctx.actorId,
            JSON.stringify(lines),
            input.paymentMode,
            cashReceived,
            input.customerName?.trim() || null,
            input.customerPhone?.trim() || null,
            input.notes?.trim() || null,
            JSON.stringify(salePayload),
          ]
        );
        const saleId = toStr(saleRows[0]!.id);

        await this.auditTx(tx, {
          actorId: ctx.actorId,
          actorRole: ctx.actorRole,
          action: "SALE_COMPLETED",
          entityType: "sale",
          entityId: saleId,
          summary: `Sale ${invoiceNumber} for ${bill.totals.totalPaise} paise`,
          metadata: { invoiceNumber, totalPaise: bill.totals.totalPaise },
          ipAddress: ctx.ipAddress ?? null,
        });

        const sale = await this.saleByIdTx(tx, saleId);
        if (!sale) throw new InventoryError("VALIDATION_ERROR", 500, "Sale was not persisted.");
        return sale;
      })
    );
  }

  public async getSale(id: string): Promise<Sale | null> {
    return guard(() => this.saleByIdTx(this.executor, id));
  }

  public async listSales(): Promise<Sale[]> {
    return guard(async () => {
      const { rows } = await this.executor.query<Row>(
        "select * from counter_sales order by created_at asc"
      );
      const sales: Sale[] = [];
      for (const r of rows) {
        const sale = await this.saleByIdTx(this.executor, toStr(r.id));
        if (sale) sales.push(sale);
      }
      return sales;
    });
  }

  public async voidSale(saleId: string, reason: string, ctx: SaleContext): Promise<Sale> {
    return guard(async () =>
      this.tx(async (tx) => {
        if (ctx.actorRole === "cashier") {
          throw new InventoryError("PERMISSION_DENIED", 403, "Only a manager or owner can void a sale.");
        }
        const sale = await this.saleByIdTx(tx, saleId);
        if (!sale) throw new InventoryError("SALE_NOT_FOUND", 404, "Sale not found.");
        if (sale.status === "voided") {
          throw new InventoryError("SALE_ALREADY_FINAL", 409, "Sale is already voided.");
        }
        if (!reason.trim()) throw new InventoryError("VALIDATION_ERROR", 400, "Void reason is required.");

        for (const line of sale.lines) {
          await this.applyMovementTx(tx, {
            itemId: line.itemId,
            type: "adjustment",
            quantityDelta: line.quantity,
            refType: "sale_void",
            refId: sale.id,
            reason: `Void ${sale.invoiceNumber}: ${reason.trim()}`,
            actorId: ctx.actorId,
          });
        }
        await tx.query(
          "update counter_sales set status='voided', voided_by=$1, void_reason=$2 where id=$3",
          [ctx.actorId, reason.trim(), sale.id]
        );
        await this.auditTx(tx, {
          actorId: ctx.actorId,
          actorRole: ctx.actorRole,
          action: "SALE_VOIDED",
          entityType: "sale",
          entityId: sale.id,
          summary: `Voided ${sale.invoiceNumber}: ${reason.trim()}`,
          metadata: null,
          ipAddress: ctx.ipAddress ?? null,
        });
        const updated = await this.saleByIdTx(tx, sale.id);
        if (!updated) throw new InventoryError("SALE_NOT_FOUND", 404, "Sale not found.");
        return updated;
      })
    );
  }

  public async createCreditNote(
    saleId: string,
    returns: Array<{ itemId: string; quantity: number }>,
    reason: string,
    ctx: SaleContext
  ): Promise<CreditNote> {
    return guard(async () =>
      this.tx(async (tx) => {
        const sale = await this.saleByIdTx(tx, saleId);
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
        const { rows: countRows } = await tx.query<Row>(
          "select count(*)::int as n from counter_credit_notes where credit_note_number like $1",
          [`CN/${fy}/%`]
        );
        const creditNoteNumber = `CN/${fy}/${String(toNum(countRows[0]!.n) + 1).padStart(4, "0")}`;
        const noteId = crypto.randomUUID();
        const noteLines = draft.lines.map((l) => ({
          itemId: l.itemId,
          quantity: l.quantity,
          amountPaise: l.amountPaise,
        }));
        const { rows } = await tx.query<Row>(
          `insert into counter_credit_notes(id,credit_note_number,sale_id,invoice_number,amount_paise,reason,actor_id,lines)
           values($1,$2,$3,$4,$5,$6,$7,$8::jsonb) returning *`,
          [noteId, creditNoteNumber, sale.id, sale.invoiceNumber, draft.amountPaise, reason.trim(), ctx.actorId, JSON.stringify(noteLines)]
        );
        for (const line of draft.lines) {
          await this.applyMovementTx(tx, {
            itemId: line.itemId,
            type: "return",
            quantityDelta: line.quantity,
            refType: "credit_note",
            refId: noteId,
            reason: reason.trim(),
            actorId: ctx.actorId,
          });
        }
        await this.auditTx(tx, {
          actorId: ctx.actorId,
          actorRole: ctx.actorRole,
          action: "CREDIT_NOTE_CREATED",
          entityType: "credit_note",
          entityId: noteId,
          summary: `Return ${creditNoteNumber} against ${sale.invoiceNumber}`,
          metadata: { amountPaise: draft.amountPaise },
          ipAddress: ctx.ipAddress ?? null,
        });
        return creditNoteFromRow(rows[0]!);
      })
    );
  }

  public async listCreditNotes(): Promise<CreditNote[]> {
    return guard(async () => {
      const { rows } = await this.executor.query<Row>(
        "select * from counter_credit_notes order by created_at asc"
      );
      return rows.map(creditNoteFromRow);
    });
  }

  /* -------------------------------- Held bills -------------------------------- */

  public async holdBill(input: Omit<HeldBill, "id" | "createdAt">): Promise<HeldBill> {
    return guard(async () => {
      const { rows } = await this.executor.query<Row>(
        `insert into counter_held_bills(device_id,label,lines,customer_name,customer_phone)
         values($1,$2,$3::jsonb,$4,$5) returning *`,
        [input.deviceId, input.label, JSON.stringify(input.lines), input.customerName, input.customerPhone]
      );
      return heldBillFromRow(rows[0]!);
    });
  }

  public async listHeldBills(deviceId: string): Promise<HeldBill[]> {
    return guard(async () => {
      const { rows } = await this.executor.query<Row>(
        "select * from counter_held_bills where device_id=$1 order by created_at asc",
        [deviceId]
      );
      return rows.map(heldBillFromRow);
    });
  }

  public async resumeBill(id: string): Promise<HeldBill | null> {
    return guard(async () =>
      this.tx(async (tx) => {
        if (!isUuid(id)) return null;
        const { rows } = await tx.query<Row>("select * from counter_held_bills where id=$1", [id]);
        if (rows.length === 0) return null;
        await tx.query("delete from counter_held_bills where id=$1", [id]);
        return heldBillFromRow(rows[0]!);
      })
    );
  }

  public async discardHeldBill(id: string): Promise<void> {
    return guard(async () => {
      if (!isUuid(id)) return;
      await this.executor.query("delete from counter_held_bills where id=$1", [id]);
    });
  }

  /* ------------------------------ Cash sessions ------------------------------ */

  public async openCashSession(input: {
    deviceId: string;
    cashierId: string;
    openingCashPaise: number;
  }): Promise<CashSession> {
    return guard(async () =>
      this.tx(async (tx) => {
        assertPaise(input.openingCashPaise);
        if (input.openingCashPaise < 0) {
          throw new InventoryError("VALIDATION_ERROR", 400, "Opening cash cannot be negative.");
        }
        const { rows: open } = await tx.query<Row>(
          "select id from counter_cash_sessions where device_id=$1 and status='open' limit 1",
          [input.deviceId]
        );
        if (open.length > 0) {
          throw new InventoryError("CASH_SESSION_ALREADY_OPEN", 409, "A cash session is already open on this device.");
        }
        const { rows } = await tx.query<Row>(
          "insert into counter_cash_sessions(device_id,cashier_id,opening_cash_paise) values($1,$2,$3) returning *",
          [input.deviceId, input.cashierId, input.openingCashPaise]
        );
        return cashSessionFromRow(rows[0]!);
      })
    );
  }

  public async getOpenCashSession(deviceId: string): Promise<CashSession | null> {
    return guard(async () => {
      const { rows } = await this.executor.query<Row>(
        "select * from counter_cash_sessions where device_id=$1 and status='open' order by opened_at desc limit 1",
        [deviceId]
      );
      return rows.length === 0 ? null : cashSessionFromRow(rows[0]!);
    });
  }

  public async listClosedCashSessions(deviceId?: string, sinceIso?: string): Promise<CashSession[]> {
    return guard(async () => {
      const clauses = ["status='closed'"];
      const params: string[] = [];
      if (deviceId) {
        params.push(deviceId);
        clauses.push(`device_id=$${params.length}`);
      }
      if (sinceIso) {
        params.push(sinceIso);
        clauses.push(`closed_at >= $${params.length}::timestamptz`);
      }
      const { rows } = await this.executor.query<Row>(
        `select * from counter_cash_sessions where ${clauses.join(" and ")} order by closed_at asc, opened_at asc`,
        params
      );
      return rows.map(cashSessionFromRow);
    });
  }

  public async closeCashSession(input: {
    sessionId: string;
    countedCashPaise: number;
    actorId: string;
    notes?: string | null;
  }): Promise<CashSession> {
    return guard(async () =>
      this.tx(async (tx) => {
        if (!isUuid(input.sessionId)) {
          throw new InventoryError("VALIDATION_ERROR", 404, "Cash session not found.");
        }
        const { rows } = await tx.query<Row>(
          "select * from counter_cash_sessions where id=$1",
          [input.sessionId]
        );
        if (rows.length === 0) {
          throw new InventoryError("VALIDATION_ERROR", 404, "Cash session not found.");
        }
        const session = cashSessionFromRow(rows[0]!);
        if (session.status === "closed") {
          throw new InventoryError("VALIDATION_ERROR", 409, "Cash session already closed.");
        }
        assertPaise(input.countedCashPaise);

        const { rows: saleRows } = await tx.query<Row>(
          `select payment_mode, coalesce(sum(total_paise),0) as total
           from counter_sales
           where device_id=$1 and status='finalized' and created_at >= $2::timestamptz
           group by payment_mode`,
          [session.deviceId, session.openedAt]
        );
        let cashSales = 0;
        let upiSales = 0;
        for (const r of saleRows) {
          if (toStr(r.payment_mode) === "cash") cashSales = toNum(r.total);
          if (toStr(r.payment_mode) === "upi_manual") upiSales = toNum(r.total);
        }
        const { rows: refundRows } = await tx.query<Row>(
          `select coalesce(sum(amount_paise),0) as total from counter_credit_notes
           where created_at >= $1::timestamptz`,
          [session.openedAt]
        );
        const cashRefunds = toNum(refundRows[0]!.total);

        const totals = computeCashSessionTotals({
          openingCashPaise: session.openingCashPaise,
          cashSalesPaise: cashSales,
          cashRefundsPaise: cashRefunds,
          upiSalesPaise: upiSales,
        });
        const recon = reconcileCash(input.countedCashPaise, totals.expectedCashPaise);

        const { rows: updated } = await tx.query<Row>(
          `update counter_cash_sessions
           set status='closed', closed_at=now(), counted_cash_paise=$1, expected_cash_paise=$2,
               variance_paise=$3, closed_by=$4, notes=$5
           where id=$6 returning *`,
          [
            input.countedCashPaise,
            totals.expectedCashPaise,
            recon.variancePaise,
            input.actorId,
            input.notes ?? null,
            session.id,
          ]
        );
        return cashSessionFromRow(updated[0]!);
      })
    );
  }

  /* ------------------------------ Invoice blocks ------------------------------ */

  public async allocateInvoiceBlock(
    deviceId: string,
    fyLabel: string,
    size: number,
    prefix?: string
  ): Promise<InvoiceBlock> {
    return guard(async () =>
      this.tx(async (tx) => {
        if (!Number.isInteger(size) || size <= 0 || size > 10_000) {
          throw new InventoryError("VALIDATION_ERROR", 400, "Block size must be 1..10000.");
        }
        let resolvedPrefix = prefix;
        if (!resolvedPrefix) {
          const { rows } = await tx.query<Row>(
            `select prefix from counter_invoice_blocks where device_id=$1 and fy_label=$2
             order by start_seq desc limit 1`,
            [deviceId, fyLabel]
          );
          resolvedPrefix = rows.length > 0 ? toStr(rows[0]!.prefix) : deviceId.slice(0, 4).toUpperCase();
        }
        if (!/^[A-Z0-9]{1,8}$/.test(resolvedPrefix)) {
          throw new InventoryError("VALIDATION_ERROR", 400, `Invalid invoice prefix "${resolvedPrefix}".`);
        }
        const { rows } = await tx.query<Row>(
          "select start_seq, end_seq from allocate_invoice_block($1,$2,$3,$4)",
          [deviceId, resolvedPrefix, fyLabel, size]
        );
        return {
          deviceId,
          prefix: resolvedPrefix,
          fyLabel,
          startSeq: toNum(rows[0]!.start_seq),
          endSeq: toNum(rows[0]!.end_seq),
          nextSeq: toNum(rows[0]!.start_seq),
        };
      })
    );
  }

  /* ---------------------------- Suppliers / POs ---------------------------- */

  public async listSuppliers(): Promise<Supplier[]> {
    return guard(async () => {
      const { rows } = await this.executor.query<Row>(
        "select * from counter_suppliers order by name asc"
      );
      return rows.map(supplierFromRow);
    });
  }

  public async saveSupplier(input: Omit<Supplier, "id"> & { id?: string }): Promise<Supplier> {
    return guard(async () => {
      const id = input.id ?? crypto.randomUUID();
      if (!isUuid(id)) {
        throw new InventoryError("VALIDATION_ERROR", 400, "Supplier id must be a UUID.");
      }
      const { rows } = await this.executor.query<Row>(
        `insert into counter_suppliers(id,name,phone,email,address,lead_time_days,is_active)
         values($1,$2,$3,$4,$5,$6,$7)
         on conflict (id) do update set name=excluded.name, phone=excluded.phone, email=excluded.email,
           address=excluded.address, lead_time_days=excluded.lead_time_days, is_active=excluded.is_active
         returning *`,
        [
          id,
          input.name,
          input.phone,
          input.email,
          input.address,
          input.leadTimeDays,
          input.isActive,
        ]
      );
      return supplierFromRow(rows[0]!);
    });
  }

  public async savePurchaseOrder(
    input: Omit<PurchaseOrder, "id" | "poNumber" | "createdAt" | "updatedAt">
  ): Promise<PurchaseOrder> {
    return guard(async () =>
      this.tx(async (tx) => {
        const { rows: countRows } = await tx.query<Row>(
          "select count(*)::int as n from counter_purchase_orders"
        );
        const poNumber = `PO/${financialYearFor(new Date()).label}/${String(toNum(countRows[0]!.n) + 1).padStart(4, "0")}`;
        const { rows } = await tx.query<Row>(
          `insert into counter_purchase_orders(po_number,supplier_id,status,lines,total_cost_paise,created_by,approved_by,notes)
           values($1,$2,$3,$4::jsonb,$5,$6,$7,$8) returning *`,
          [
            poNumber,
            input.supplierId,
            input.status,
            JSON.stringify(input.lines),
            input.totalCostPaise,
            input.createdBy,
            input.approvedBy,
            input.notes,
          ]
        );
        return purchaseOrderFromRow(rows[0]!);
      })
    );
  }

  public async listPurchaseOrders(): Promise<PurchaseOrder[]> {
    return guard(async () => {
      const { rows } = await this.executor.query<Row>(
        "select * from counter_purchase_orders order by created_at asc"
      );
      return rows.map(purchaseOrderFromRow);
    });
  }

  /* ---------------------------------- Audit ---------------------------------- */

  public async appendAudit(
    entry: Omit<CounterAuditEntry, "id" | "createdAt">
  ): Promise<CounterAuditEntry> {
    return guard(() => this.auditTx(this.executor, entry));
  }

  public async listAudit(limit = 100): Promise<CounterAuditEntry[]> {
    return guard(async () => {
      const { rows } = await this.executor.query<Row>(
        "select * from counter_audit_logs order by created_at desc limit $1",
        [limit]
      );
      return rows.map(auditFromRow);
    });
  }
}
