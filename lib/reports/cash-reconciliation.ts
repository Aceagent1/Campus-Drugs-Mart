/**
 * Cash-drawer reconciliation for one cash session (shift).
 *
 * ASSUMPTIONS:
 * - Sales belong to the session when they are finalized, on the same device,
 *   and created inside `[openedAt, closedAt)` (open-ended while open) - the
 *   same rule the memory repository uses at close time.
 * - Every credit note created in that window is treated as a cash refund. The
 *   frozen `CreditNote` contract has no refund payment mode, so a UPI refund
 *   must be adjusted by the cashier or handled as a payout.
 * - Expected cash = opening + cash sales − cash refunds. UPI sales are shown
 *   but never enter the cash drawer.
 * - Variance = counted − expected: negative is short, positive is excess.
 */

import {
  computeCashSessionTotals,
  reconcileCash,
  type ReconciliationStatus,
} from "@/lib/billing/cash-session";
import type { CashSession, CreditNote, Paise, Sale } from "@/lib/inventory/types";

export interface CashReconciliation {
  sessionId: string;
  deviceId: string;
  openingCashPaise: Paise;
  cashSalesPaise: Paise;
  upiSalesPaise: Paise;
  cashRefundsPaise: Paise;
  expectedCashPaise: Paise;
  countedCashPaise: Paise;
  variancePaise: Paise;
  status: ReconciliationStatus;
}

export interface CashReconciliationInput {
  session: CashSession;
  sales: readonly Sale[];
  creditNotes?: readonly CreditNote[];
  /** Counted drawer total; defaults to the session's stored count at close. */
  countedCashPaise?: Paise;
}

/** Recompute a session's expected cash and variance from its sales/returns. */
export function reconcileCashSession(input: CashReconciliationInput): CashReconciliation {
  const { session, sales, creditNotes = [] } = input;
  const start = Date.parse(session.openedAt);
  const end = session.closedAt ? Date.parse(session.closedAt) : Number.POSITIVE_INFINITY;
  if (Number.isNaN(start) || Number.isNaN(end)) {
    throw new RangeError("Cash session window must be ISO-8601 timestamps");
  }
  const counted = input.countedCashPaise ?? session.countedCashPaise;
  if (counted === null || counted === undefined) {
    throw new RangeError("countedCashPaise is required while the cash session is open");
  }

  const inWindow = (iso: string): boolean => {
    const ms = Date.parse(iso);
    return !Number.isNaN(ms) && ms >= start && ms < end;
  };
  const sessionSales = sales.filter(
    (sale) => sale.deviceId === session.deviceId && sale.status === "finalized" && inWindow(sale.createdAt)
  );
  const cashSalesPaise = sessionSales
    .filter((sale) => sale.paymentMode === "cash")
    .reduce((sum, sale) => sum + sale.totalPaise, 0);
  const upiSalesPaise = sessionSales
    .filter((sale) => sale.paymentMode === "upi_manual")
    .reduce((sum, sale) => sum + sale.totalPaise, 0);
  const cashRefundsPaise = creditNotes
    .filter((note) => inWindow(note.createdAt))
    .reduce((sum, note) => sum + note.amountPaise, 0);

  const totals = computeCashSessionTotals({
    openingCashPaise: session.openingCashPaise,
    cashSalesPaise,
    cashRefundsPaise,
    upiSalesPaise,
  });
  const reconciliation = reconcileCash(counted, totals.expectedCashPaise);
  return {
    sessionId: session.id,
    deviceId: session.deviceId,
    openingCashPaise: session.openingCashPaise,
    cashSalesPaise,
    upiSalesPaise,
    cashRefundsPaise,
    expectedCashPaise: totals.expectedCashPaise,
    countedCashPaise: counted,
    variancePaise: reconciliation.variancePaise,
    status: reconciliation.status,
  };
}
