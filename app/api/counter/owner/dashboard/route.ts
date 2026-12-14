/**
 * Owner dashboard: GET /api/counter/owner/dashboard?days=7|30
 *
 * Defaults to 7 days, accepts any integer 1..90 (IST business days ending
 * today). Permission: counter:reports (owner/manager; cashiers get 403).
 *
 * Real data only, aggregated with the pure helpers in lib/reports over
 * InventoryRepository reads. Anything unavailable is 0/null plus an entry
 * in `notes` — no number is ever invented:
 *  - cash expected is the open drawer session(s) expected total, or null
 *    when no session is open;
 *  - near-expiry counts come from listBatches() only when MEDICINE_MODULE
 *    is on, otherwise 0 with a note;
 *  - the automation suggestion count is computed (cheaply, via the same
 *    buy-list builder as the reorder screen) only when AUTOMATION_ENABLED
 *    is on, otherwise null with a note;
 *  - failed notifications are not exposed by the repository, so recent
 *    failures are the newest counter audit entries whose summary or
 *    action contains FAILED.
 */

import { NextResponse } from "next/server";
import { computeCashSessionTotals } from "@/lib/billing/cash-session";
import { getCounterServices } from "@/lib/inventory/services";
import { flags } from "@/lib/inventory/flags";
import { InventoryError } from "@/lib/inventory/types";
import {
  addIstDays,
  expiryReport,
  istDayKey,
  rankItems,
  summarizeSales,
  summarizeSalesByIstDay,
  summarizeShift,
  valueStock,
  type ExpiryRow,
  type SalesSummary,
} from "@/lib/reports";
import { buildBuyList } from "@/lib/suppliers/buy-list";
import { counterJson, withCounter } from "../../_shared";

export const dynamic = "force-dynamic";

function parseDays(params: URLSearchParams): number {
  const raw = params.get("days");
  if (raw === null || raw.trim() === "") return 7;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > 90) {
    throw new InventoryError("VALIDATION_ERROR", 400, "days must be a whole number between 1 and 90.");
  }
  return value;
}

const ZERO_SUMMARY: SalesSummary = {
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

interface ExpiryAlert extends ExpiryRow {
  name: string;
  status: "expired" | "expiring_soon";
}

export async function GET(request: Request): Promise<NextResponse> {
  return withCounter(request, "counter:reports", { bucket: "owner-dashboard", limit: 60 }, async () => {
    const days = parseDays(new URL(request.url).searchParams);
    const services = getCounterServices();
    const repo = services.repo;

    const nowIso = new Date().toISOString();
    const today = istDayKey(nowIso);
    const from = addIstDays(today, -(days - 1));
    const range = { from, to: today };
    const todayRange = { from: today, to: today };

    const [sales, creditNotes, items, stock, suppliers, devices, auditEntries] = await Promise.all([
      repo.listSales(),
      repo.listCreditNotes(),
      repo.listItems(),
      repo.listStock(),
      repo.listSuppliers(),
      services.devices.list(),
      repo.listAudit(500),
    ]);

    const notes: string[] = [];

    /* ------------------------------- sales ------------------------------- */
    const todaySales = summarizeSales(sales, creditNotes, todayRange);
    const rangeSales = summarizeSales(sales, creditNotes, range);
    const sparseByDay = new Map(
      summarizeSalesByIstDay(sales, creditNotes, range).map((entry) => [entry.day, entry.summary]),
    );
    const salesByDay = Array.from({ length: days }, (_, index) => {
      const day = addIstDays(from, index);
      const summary = sparseByDay.get(day) ?? ZERO_SUMMARY;
      return {
        day,
        billCount: summary.billCount,
        grossSalesPaise: summary.grossSalesPaise,
        returnsPaise: summary.returnsPaise,
        netSalesPaise: summary.netSalesPaise,
      };
    });
    if (rangeSales.billCount === 0) {
      notes.push(`No finalized counter sales in the last ${days} day(s); sales figures are real zeroes.`);
    }

    const ranking = rankItems(sales, { range, limit: 5, items });

    /* ------------------------------- stock ------------------------------- */
    const valuation = valueStock(stock, items);
    const stockByItem = new Map(stock.map((level) => [level.itemId, level]));
    const itemById = new Map(items.map((item) => [item.id, item]));
    const lowStockAll = items
      .filter((item) => item.isActive)
      .map((item) => {
        const level = stockByItem.get(item.id);
        return {
          itemId: item.id,
          name: item.name,
          available: level?.available ?? 0,
          reorderLevel: item.reorderLevel,
          unverified: level?.unverified ?? true,
        };
      })
      .filter((row) => row.available <= row.reorderLevel)
      .sort((a, b) => a.available - b.available || a.name.localeCompare(b.name));

    /* -------- held bills + open cash sessions, per enrolled device -------- */
    const perDevice = await Promise.all(
      devices.map(async (device) => {
        const [held, session] = await Promise.all([
          repo.listHeldBills(device.id),
          repo.getOpenCashSession(device.id),
        ]);
        return { deviceId: device.id, heldCount: held.length, session };
      }),
    );
    if (devices.length === 0) {
      notes.push(
        "No counter devices are enrolled, so held bills and open cash sessions could not be counted (shown as 0 / none).",
      );
    }
    const heldOpenCount = perDevice.reduce((sum, entry) => sum + entry.heldCount, 0);

    const openSessions = perDevice
      .map((entry) => entry.session)
      .filter((session) => session !== null)
      .map((session) => {
        const summary = summarizeShift(sales, creditNotes, {
          openedAt: session.openedAt,
          closedAt: session.closedAt,
        });
        const totals = computeCashSessionTotals({
          openingCashPaise: session.openingCashPaise,
          cashSalesPaise: summary.cashSalesPaise,
          cashRefundsPaise: summary.returnsPaise,
          upiSalesPaise: summary.upiSalesPaise,
        });
        return {
          id: session.id,
          deviceId: session.deviceId,
          cashierId: session.cashierId,
          openedAt: session.openedAt,
          openingCashPaise: session.openingCashPaise,
          cashSalesPaise: summary.cashSalesPaise,
          upiSalesPaise: summary.upiSalesPaise,
          cashRefundsPaise: summary.returnsPaise,
          expectedCashPaise: totals.expectedCashPaise,
        };
      });
    const expectedCashPaise =
      openSessions.length > 0 ? openSessions.reduce((sum, session) => sum + session.expectedCashPaise, 0) : null;
    if (openSessions.length === 0 && devices.length > 0) {
      notes.push("No open cash session on any enrolled device, so expected cash is null rather than zero.");
    }

    const ordersToday = {
      billsToday: todaySales.billCount,
      heldOpenCount,
      total: todaySales.billCount + heldOpenCount,
    };

    /* ------------------------------- expiry ------------------------------ */
    const medicineModule = flags.medicineModule;
    let expiredCount = 0;
    let expiringSoonCount = 0;
    let expiryAlerts: ExpiryAlert[] = [];
    if (medicineModule) {
      const batches = await repo.listBatches();
      const report = expiryReport(batches, { asOf: today, withinDays: 30 });
      expiredCount = report.expired.length;
      expiringSoonCount = report.expiringSoon.length;
      expiryAlerts = [...report.expired, ...report.expiringSoon]
        .sort((a, b) => a.daysUntilExpiry - b.daysUntilExpiry || a.batchNo.localeCompare(b.batchNo))
        .slice(0, 10)
        .map((row) => ({
          ...row,
          name: itemById.get(row.itemId)?.name ?? "(unknown item)",
          status: row.daysUntilExpiry < 0 ? ("expired" as const) : ("expiring_soon" as const),
        }));
    } else {
      notes.push(
        "Medicine module is off (MEDICINE_MODULE is not true), so expiry counts are shown as 0 and no batches were checked.",
      );
    }
    const nearExpiryCount = expiredCount + expiringSoonCount;

    /* ----------------------------- automation ----------------------------- */
    const automationEnabled = flags.automationEnabled;
    let suggestionsCount: number | null = null;
    let criticalCount: number | null = null;
    let highCount: number | null = null;
    let estimatedCostPaise: number | null = null;
    let topSuggestions: Array<{
      itemId: string;
      name: string;
      urgency: string;
      suggestedQty: number;
      estimatedCostPaise: number;
      daysLeft: number | null;
    }> = [];
    if (automationEnabled) {
      try {
        const buyList = buildBuyList({
          items: items.filter((item) => item.isActive),
          stockByItem,
          sales,
          suppliers,
        });
        suggestionsCount = buyList.rows.length;
        criticalCount = buyList.rows.filter((row) => row.urgency === "critical").length;
        highCount = buyList.rows.filter((row) => row.urgency === "high").length;
        estimatedCostPaise = buyList.rows.reduce((sum, row) => sum + row.estimatedCostPaise, 0);
        topSuggestions = buyList.rows.slice(0, 3).map((row) => ({
          itemId: row.itemId,
          name: row.name,
          urgency: row.urgency,
          suggestedQty: row.suggestedQty,
          estimatedCostPaise: row.estimatedCostPaise,
          daysLeft: row.daysLeft,
        }));
      } catch {
        notes.push("Automation suggestions could not be computed; the count is null rather than an invented number.");
      }
    } else {
      notes.push(
        "Automation is off (AUTOMATION_ENABLED is not true), so the reorder suggestion count was not computed (null).",
      );
    }

    /* --------------------------- audit failures --------------------------- */
    const recentAuditFailures = auditEntries
      .filter(
        (entry) =>
          entry.summary.toUpperCase().includes("FAILED") || entry.action.toUpperCase().includes("FAILED"),
      )
      .slice(0, 5)
      .map((entry) => ({
        id: entry.id,
        createdAt: entry.createdAt,
        action: entry.action,
        summary: entry.summary,
        actorId: entry.actorId,
        entityType: entry.entityType,
        entityId: entry.entityId,
      }));
    notes.push(
      "Failed notifications are not exposed by the inventory repository; recent failures show counter audit entries whose summary or action contains FAILED.",
    );

    return counterJson({
      days,
      range,
      today,
      generatedAt: nowIso,
      todaySales,
      rangeSales,
      salesByDay,
      ordersToday,
      ordersTodayCount: ordersToday.total,
      heldOpenCount,
      stock: {
        valuePaise: valuation.totalValuePaise,
        totalAvailableUnits: valuation.totalAvailableUnits,
        lowStockCount: lowStockAll.length,
        lowStockItems: lowStockAll.slice(0, 10),
      },
      stockValuePaise: valuation.totalValuePaise,
      lowStockCount: lowStockAll.length,
      cash: {
        expectedCashPaise,
        hasOpenSession: openSessions.length > 0,
        openSessions,
      },
      expectedCashTodayPaise: expectedCashPaise,
      topItems: ranking.topByQuantity,
      slowItems: ranking.slowByQuantity,
      expiry: {
        medicineModule,
        expiredCount,
        expiringSoonCount,
        nearExpiryCount,
        alerts: expiryAlerts,
      },
      nearExpiryCount,
      automation: {
        enabled: automationEnabled,
        suggestionsCount,
        criticalCount,
        highCount,
        estimatedCostPaise,
        topSuggestions,
      },
      recentAuditFailures,
      notes,
    });
  });
}
