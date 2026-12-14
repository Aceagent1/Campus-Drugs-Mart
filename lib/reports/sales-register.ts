/**
 * Invoice-wise sales register: one row per sale (invoice), for accountant
 * review before filing.
 *
 * RULES:
 * - Amounts come from the frozen `Sale` header snapshots (taxable / CGST /
 *   SGST / rounded total), intra-state CGST+SGST only — the same values the
 *   GST summary buckets reconcile to, just presented invoice by invoice.
 * - Voided invoices STAY in the register by default (`includeVoided`),
 *   marked with `status: "voided"`, so invoice serial continuity can be
 *   checked — but they are EXCLUDED from `totals`, which always reflects
 *   finalized bills only. Pass `{ includeVoided: false }` to drop them.
 * - Credit notes are not netted (the frozen `CreditNote` contract has no
 *   per-rate GST split); see the sales/GST summaries for returns.
 * - `dateTimeIst` is the IST wall-clock rendering (`YYYY-MM-DD HH:mm:ss`)
 *   of the sale's UTC `createdAt`; the range filter uses the same inclusive
 *   IST business-day bounds as every other report.
 *
 * Every export is labelled for accountant review via `title`; the CSV
 * follows the header-first convention of `gstSummaryCsv` (no comment row).
 */

import type { Paise, PaymentMode, Sale } from "@/lib/inventory/types";
import { buildCsv, type CsvCell } from "./csv";
import { IST_OFFSET_MINUTES, inIstRange, istDayKey, type IstDateRange } from "./ist";

export type SalesRegisterStatus = Sale["status"];

export interface SalesRegisterRow {
  saleId: string;
  invoiceNumber: string;
  /** ISO UTC timestamp of the sale. */
  createdAt: string;
  /** IST calendar day, YYYY-MM-DD. */
  dateIst: string;
  /** IST wall clock, `YYYY-MM-DD HH:mm:ss`. */
  dateTimeIst: string;
  customerName: string | null;
  lineCount: number;
  taxablePaise: Paise;
  cgstPaise: Paise;
  sgstPaise: Paise;
  /** Tax-inclusive rounded invoice total (after round-off). */
  totalPaise: Paise;
  paymentMode: PaymentMode;
  status: SalesRegisterStatus;
}

export interface SalesRegisterTotals {
  /** Finalized invoices in range (the only ones in the money totals). */
  finalizedInvoiceCount: number;
  /** Voided invoices in range, listed but never totalled. */
  voidedInvoiceCount: number;
  /** Total lines across finalized invoices. */
  lineCount: number;
  taxablePaise: Paise;
  cgstPaise: Paise;
  sgstPaise: Paise;
  totalPaise: Paise;
}

export interface SalesRegisterReport {
  title: string;
  rows: SalesRegisterRow[];
  totals: SalesRegisterTotals;
}

export interface SalesRegisterOptions {
  range?: IstDateRange;
  /** Default true: voided invoices appear, flagged, but stay out of totals. */
  includeVoided?: boolean;
}

export const SALES_REGISTER_TITLE = "Sales register — for accountant review";

const IST_OFFSET_MS = IST_OFFSET_MINUTES * 60_000;

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/** ISO UTC timestamp → Asia/Kolkata wall clock `YYYY-MM-DD HH:mm:ss` (fixed +05:30). */
export function istDateTimeLabel(isoDateTime: string): string {
  const ms = Date.parse(isoDateTime);
  if (Number.isNaN(ms)) throw new RangeError(`Invalid ISO timestamp "${isoDateTime}"`);
  const shifted = new Date(ms + IST_OFFSET_MS);
  const yyyy = String(shifted.getUTCFullYear()).padStart(4, "0");
  const mm = pad2(shifted.getUTCMonth() + 1);
  const dd = pad2(shifted.getUTCDate());
  const hh = pad2(shifted.getUTCHours());
  const mi = pad2(shifted.getUTCMinutes());
  const ss = pad2(shifted.getUTCSeconds());
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}:${ss}`;
}

/** Build the invoice-wise sales register for an IST date range. Pure; never mutates. */
export function buildSalesRegister(
  sales: readonly Sale[],
  options: SalesRegisterOptions = {}
): SalesRegisterReport {
  const { range = {}, includeVoided = true } = options;
  const rows: SalesRegisterRow[] = [];
  for (const sale of sales) {
    if (!inIstRange(sale.createdAt, range)) continue;
    if (sale.status === "voided" && !includeVoided) continue;
    rows.push({
      saleId: sale.id,
      invoiceNumber: sale.invoiceNumber,
      createdAt: sale.createdAt,
      dateIst: istDayKey(sale.createdAt),
      dateTimeIst: istDateTimeLabel(sale.createdAt),
      customerName: sale.customerName,
      lineCount: sale.lines.length,
      taxablePaise: sale.taxablePaise,
      cgstPaise: sale.cgstPaise,
      sgstPaise: sale.sgstPaise,
      totalPaise: sale.totalPaise,
      paymentMode: sale.paymentMode,
      status: sale.status,
    });
  }
  rows.sort(
    (a, b) => a.createdAt.localeCompare(b.createdAt) || a.invoiceNumber.localeCompare(b.invoiceNumber)
  );

  const finalized = rows.filter((row) => row.status === "finalized");
  return {
    title: SALES_REGISTER_TITLE,
    rows,
    totals: {
      finalizedInvoiceCount: finalized.length,
      voidedInvoiceCount: rows.length - finalized.length,
      lineCount: finalized.reduce((sum, row) => sum + row.lineCount, 0),
      taxablePaise: finalized.reduce((sum, row) => sum + row.taxablePaise, 0),
      cgstPaise: finalized.reduce((sum, row) => sum + row.cgstPaise, 0),
      sgstPaise: finalized.reduce((sum, row) => sum + row.sgstPaise, 0),
      totalPaise: finalized.reduce((sum, row) => sum + row.totalPaise, 0),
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

/**
 * RFC-4180 CSV of the register (CRLF, rupee amounts), header-first like
 * `gstSummaryCsv`. The closing Total row sums finalized bills only. The
 * "for accountant review" label travels in `report.title`.
 */
export function salesRegisterCsv(report: SalesRegisterReport): string {
  const rows: CsvCell[][] = [
    [
      "Invoice number",
      "Date & time (IST)",
      "Customer",
      "Lines",
      "Taxable (INR)",
      "CGST (INR)",
      "SGST (INR)",
      "Total (INR)",
      "Payment mode",
      "Status",
    ],
  ];
  for (const row of report.rows) {
    rows.push([
      row.invoiceNumber,
      row.dateTimeIst,
      row.customerName ?? "",
      row.lineCount,
      paiseToRupees(row.taxablePaise),
      paiseToRupees(row.cgstPaise),
      paiseToRupees(row.sgstPaise),
      paiseToRupees(row.totalPaise),
      row.paymentMode,
      row.status,
    ]);
  }
  rows.push([
    "Total (finalized bills)",
    "",
    "",
    report.totals.lineCount,
    paiseToRupees(report.totals.taxablePaise),
    paiseToRupees(report.totals.cgstPaise),
    paiseToRupees(report.totals.sgstPaise),
    paiseToRupees(report.totals.totalPaise),
    "",
    "",
  ]);
  return buildCsv(rows);
}
