/**
 * Cash drawer session reconciliation (opening cash → day-end close).
 * All amounts in paise. Cash refunds from credit notes and cash payouts
 * (e.g. supplier paid from the drawer) reduce expected cash.
 */

import { assertPaise, type Paise } from "./money";

export interface CashSessionTotalsInput {
  openingCashPaise: Paise;
  cashSalesPaise: Paise;
  cashRefundsPaise?: Paise;
  cashPayoutsPaise?: Paise;
  upiSalesPaise?: Paise;
  upiRefundsPaise?: Paise;
}

export interface CashSessionTotals {
  expectedCashPaise: Paise;
  expectedUpiPaise: Paise;
  totalCollectedPaise: Paise;
}

export function computeCashSessionTotals(input: CashSessionTotalsInput): CashSessionTotals {
  const {
    openingCashPaise,
    cashSalesPaise,
    cashRefundsPaise = 0,
    cashPayoutsPaise = 0,
    upiSalesPaise = 0,
    upiRefundsPaise = 0,
  } = input;
  for (const [label, value] of Object.entries({
    openingCashPaise,
    cashSalesPaise,
    cashRefundsPaise,
    cashPayoutsPaise,
    upiSalesPaise,
    upiRefundsPaise,
  })) {
    assertPaise(value, label);
    if (value < 0) throw new RangeError(`${label} cannot be negative`);
  }

  const expectedCashPaise =
    openingCashPaise + cashSalesPaise - cashRefundsPaise - cashPayoutsPaise;
  const expectedUpiPaise = upiSalesPaise - upiRefundsPaise;

  return {
    expectedCashPaise,
    expectedUpiPaise,
    totalCollectedPaise: cashSalesPaise + upiSalesPaise,
  };
}

export type ReconciliationStatus = "balanced" | "short" | "excess";

export interface Reconciliation {
  variancePaise: Paise;
  status: ReconciliationStatus;
}

export function reconcileCash(countedCashPaise: Paise, expectedCashPaise: Paise): Reconciliation {
  assertPaise(countedCashPaise, "countedCashPaise");
  assertPaise(expectedCashPaise, "expectedCashPaise");
  const variance = countedCashPaise - expectedCashPaise;
  return {
    variancePaise: variance,
    status: variance === 0 ? "balanced" : variance < 0 ? "short" : "excess",
  };
}
