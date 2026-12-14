/**
 * Reports & exports (owner screens, GST CSV, valuation, expiry, audit search).
 * Pure functions over the frozen inventory contracts; no React, no I/O.
 */

export { IST_OFFSET_MINUTES, addIstDays, inIstRange, istDayKey, istDayStartUtcMs, istRangeBounds } from "./ist";
export type { IstDateRange } from "./ist";

export { buildCsv, csvEscape } from "./csv";
export type { CsvCell, CsvOptions } from "./csv";

export { summarizeSales, summarizeSalesByIstDay, summarizeShift } from "./sales-summary";
export type { DaySalesSummary, SalesSummary, ShiftWindow } from "./sales-summary";

export { rankItems } from "./item-rankings";
export type { ItemRanking, ItemRankingOptions, ItemSalesAggregate } from "./item-rankings";

export { grossProfitByItem } from "./gross-profit";
export type { GrossProfitOptions, GrossProfitReport, ItemGrossProfit } from "./gross-profit";

export { reconcileCashSession } from "./cash-reconciliation";
export type { CashReconciliation, CashReconciliationInput } from "./cash-reconciliation";

export { gstSummaryCsv, summarizeGst } from "./gst-summary";
export type { GstRateBucket, GstSummary } from "./gst-summary";

export { valueStock } from "./stock-valuation";
export type { StockValuation, StockValuationLine } from "./stock-valuation";

export { expiryReport } from "./expiry";
export type { ExpiryOptions, ExpiryReport, ExpiryRow } from "./expiry";

export { searchAudit } from "./audit-search";
export type { AuditSearchFilter } from "./audit-search";

export { itemsMissingTaxData, missingTaxDataCsv, TAX_DATA_QUALITY_TITLE } from "./tax-data-quality";
export type {
  MissingTaxDataRow,
  TaxDataIssue,
  TaxDataQualityOptions,
  TaxDataQualityReport,
  TaxSidecarInput,
} from "./tax-data-quality";

export { buildPurchaseRegister, purchaseRegisterCsv, PURCHASE_REGISTER_TITLE } from "./purchase-register";
export type {
  PurchaseRegisterInput,
  PurchaseRegisterReport,
  PurchaseRegisterRow,
  PurchaseRegisterSource,
  PurchaseRegisterTotals,
} from "./purchase-register";

export { buildSalesRegister, istDateTimeLabel, salesRegisterCsv, SALES_REGISTER_TITLE } from "./sales-register";
export type {
  SalesRegisterOptions,
  SalesRegisterReport,
  SalesRegisterRow,
  SalesRegisterStatus,
  SalesRegisterTotals,
} from "./sales-register";
