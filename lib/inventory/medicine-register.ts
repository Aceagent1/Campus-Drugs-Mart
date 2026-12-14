/**
 * Schedule H / H1 medicine register (MEDICINE_MODULE).
 *
 * Rows come from finalized sales in an IST date range and only include lines
 * whose item snapshot is prescription-required. The prescriber and pharmacist
 * signature columns are intentionally blank placeholders: the register is
 * meant to be reviewed and signed by the pharmacist, not auto-filled.
 *
 * CSV is RFC-4180 (comma separated, CRLF records, fields quoted when needed)
 * and reuses the reports CSV writer, which also neutralises spreadsheet
 * formula injection in customer/item text.
 */

import { buildCsv } from "@/lib/reports/csv";
import { istDayKey, istRangeBounds, type IstDateRange } from "@/lib/reports/ist";
import type { Batch, Item, Sale } from "./types";

export interface MedicineRegisterRow {
  invoiceNumber: string;
  /** IST calendar date of the sale (YYYY-MM-DD). */
  dateIst: string;
  customerName: string | null;
  itemName: string;
  batchNo: string | null;
  quantity: number;
  /** Placeholder: filled in by the pharmacist when reviewing. */
  prescriber: string;
  /** Placeholder: pharmacist signature column. */
  pharmacistSign: string;
}

export interface MedicineRegisterOptions {
  sales: readonly Sale[];
  /** Item master rows used to decide which lines are Rx-required. */
  items: readonly Pick<Item, "id" | "isPrescriptionRequired">[];
  /** Optional batch lookup so the register shows the batch number. */
  batches?: readonly Pick<Batch, "id" | "batchNo">[];
  /** Inclusive IST start date (YYYY-MM-DD). */
  from?: string;
  /** Inclusive IST end date (YYYY-MM-DD). */
  to?: string;
}

export const MEDICINE_REGISTER_HEADERS = [
  "Invoice No",
  "Date (IST)",
  "Patient / Customer",
  "Item",
  "Batch No",
  "Qty",
  "Prescriber",
  "Pharmacist Sign",
] as const;

/**
 * Builds register rows for Rx-required sale lines. Voided sales are excluded
 * (the medicine was not dispensed); everything else is filtered by the
 * inclusive IST date range.
 */
export function buildMedicineRegister(options: MedicineRegisterOptions): MedicineRegisterRow[] {
  const range: IstDateRange = { from: options.from, to: options.to };
  // istRangeBounds validates the range eagerly: an impossible date must be an
  // error, not an empty register that looks like "no sales".
  const { startMs, endMs } = istRangeBounds(range);

  const rxItemIds = new Set(
    options.items.filter((item) => item.isPrescriptionRequired).map((item) => item.id)
  );
  const batchNumbers = new Map((options.batches ?? []).map((batch) => [batch.id, batch.batchNo]));

  const sorted: Array<{ sortKey: string; row: MedicineRegisterRow }> = [];
  for (const sale of options.sales) {
    if (sale.status !== "finalized") continue;
    const saleMs = Date.parse(sale.createdAt);
    if (Number.isNaN(saleMs)) continue;
    if (saleMs < startMs || saleMs >= endMs) continue;

    for (const line of sale.lines) {
      if (!rxItemIds.has(line.itemId)) continue;
      sorted.push({
        sortKey: `${sale.createdAt}|${sale.invoiceNumber}|${line.nameSnapshot}`,
        row: {
          invoiceNumber: sale.invoiceNumber,
          dateIst: istDayKey(sale.createdAt),
          customerName: sale.customerName?.trim() || null,
          itemName: line.nameSnapshot,
          batchNo: line.batchId ? (batchNumbers.get(line.batchId) ?? null) : null,
          quantity: line.quantity,
          prescriber: "",
          pharmacistSign: "",
        },
      });
    }
  }

  sorted.sort((a, b) => a.sortKey.localeCompare(b.sortKey));
  return sorted.map((entry) => entry.row);
}

/** RFC-4180 register CSV: header row + one row per dispensed Rx line, CRLF. */
export function medicineRegisterCsv(rows: readonly MedicineRegisterRow[]): string {
  return buildCsv([
    MEDICINE_REGISTER_HEADERS,
    ...rows.map((row) => [
      row.invoiceNumber,
      row.dateIst,
      row.customerName ?? "",
      row.itemName,
      row.batchNo ?? "",
      row.quantity,
      row.prescriber,
      row.pharmacistSign,
    ]),
  ]);
}
