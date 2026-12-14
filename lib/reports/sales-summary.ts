/**
 * Daily / shift sales summaries over `InventoryRepository.listSales()` data.
 *
 * Conventions (documented for the CA review):
 * - Only `finalized` sales are counted; voided bills are ignored.
 * - `grossSalesPaise` is the tax-inclusive bill total (after discounts and
 *   round-off), so it matches what the customer paid.
 * - `returnsPaise` is the sum of credit-note amounts in the same IST range.
 *   A credit note carries a single tax-inclusive amount (the frozen contract
 *   has no per-rate GST split), so returns reduce the net total but not the
 *   taxable / CGST / SGST columns.
 * - Discount columns are informational: `lineDiscountPaise` is the cashier's
 *   line discount and `billDiscountPaise` the bill-level discount; GST has
 *   already been computed after both.
 * - `averageBillPaise` is the rounded gross sales per bill.
 */

import { roundHalfUp } from "@/lib/billing/money";
import type { CreditNote, Paise, Sale } from "@/lib/inventory/types";
import { inIstRange, istDayKey, type IstDateRange } from "./ist";

export interface SalesSummary {
  billCount: number;
  grossSalesPaise: Paise;
  returnsPaise: Paise;
  netSalesPaise: Paise;
  cashSalesPaise: Paise;
  upiSalesPaise: Paise;
  averageBillPaise: Paise;
  lineDiscountPaise: Paise;
  billDiscountPaise: Paise;
  discountPaise: Paise;
  taxablePaise: Paise;
  cgstPaise: Paise;
  sgstPaise: Paise;
  roundOffPaise: Paise;
}

export interface DaySalesSummary {
  /** IST calendar day, YYYY-MM-DD. */
  day: string;
  summary: SalesSummary;
}

/** Time window of a cash-drawer shift; both ends are ISO UTC. */
export interface ShiftWindow {
  openedAt: string;
  closedAt?: string | null;
}

const EMPTY_SUMMARY: SalesSummary = {
  billCount: 0,
  grossSalesPaise: 0,
  returnsPaise: 0,
  netSalesPaise: 0,
  cashSalesPaise: 0,
  upiSalesPaise: 0,
  averageBillPaise: 0,
  lineDiscountPaise: 0,
  billDiscountPaise: 0,
  discountPaise: 0,
  taxablePaise: 0,
  cgstPaise: 0,
  sgstPaise: 0,
  roundOffPaise: 0,
};

function summarize(sales: readonly Sale[], creditNotes: readonly CreditNote[]): SalesSummary {
  const summary: SalesSummary = { ...EMPTY_SUMMARY };
  for (const sale of sales) {
    if (sale.status !== "finalized") continue;
    summary.billCount += 1;
    summary.grossSalesPaise += sale.totalPaise;
    if (sale.paymentMode === "cash") summary.cashSalesPaise += sale.totalPaise;
    else summary.upiSalesPaise += sale.totalPaise;
    summary.lineDiscountPaise += sale.lineDiscountPaise;
    summary.billDiscountPaise += sale.billDiscountPaise;
    summary.taxablePaise += sale.taxablePaise;
    summary.cgstPaise += sale.cgstPaise;
    summary.sgstPaise += sale.sgstPaise;
    summary.roundOffPaise += sale.roundOffPaise;
  }
  for (const note of creditNotes) {
    summary.returnsPaise += note.amountPaise;
  }
  summary.discountPaise = summary.lineDiscountPaise + summary.billDiscountPaise;
  summary.netSalesPaise = summary.grossSalesPaise - summary.returnsPaise;
  summary.averageBillPaise =
    summary.billCount === 0 ? 0 : roundHalfUp(summary.grossSalesPaise / summary.billCount);
  return summary;
}

/** Summary of all finalized sales (and credit notes) inside an IST date range. */
export function summarizeSales(
  sales: readonly Sale[],
  creditNotes: readonly CreditNote[] = [],
  range: IstDateRange = {}
): SalesSummary {
  return summarize(
    sales.filter((sale) => inIstRange(sale.createdAt, range)),
    creditNotes.filter((note) => inIstRange(note.createdAt, range))
  );
}

/** One summary per IST calendar day, ascending, for the days that have data. */
export function summarizeSalesByIstDay(
  sales: readonly Sale[],
  creditNotes: readonly CreditNote[] = [],
  range: IstDateRange = {}
): DaySalesSummary[] {
  const salesByDay = new Map<string, Sale[]>();
  const notesByDay = new Map<string, CreditNote[]>();
  for (const sale of sales) {
    if (!inIstRange(sale.createdAt, range)) continue;
    const day = istDayKey(sale.createdAt);
    const list = salesByDay.get(day) ?? [];
    list.push(sale);
    salesByDay.set(day, list);
  }
  for (const note of creditNotes) {
    if (!inIstRange(note.createdAt, range)) continue;
    const day = istDayKey(note.createdAt);
    const list = notesByDay.get(day) ?? [];
    list.push(note);
    notesByDay.set(day, list);
  }
  const days = [...new Set([...salesByDay.keys(), ...notesByDay.keys()])].sort();
  return days.map((day) => ({
    day,
    summary: summarize(salesByDay.get(day) ?? [], notesByDay.get(day) ?? []),
  }));
}

/**
 * Summary for one cash-drawer shift: sales and credit notes created inside
 * `[openedAt, closedAt)` (open-ended while the session is still open).
 */
export function summarizeShift(
  sales: readonly Sale[],
  creditNotes: readonly CreditNote[],
  shift: ShiftWindow
): SalesSummary {
  const start = Date.parse(shift.openedAt);
  const end = shift.closedAt ? Date.parse(shift.closedAt) : Number.POSITIVE_INFINITY;
  if (Number.isNaN(start) || Number.isNaN(end)) {
    throw new RangeError("Shift window must be ISO-8601 timestamps");
  }
  const inside = (iso: string): boolean => {
    const ms = Date.parse(iso);
    return !Number.isNaN(ms) && ms >= start && ms < end;
  };
  return summarize(
    sales.filter((sale) => inside(sale.createdAt)),
    creditNotes.filter((note) => inside(note.createdAt))
  );
}
