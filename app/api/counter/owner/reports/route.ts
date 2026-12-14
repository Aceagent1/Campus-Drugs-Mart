/**
 * Owner reports & exports: GET /api/counter/owner/reports
 *
 *   ?type=<sales|gst|items|profit|cash|valuation|expiry|audit>
 *   &from=YYYY-MM-DD&to=YYYY-MM-DD          (inclusive IST business days)
 *   &format=<json|csv>                     (default json)
 *   &sessionId=<id>                        (cash report, open drawer only)
 *   &deviceId=&since=<ISO timestamp>       (cash report closed-session history)
 *   &actorId=&action=&entityType=          (audit search filters)
 *   &asOf=YYYY-MM-DD&withinDays=30         (expiry report)
 *
 * All aggregation lives in lib/reports (pure functions over the frozen
 * inventory contracts); this route only reads the repository, validates the
 * query and serialises JSON or a CSV attachment. Permission: counter:reports.
 */

import { NextResponse } from "next/server";
import { computeCashSessionTotals } from "@/lib/billing/cash-session";
import { getCounterServices } from "@/lib/inventory/services";
import { InventoryError, type CashSession } from "@/lib/inventory/types";
import {
  buildCsv,
  buildPurchaseRegister,
  buildSalesRegister,
  expiryReport,
  gstSummaryCsv,
  grossProfitByItem,
  itemsMissingTaxData,
  istDayKey,
  istDayStartUtcMs,
  missingTaxDataCsv,
  purchaseRegisterCsv,
  rankItems,
  salesRegisterCsv,
  searchAudit,
  summarizeGst,
  summarizeSales,
  summarizeSalesByIstDay,
  summarizeShift,
  valueStock,
  type CsvCell,
  type IstDateRange,
  type ItemSalesAggregate,
  type SalesSummary,
} from "@/lib/reports";
import { counterJson, NO_STORE, withCounter } from "../../_shared";
import { assertStepUp } from "@/lib/security/counter/session";

export const dynamic = "force-dynamic";

const DAY_MS = 86_400_000;
const MAX_RANGE_DAYS = 366;

const REPORT_TYPES = [
  "sales",
  "gst",
  "items",
  "profit",
  "cash",
  "valuation",
  "expiry",
  "audit",
  "sales-register",
  "purchase-register",
  "tax-quality",
] as const;
type ReportType = (typeof REPORT_TYPES)[number];

interface ReportOutput {
  json: Record<string, unknown>;
  csv: string;
}

function fail(message: string, status = 400): never {
  throw new InventoryError("VALIDATION_ERROR", status, message);
}

function isReportType(value: string): value is ReportType {
  return (REPORT_TYPES as readonly string[]).includes(value);
}

/** Integer paise to a plain rupee decimal string (no floating point). */
function rupees(paise: number): string {
  const sign = paise < 0 ? "-" : "";
  const abs = Math.abs(paise);
  return `${sign}${Math.trunc(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

/** Validate optional from/to: real calendar dates, from <= to, at most 366 days. */
function parseDateRange(params: URLSearchParams): IstDateRange {
  const from = params.get("from")?.trim() || undefined;
  const to = params.get("to")?.trim() || undefined;
  for (const [label, value] of [
    ["from", from],
    ["to", to],
  ] as const) {
    if (!value) continue;
    try {
      istDayStartUtcMs(value);
    } catch {
      fail(`${label} must be a valid date (YYYY-MM-DD).`);
    }
  }
  if (from && to) {
    if (from > to) fail("from must be on or before to.");
    const days = Math.round((istDayStartUtcMs(to) - istDayStartUtcMs(from)) / DAY_MS) + 1;
    if (days > MAX_RANGE_DAYS) fail(`Date range cannot exceed ${MAX_RANGE_DAYS} days.`);
  }
  return { from, to };
}

function csvResponse(csv: string, filename: string): NextResponse {
  return new NextResponse(csv, {
    status: 200,
    headers: {
      ...NO_STORE,
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
    },
  });
}

const SALES_HEADER: CsvCell[] = [
  "Date (IST)",
  "Bills",
  "Gross (INR)",
  "Returns (INR)",
  "Net (INR)",
  "Cash (INR)",
  "UPI (INR)",
  "Average bill (INR)",
  "Line discounts (INR)",
  "Bill discounts (INR)",
  "Taxable (INR)",
  "CGST (INR)",
  "SGST (INR)",
  "Round off (INR)",
];

function salesColumns(summary: SalesSummary): CsvCell[] {
  return [
    summary.billCount,
    rupees(summary.grossSalesPaise),
    rupees(summary.returnsPaise),
    rupees(summary.netSalesPaise),
    rupees(summary.cashSalesPaise),
    rupees(summary.upiSalesPaise),
    rupees(summary.averageBillPaise),
    rupees(summary.lineDiscountPaise),
    rupees(summary.billDiscountPaise),
    rupees(summary.taxablePaise),
    rupees(summary.cgstPaise),
    rupees(summary.sgstPaise),
    rupees(summary.roundOffPaise),
  ];
}

async function buildSalesReport(range: IstDateRange): Promise<ReportOutput> {
  const { repo } = getCounterServices();
  const [sales, notes] = await Promise.all([repo.listSales(), repo.listCreditNotes()]);
  const summary = summarizeSales(sales, notes, range);
  const days = summarizeSalesByIstDay(sales, notes, range);
  const rows: CsvCell[][] = [
    SALES_HEADER,
    ...days.map((day) => [day.day, ...salesColumns(day.summary)]),
    ["Total", ...salesColumns(summary)],
  ];
  return { json: { type: "sales", range, summary, days }, csv: buildCsv(rows) };
}

async function buildGstReport(range: IstDateRange): Promise<ReportOutput> {
  const sales = await getCounterServices().repo.listSales();
  const summary = summarizeGst(sales, range);
  return { json: { type: "gst", range, summary }, csv: gstSummaryCsv(summary) };
}

async function buildSalesRegisterReport(range: IstDateRange): Promise<ReportOutput> {
  const sales = await getCounterServices().repo.listSales();
  const report = buildSalesRegister(sales, { range });
  return { json: { type: "sales-register", range, report }, csv: salesRegisterCsv(report) };
}

async function buildPurchaseRegisterReport(range: IstDateRange): Promise<ReportOutput> {
  const { repo } = getCounterServices();
  const [purchaseOrders, movements, suppliers, items] = await Promise.all([
    repo.listPurchaseOrders(),
    repo.listMovements(),
    repo.listSuppliers(),
    repo.listItems(),
  ]);
  const report = buildPurchaseRegister({ purchaseOrders, movements, suppliers, items, range });
  return { json: { type: "purchase-register", range, report }, csv: purchaseRegisterCsv(report) };
}

async function buildTaxQualityReport(): Promise<ReportOutput> {
  const items = await getCounterServices().repo.listItems();
  const report = itemsMissingTaxData(items);
  return { json: { type: "tax-quality", report }, csv: missingTaxDataCsv(report) };
}

async function buildItemsReport(range: IstDateRange): Promise<ReportOutput> {
  const { repo } = getCounterServices();
  const [sales, items] = await Promise.all([repo.listSales(), repo.listItems()]);
  const ranking = rankItems(sales, { range, limit: 25, items });
  const rows: CsvCell[][] = [["List", "Rank", "Item", "Quantity", "Revenue (INR)", "Bills"]];
  const lists: Array<{ label: string; entries: ItemSalesAggregate[] }> = [
    { label: "Top by revenue", entries: ranking.topByRevenue },
    { label: "Top by quantity", entries: ranking.topByQuantity },
    { label: "Slow by revenue", entries: ranking.slowByRevenue },
    { label: "Slow by quantity", entries: ranking.slowByQuantity },
  ];
  for (const list of lists) {
    list.entries.forEach((entry, index) => {
      rows.push([list.label, index + 1, entry.name, entry.quantity, rupees(entry.revenuePaise), entry.billCount]);
    });
  }
  return { json: { type: "items", range, ranking }, csv: buildCsv(rows) };
}

async function buildProfitReport(range: IstDateRange): Promise<ReportOutput> {
  const { repo } = getCounterServices();
  const [sales, items] = await Promise.all([repo.listSales(), repo.listItems()]);
  const report = grossProfitByItem(sales, items, { range });
  const rows: CsvCell[][] = [
    ["Item", "Quantity sold", "Revenue ex-tax (INR)", "Cost (INR)", "Gross profit (INR)", "Cost known"],
    ...report.items.map((row) => [
      row.name,
      row.quantitySold,
      rupees(row.revenueExTaxPaise),
      rupees(row.costPaise),
      rupees(row.grossProfitPaise),
      row.costKnown ? "yes" : "no",
    ]),
    [
      "Total",
      "",
      rupees(report.totalRevenueExTaxPaise),
      rupees(report.totalCostPaise),
      rupees(report.totalGrossProfitPaise),
      "",
    ],
  ];
  return { json: { type: "profit", range, report }, csv: buildCsv(rows) };
}

/** Open drawer session with the given id, across enrolled devices. */
async function findOpenSession(sessionId: string): Promise<CashSession | null> {
  const services = getCounterServices();
  const devices = await services.devices.list();
  for (const device of devices) {
    const session = await services.repo.getOpenCashSession(device.id);
    if (session && session.id === sessionId) return session;
  }
  return null;
}

async function buildCashReport(
  range: IstDateRange,
  sessionId?: string,
  deviceId?: string,
  sinceIso?: string
): Promise<ReportOutput> {
  if (sinceIso && Number.isNaN(Date.parse(sinceIso))) {
    fail("since must be a valid ISO-8601 timestamp.");
  }
  const { repo } = getCounterServices();
  const [sales, notes] = await Promise.all([repo.listSales(), repo.listCreditNotes()]);

  let session: CashSession | null = null;
  if (sessionId) {
    session = await findOpenSession(sessionId);
    if (!session) fail("Cash session not found. Only an open drawer session can be reported.", 404);
  }

  const summary = session
    ? summarizeShift(sales, notes, { openedAt: session.openedAt, closedAt: session.closedAt })
    : summarizeSales(sales, notes, range);
  const expectedCashPaise = session
    ? computeCashSessionTotals({
        openingCashPaise: session.openingCashPaise,
        cashSalesPaise: summary.cashSalesPaise,
        cashRefundsPaise: summary.returnsPaise,
        upiSalesPaise: summary.upiSalesPaise,
      }).expectedCashPaise
    : summary.cashSalesPaise - summary.returnsPaise;
  const countedCashPaise = session?.countedCashPaise ?? null;
  const variancePaise = countedCashPaise === null ? null : countedCashPaise - expectedCashPaise;

  // Closed-session history (oldest first, regardless of adapter ordering).
  // Expected/variance are stored at close time; recompute only when absent.
  const closedRaw = await repo.listClosedCashSessions(deviceId, sinceIso);
  const closedSorted = [...closedRaw].sort((a, b) => {
    const aClosed = Date.parse(a.closedAt ?? a.openedAt);
    const bClosed = Date.parse(b.closedAt ?? b.openedAt);
    if (!Number.isNaN(aClosed) && !Number.isNaN(bClosed) && aClosed !== bClosed) {
      return aClosed - bClosed;
    }
    return Date.parse(a.openedAt) - Date.parse(b.openedAt);
  });
  const closedSessions = closedSorted.map((closed) => {
    let expected = closed.expectedCashPaise;
    if (expected === null) {
      const shift = summarizeShift(sales, notes, { openedAt: closed.openedAt, closedAt: closed.closedAt });
      expected = computeCashSessionTotals({
        openingCashPaise: closed.openingCashPaise,
        cashSalesPaise: shift.cashSalesPaise,
        cashRefundsPaise: shift.returnsPaise,
        upiSalesPaise: shift.upiSalesPaise,
      }).expectedCashPaise;
    }
    return {
      id: closed.id,
      deviceId: closed.deviceId,
      cashierId: closed.cashierId,
      openedAt: closed.openedAt,
      closedAt: closed.closedAt,
      openingCashPaise: closed.openingCashPaise,
      expectedCashPaise: expected,
      countedCashPaise: closed.countedCashPaise,
      variancePaise:
        closed.variancePaise ??
        (closed.countedCashPaise === null ? null : closed.countedCashPaise - expected),
    };
  });

  const rows: CsvCell[][] = [
    ["Metric", "Value"],
    ["Bills", summary.billCount],
    ["Cash sales (INR)", rupees(summary.cashSalesPaise)],
    ["UPI sales (INR)", rupees(summary.upiSalesPaise)],
    ["Refunds (INR)", rupees(summary.returnsPaise)],
    ["Net cash (INR)", rupees(summary.cashSalesPaise - summary.returnsPaise)],
    ["Expected cash (INR)", rupees(expectedCashPaise)],
  ];
  if (session) {
    rows.push(
      ["Session", session.id],
      ["Opening cash (INR)", rupees(session.openingCashPaise)],
      ["Counted cash (INR)", countedCashPaise === null ? "not counted" : rupees(countedCashPaise)],
      ["Variance (INR)", variancePaise === null ? "not counted" : rupees(variancePaise)]
    );
  }
  return {
    json: {
      type: "cash",
      range,
      summary,
      expectedCashPaise,
      session: session
        ? {
            id: session.id,
            deviceId: session.deviceId,
            cashierId: session.cashierId,
            status: session.status,
            openedAt: session.openedAt,
            openingCashPaise: session.openingCashPaise,
            countedCashPaise,
            variancePaise,
          }
        : null,
      closedSessions,
    },
    csv: buildCsv(rows),
  };
}

async function buildValuationReport(): Promise<ReportOutput> {
  const { repo } = getCounterServices();
  const [stock, items] = await Promise.all([repo.listStock(), repo.listItems()]);
  const valuation = valueStock(stock, items);
  const rows: CsvCell[][] = [
    ["Item", "On hand", "Reserved", "Available", "Unit cost (INR)", "Value (INR)", "Cost known"],
    ...valuation.lines.map((line) => [
      line.name,
      line.onHand,
      line.reserved,
      line.available,
      rupees(line.costPaise),
      rupees(line.valuePaise),
      line.costKnown ? "yes" : "no",
    ]),
    ["Total", "", "", valuation.totalAvailableUnits, "", rupees(valuation.totalValuePaise), ""],
  ];
  return { json: { type: "valuation", valuation }, csv: buildCsv(rows) };
}

async function buildExpiryReport(range: IstDateRange, params: URLSearchParams): Promise<ReportOutput> {
  const batches = await getCounterServices().repo.listBatches();
  const asOf = params.get("asOf")?.trim() || range.to || istDayKey(new Date().toISOString());
  try {
    istDayStartUtcMs(asOf);
  } catch {
    fail("asOf must be a valid date (YYYY-MM-DD).");
  }
  const withinRaw = params.get("withinDays")?.trim();
  let withinDays = 30;
  if (withinRaw) {
    withinDays = Number(withinRaw);
    if (!Number.isInteger(withinDays) || withinDays < 0 || withinDays > 3650) {
      fail("withinDays must be an integer between 0 and 3650.");
    }
  }
  const report = expiryReport(batches, { asOf, withinDays });
  const rows: CsvCell[][] = [
    ["Section", "Batch", "Item id", "Expiry date", "Days left", "Remaining qty", "Cost (INR)", "Value (INR)"],
    ...report.expired.map((row) => [
      "Expired",
      row.batchNo,
      row.itemId,
      row.expiryDate,
      row.daysUntilExpiry,
      row.remainingQty,
      rupees(row.costPaise),
      rupees(row.valuePaise),
    ]),
    ...report.expiringSoon.map((row) => [
      "Expiring soon",
      row.batchNo,
      row.itemId,
      row.expiryDate,
      row.daysUntilExpiry,
      row.remainingQty,
      rupees(row.costPaise),
      rupees(row.valuePaise),
    ]),
  ];
  return { json: { type: "expiry", report }, csv: buildCsv(rows) };
}

async function buildAuditReport(range: IstDateRange, params: URLSearchParams): Promise<ReportOutput> {
  const entries = await getCounterServices().repo.listAudit(500);
  const filter = {
    ...range,
    actorId: params.get("actorId")?.trim() || undefined,
    action: params.get("action")?.trim() || undefined,
    entityType: params.get("entityType")?.trim() || undefined,
  };
  const results = searchAudit(entries, filter);
  const rows: CsvCell[][] = [
    ["Time (UTC)", "Actor", "Role", "Action", "Entity type", "Entity id", "Summary", "IP"],
    ...results.map((entry) => [
      entry.createdAt,
      entry.actorId,
      entry.actorRole,
      entry.action,
      entry.entityType,
      entry.entityId,
      entry.summary,
      entry.ipAddress ?? "",
    ]),
  ];
  return { json: { type: "audit", range, filter, entries: results }, csv: buildCsv(rows) };
}

export async function GET(request: Request): Promise<NextResponse> {
  return withCounter(request, "counter:reports", { bucket: "owner-reports", limit: 60 }, async ({ actor }) => {
    const params = new URL(request.url).searchParams;
    const type = params.get("type")?.trim() ?? "";
    if (!isReportType(type)) {
      fail(`Unknown report type. Use one of: ${REPORT_TYPES.join(", ")}.`);
    }
    const format = params.get("format") ?? "json";
    if (format !== "json" && format !== "csv") fail('format must be "json" or "csv".');
    // D-034: CSV downloads are exports and need a recent step-up (password
    // actors); JSON report reads stay available on the hub session alone.
    if (format === "csv") assertStepUp(actor);
    const range = parseDateRange(params);

    let output: ReportOutput;
    switch (type) {
      case "sales":
        output = await buildSalesReport(range);
        break;
      case "gst":
        output = await buildGstReport(range);
        break;
      case "items":
        output = await buildItemsReport(range);
        break;
      case "profit":
        output = await buildProfitReport(range);
        break;
      case "cash": {
        output = await buildCashReport(
          range,
          params.get("sessionId")?.trim() || undefined,
          params.get("deviceId")?.trim() || undefined,
          params.get("since")?.trim() || undefined
        );
        break;
      }
      case "valuation":
        output = await buildValuationReport();
        break;
      case "expiry":
        output = await buildExpiryReport(range, params);
        break;
      case "audit":
        output = await buildAuditReport(range, params);
        break;
      case "sales-register":
        output = await buildSalesRegisterReport(range);
        break;
      case "purchase-register":
        output = await buildPurchaseRegisterReport(range);
        break;
      case "tax-quality":
        output = await buildTaxQualityReport();
        break;
    }

    if (format === "csv") {
      const suffix = [range.from, range.to].filter(Boolean).join("_") || "all";
      return csvResponse(output.csv, `report-${type}-${suffix}.csv`);
    }
    return counterJson(output.json);
  });
}
