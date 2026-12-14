/**
 * Purchase register: one row per purchased item line, for accountant review.
 *
 * SOURCES (union, never double-counted):
 * - Purchase order lines (`PurchaseOrder.lines`) for POs whose status is in
 *   `statuses` (default approved/sent/received — drafts and cancelled POs
 *   are not purchases). Amount = quantity × line unit cost snapshot.
 * - `goods_received` stock movements that are NOT linked to any purchase
 *   order present in the input (movement `refId` equal to a PO id or PO
 *   number). Linked movements are already represented by their PO lines, so
 *   they never create a second row. This covers manual receipts posted
 *   through the owner stock screen, which carry no PO.
 *
 * COST HONESTY: a movement row's unit cost is the movement's recorded
 * `unitCostPaise`, falling back to the item-master cost only when it is
 * positive (a 0 in the item master is the catalogue placeholder, not a
 * known cost — see lib/reports/tax-data-quality.ts). When no cost is known
 * the row keeps `unitCostPaise: null`, `costKnown: false`, amount 0, and is
 * counted in `totals.unknownCostRowCount` instead of inventing a value.
 *
 * Dates are IST calendar days derived from the PO/movement `createdAt`
 * (UTC), with the same inclusive range rule as every other report.
 * The register is labelled for accountant review via `title` (the CSV
 * itself follows the header-first convention of `gstSummaryCsv`).
 */

import type {
  Item,
  Paise,
  PurchaseOrder,
  PurchaseOrderStatus,
  StockMovement,
  Supplier,
} from "@/lib/inventory/types";
import { buildCsv, type CsvCell } from "./csv";
import { inIstRange, istDayKey, type IstDateRange } from "./ist";

export type PurchaseRegisterSource = "purchase_order" | "goods_received";

export interface PurchaseRegisterRow {
  /** ISO UTC timestamp the row derives from (PO or movement). */
  createdAt: string;
  /** IST calendar day, YYYY-MM-DD. */
  dateIst: string;
  supplierId: string | null;
  supplierName: string;
  poId: string | null;
  poNumber: string;
  poStatus: PurchaseOrderStatus | null;
  itemId: string;
  itemName: string;
  quantity: number;
  /** Null when no cost is recorded anywhere — never invented. */
  unitCostPaise: Paise | null;
  amountPaise: Paise;
  costKnown: boolean;
  source: PurchaseRegisterSource;
  /** Movement id / PO ref for traceability. */
  refId: string | null;
}

export interface PurchaseRegisterTotals {
  rowCount: number;
  purchaseOrderCount: number;
  totalQuantity: number;
  totalAmountPaise: Paise;
  unknownCostRowCount: number;
}

export interface PurchaseRegisterReport {
  title: string;
  rows: PurchaseRegisterRow[];
  totals: PurchaseRegisterTotals;
}

export interface PurchaseRegisterInput {
  purchaseOrders?: readonly PurchaseOrder[];
  movements?: readonly StockMovement[];
  suppliers?: readonly Supplier[];
  items?: readonly Item[];
  range?: IstDateRange;
  /** PO statuses included. Default: approved, sent, received. */
  statuses?: readonly PurchaseOrderStatus[];
}

export const PURCHASE_REGISTER_TITLE = "Purchase register — for accountant review";

const DEFAULT_STATUSES: readonly PurchaseOrderStatus[] = ["approved", "sent", "received"];

/** Build the purchase register from purchase orders plus unlinked receipts. Pure; never mutates. */
export function buildPurchaseRegister(input: PurchaseRegisterInput = {}): PurchaseRegisterReport {
  const {
    purchaseOrders = [],
    movements = [],
    suppliers = [],
    items = [],
    range = {},
    statuses = DEFAULT_STATUSES,
  } = input;
  const includedStatuses = new Set(statuses);
  const supplierNameById = new Map(suppliers.map((supplier) => [supplier.id, supplier.name] as const));
  const itemById = new Map(items.map((item) => [item.id, item] as const));
  const supplierNameFor = (supplierId: string | null): string =>
    (supplierId ? supplierNameById.get(supplierId) : undefined) ?? supplierId ?? "(unknown supplier)";

  const rows: PurchaseRegisterRow[] = [];

  for (const po of purchaseOrders) {
    if (!includedStatuses.has(po.status) || !inIstRange(po.createdAt, range)) continue;
    for (const line of po.lines) {
      rows.push({
        createdAt: po.createdAt,
        dateIst: istDayKey(po.createdAt),
        supplierId: po.supplierId,
        supplierName: supplierNameFor(po.supplierId),
        poId: po.id,
        poNumber: po.poNumber,
        poStatus: po.status,
        itemId: line.itemId,
        itemName: line.nameSnapshot,
        quantity: line.quantity,
        unitCostPaise: line.unitCostPaise,
        amountPaise: line.quantity * line.unitCostPaise,
        costKnown: true,
        source: "purchase_order",
        refId: po.id,
      });
    }
  }

  // Movements linked to any PO in the input are represented above (or were
  // excluded by status/range with their PO) — never add them again.
  const linkedRefs = new Set<string>();
  for (const po of purchaseOrders) {
    linkedRefs.add(po.id);
    linkedRefs.add(po.poNumber);
  }
  for (const movement of movements) {
    if (movement.type !== "goods_received" || !inIstRange(movement.createdAt, range)) continue;
    if (movement.refId && linkedRefs.has(movement.refId)) continue;
    const item = itemById.get(movement.itemId);
    const unitCostPaise =
      movement.unitCostPaise ?? (item && item.costPaise > 0 ? item.costPaise : null);
    rows.push({
      createdAt: movement.createdAt,
      dateIst: istDayKey(movement.createdAt),
      supplierId: item?.supplierId ?? null,
      supplierName: supplierNameFor(item?.supplierId ?? null),
      poId: null,
      poNumber: movement.refType === "purchase_order" ? (movement.refId ?? "") : "",
      poStatus: null,
      itemId: movement.itemId,
      itemName: item?.name ?? "(unknown item)",
      quantity: movement.quantityDelta,
      unitCostPaise,
      amountPaise: unitCostPaise === null ? 0 : movement.quantityDelta * unitCostPaise,
      costKnown: unitCostPaise !== null,
      source: "goods_received",
      refId: movement.id,
    });
  }

  rows.sort(
    (a, b) =>
      a.createdAt.localeCompare(b.createdAt) ||
      a.poNumber.localeCompare(b.poNumber) ||
      a.itemName.localeCompare(b.itemName)
  );

  const poIds = new Set(rows.map((row) => row.poId).filter((id): id is string => id !== null));
  return {
    title: PURCHASE_REGISTER_TITLE,
    rows,
    totals: {
      rowCount: rows.length,
      purchaseOrderCount: poIds.size,
      totalQuantity: rows.reduce((sum, row) => sum + row.quantity, 0),
      totalAmountPaise: rows.reduce((sum, row) => sum + row.amountPaise, 0),
      unknownCostRowCount: rows.filter((row) => !row.costKnown).length,
    },
  };
}

/** Integer paise to a plain rupee decimal string without floating point. */
function paiseToRupees(paise: Paise): string {
  if (!Number.isSafeInteger(paise)) throw new RangeError(`Not integer paise: ${paise}`);
  const sign = paise < 0 ? "-" : "";
  const abs = Math.abs(paise);
  return `${sign}${Math.trunc(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

const SOURCE_LABELS: Record<PurchaseRegisterSource, string> = {
  purchase_order: "Purchase order",
  goods_received: "Goods received",
};

/**
 * RFC-4180 CSV of the register (CRLF, rupee amounts), header-first like
 * `gstSummaryCsv`. Unknown unit costs are left blank, never written as 0.
 * The "for accountant review" label travels in `report.title`.
 */
export function purchaseRegisterCsv(report: PurchaseRegisterReport): string {
  const rows: CsvCell[][] = [
    [
      "Date (IST)",
      "Supplier",
      "PO number",
      "PO status",
      "Item",
      "Quantity",
      "Unit cost (INR)",
      "Amount (INR)",
      "Source",
    ],
  ];
  for (const row of report.rows) {
    rows.push([
      row.dateIst,
      row.supplierName,
      row.poNumber,
      row.poStatus ?? "",
      row.itemName,
      row.quantity,
      row.unitCostPaise === null ? "" : paiseToRupees(row.unitCostPaise),
      paiseToRupees(row.amountPaise),
      SOURCE_LABELS[row.source],
    ]);
  }
  rows.push([
    "Total",
    "",
    "",
    "",
    "",
    report.totals.totalQuantity,
    "",
    paiseToRupees(report.totals.totalAmountPaise),
    "",
  ]);
  return buildCsv(rows);
}
