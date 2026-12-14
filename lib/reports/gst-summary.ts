/**
 * GST summary export: one bucket per GST rate over an IST date range.
 *
 * Values come from the frozen `SaleLine` snapshots of finalized sales, so the
 * buckets always reconcile to the sale header:
 *   Σ bucket.taxable = Σ sale.taxable, Σ bucket.cgst = Σ sale.cgst,
 *   Σ bucket.sgst = Σ sale.sgst, Σ bucket.gross = Σ sale.subtotal.
 * Intra-state only (CGST + SGST, no IGST). Credit notes are NOT netted: the
 * frozen `CreditNote` contract carries one tax-inclusive amount without a
 * per-rate GST split. Export them separately or net them manually.
 *
 * `gstSummaryCsv` writes a CA-friendly sheet with rupee amounts (2 decimals)
 * and the rate as a percentage, using the RFC-4180 writer in ./csv.
 */

import type { Paise, Sale } from "@/lib/inventory/types";
import { buildCsv } from "./csv";
import { inIstRange, type IstDateRange } from "./ist";

export interface GstRateBucket {
  /** GST rate in basis points (1200 = 12%). */
  rateBps: number;
  taxablePaise: Paise;
  cgstPaise: Paise;
  sgstPaise: Paise;
  taxPaise: Paise;
  grossPaise: Paise;
  lineCount: number;
}

export interface GstSummary {
  /** Ascending by rate. */
  buckets: GstRateBucket[];
  totals: Omit<GstRateBucket, "rateBps">;
}

function emptyBucket(rateBps: number): GstRateBucket {
  return {
    rateBps,
    taxablePaise: 0,
    cgstPaise: 0,
    sgstPaise: 0,
    taxPaise: 0,
    grossPaise: 0,
    lineCount: 0,
  };
}

/** Per-rate GST buckets for finalized sales in an IST date range. */
export function summarizeGst(sales: readonly Sale[], range: IstDateRange = {}): GstSummary {
  const byRate = new Map<number, GstRateBucket>();
  for (const sale of sales) {
    if (sale.status !== "finalized" || !inIstRange(sale.createdAt, range)) continue;
    for (const line of sale.lines) {
      const bucket = byRate.get(line.gstRateBps) ?? emptyBucket(line.gstRateBps);
      bucket.taxablePaise += line.taxablePaise;
      bucket.cgstPaise += line.cgstPaise;
      bucket.sgstPaise += line.sgstPaise;
      bucket.taxPaise += line.cgstPaise + line.sgstPaise;
      bucket.grossPaise += line.lineTotalPaise;
      bucket.lineCount += 1;
      byRate.set(line.gstRateBps, bucket);
    }
  }
  const buckets = [...byRate.values()].sort((a, b) => a.rateBps - b.rateBps);
  return {
    buckets,
    totals: {
      taxablePaise: buckets.reduce((sum, b) => sum + b.taxablePaise, 0),
      cgstPaise: buckets.reduce((sum, b) => sum + b.cgstPaise, 0),
      sgstPaise: buckets.reduce((sum, b) => sum + b.sgstPaise, 0),
      taxPaise: buckets.reduce((sum, b) => sum + b.taxPaise, 0),
      grossPaise: buckets.reduce((sum, b) => sum + b.grossPaise, 0),
      lineCount: buckets.reduce((sum, b) => sum + b.lineCount, 0),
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

function formatRatePercent(rateBps: number): string {
  const percent = rateBps / 100;
  return Number.isInteger(percent) ? String(percent) : percent.toFixed(2).replace(/0+$/, "");
}

/** RFC-4180 CSV (CRLF) of a GST summary, amounts in rupees. */
export function gstSummaryCsv(summary: GstSummary): string {
  const rows: Array<Array<string | number>> = [
    [
      "GST rate %",
      "Taxable value (INR)",
      "CGST (INR)",
      "SGST (INR)",
      "Total tax (INR)",
      "Gross value (INR)",
    ],
  ];
  for (const bucket of summary.buckets) {
    rows.push([
      formatRatePercent(bucket.rateBps),
      paiseToRupees(bucket.taxablePaise),
      paiseToRupees(bucket.cgstPaise),
      paiseToRupees(bucket.sgstPaise),
      paiseToRupees(bucket.taxPaise),
      paiseToRupees(bucket.grossPaise),
    ]);
  }
  rows.push([
    "Total",
    paiseToRupees(summary.totals.taxablePaise),
    paiseToRupees(summary.totals.cgstPaise),
    paiseToRupees(summary.totals.sgstPaise),
    paiseToRupees(summary.totals.taxPaise),
    paiseToRupees(summary.totals.grossPaise),
  ]);
  return buildCsv(rows);
}
