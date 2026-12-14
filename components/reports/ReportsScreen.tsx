"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import type { CounterAuditEntry } from "@/lib/inventory/types";
import type {
  DaySalesSummary,
  ExpiryReport,
  GrossProfitReport,
  GstSummary,
  ItemRanking,
  PurchaseRegisterReport,
  SalesRegisterReport,
  SalesSummary,
  StockValuation,
  TaxDataQualityReport,
} from "@/lib/reports";
import { addIstDays, gstPercent, inr, istDateTime, istToday } from "./format";

/* ------------------------------- API shapes ------------------------------- */

interface Session {
  actorId: string;
  role: "owner" | "manager" | "cashier";
  deviceId: string | null;
}

interface CashSessionInfo {
  id: string;
  deviceId: string;
  cashierId: string;
  status: "open" | "closed";
  openedAt: string;
  openingCashPaise: number;
  countedCashPaise: number | null;
  variancePaise: number | null;
}

interface ClosedCashSessionInfo {
  id: string;
  deviceId: string;
  cashierId: string;
  openedAt: string;
  closedAt: string | null;
  openingCashPaise: number;
  expectedCashPaise: number | null;
  countedCashPaise: number | null;
  variancePaise: number | null;
}

interface SalesPayload {
  type: "sales";
  summary: SalesSummary;
  days: DaySalesSummary[];
}
interface GstPayload {
  type: "gst";
  summary: GstSummary;
}
interface ItemsPayload {
  type: "items";
  ranking: ItemRanking;
}
interface ProfitPayload {
  type: "profit";
  report: GrossProfitReport;
}
interface CashPayload {
  type: "cash";
  summary: SalesSummary;
  expectedCashPaise: number;
  session: CashSessionInfo | null;
  closedSessions?: ClosedCashSessionInfo[];
}
interface ValuationPayload {
  type: "valuation";
  valuation: StockValuation;
}
interface ExpiryPayload {
  type: "expiry";
  report: ExpiryReport;
}
interface AuditPayload {
  type: "audit";
  entries: CounterAuditEntry[];
}
interface SalesRegisterPayload {
  type: "sales-register";
  register: SalesRegisterReport;
}
interface PurchaseRegisterPayload {
  type: "purchase-register";
  register: PurchaseRegisterReport;
}
interface TaxQualityPayload {
  type: "tax-quality";
  report: TaxDataQualityReport;
}

type ReportPayload =
  | SalesPayload
  | GstPayload
  | ItemsPayload
  | ProfitPayload
  | CashPayload
  | ValuationPayload
  | ExpiryPayload
  | AuditPayload
  | SalesRegisterPayload
  | PurchaseRegisterPayload
  | TaxQualityPayload;

/* ---------------------------------- Tabs ---------------------------------- */

type Tab =
  | "sales"
  | "gst"
  | "sales-register"
  | "purchase-register"
  | "tax-quality"
  | "items"
  | "profit"
  | "cash"
  | "valuation"
  | "expiry"
  | "audit";

const TABS: Array<{ id: Tab; label: string }> = [
  { id: "sales", label: "Sales" },
  { id: "gst", label: "GST" },
  { id: "sales-register", label: "Sales register" },
  { id: "purchase-register", label: "Purchase register" },
  { id: "tax-quality", label: "Missing tax data" },
  { id: "items", label: "Top / slow items" },
  { id: "profit", label: "Gross profit" },
  { id: "cash", label: "Cash" },
  { id: "valuation", label: "Valuation" },
  { id: "expiry", label: "Expiry" },
  { id: "audit", label: "Audit search" },
];

/**
 * Initial report tab from a URL search string (leading "?" optional). Pure
 * and SSR-safe: missing/invalid `type` values fall back to "sales". Every
 * tab in TABS is accepted, including the register/tax-quality views.
 */
export function reportTypeFromSearch(search: string): Tab {
  const type = new URLSearchParams(search).get("type");
  return TABS.some((entry) => entry.id === type) ? (type as Tab) : "sales";
}

/* ------------------------------ Small pieces ------------------------------ */

function Kpi({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-2xl border border-border bg-surface-elevated p-4">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">{label}</p>
      <p className="mt-1 font-display text-xl font-extrabold">{value}</p>
      {hint ? <p className="mt-1 text-[11px] text-text-muted">{hint}</p> : null}
    </div>
  );
}

function Table({
  head,
  empty,
  children,
}: {
  head: string[];
  empty: boolean;
  children: React.ReactNode;
}) {
  if (empty) {
    return (
      <div className="rounded-2xl border border-border bg-surface-elevated p-6 text-center text-sm text-text-muted">
        No data for this range.
      </div>
    );
  }
  return (
    <div className="overflow-x-auto rounded-2xl border border-border bg-surface-elevated">
      <table className="w-full min-w-[560px] text-left text-xs">
        <thead className="bg-surface-subtle text-[11px] uppercase tracking-wide text-text-muted">
          <tr>
            {head.map((label) => (
              <th key={label} className="whitespace-nowrap px-3 py-2 font-semibold">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">{children}</tbody>
      </table>
    </div>
  );
}

function Note({ children }: { children: React.ReactNode }) {
  return (
    <p className="rounded-xl border border-coral/40 bg-coral/10 px-3 py-2 text-[11px] leading-relaxed text-text">
      {children}
    </p>
  );
}

/* --------------------------------- Views ---------------------------------- */

function SalesView({ payload }: { payload: SalesPayload }) {
  const s = payload.summary;
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi label="Bills" value={String(s.billCount)} />
        <Kpi label="Gross sales" value={inr(s.grossSalesPaise)} />
        <Kpi label="Net sales" value={inr(s.netSalesPaise)} hint={`Returns ${inr(s.returnsPaise)}`} />
        <Kpi label="Average bill" value={inr(s.averageBillPaise)} />
      </div>
      <Table
        head={["Date (IST)", "Bills", "Gross", "Returns", "Net", "Cash", "UPI"]}
        empty={payload.days.length === 0}
      >
        {payload.days.map((day) => (
          <tr key={day.day}>
            <td className="px-3 py-2 font-mono">{day.day}</td>
            <td className="px-3 py-2">{day.summary.billCount}</td>
            <td className="px-3 py-2">{inr(day.summary.grossSalesPaise)}</td>
            <td className="px-3 py-2">{inr(day.summary.returnsPaise)}</td>
            <td className="px-3 py-2 font-semibold">{inr(day.summary.netSalesPaise)}</td>
            <td className="px-3 py-2">{inr(day.summary.cashSalesPaise)}</td>
            <td className="px-3 py-2">{inr(day.summary.upiSalesPaise)}</td>
          </tr>
        ))}
      </Table>
    </div>
  );
}

function GstView({ payload }: { payload: GstPayload }) {
  const { buckets, totals } = payload.summary;
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi label="Taxable value" value={inr(totals.taxablePaise)} />
        <Kpi label="CGST" value={inr(totals.cgstPaise)} />
        <Kpi label="SGST" value={inr(totals.sgstPaise)} />
        <Kpi label="Total tax" value={inr(totals.taxPaise)} />
      </div>
      <Table
        head={["Rate", "Taxable", "CGST", "SGST", "Total tax", "Gross", "Lines"]}
        empty={buckets.length === 0}
      >
        {buckets.map((bucket) => (
          <tr key={bucket.rateBps}>
            <td className="px-3 py-2 font-semibold">{gstPercent(bucket.rateBps)}</td>
            <td className="px-3 py-2">{inr(bucket.taxablePaise)}</td>
            <td className="px-3 py-2">{inr(bucket.cgstPaise)}</td>
            <td className="px-3 py-2">{inr(bucket.sgstPaise)}</td>
            <td className="px-3 py-2">{inr(bucket.taxPaise)}</td>
            <td className="px-3 py-2">{inr(bucket.grossPaise)}</td>
            <td className="px-3 py-2">{bucket.lineCount}</td>
          </tr>
        ))}
        <tr className="bg-surface-subtle font-semibold">
          <td className="px-3 py-2">Total</td>
          <td className="px-3 py-2">{inr(totals.taxablePaise)}</td>
          <td className="px-3 py-2">{inr(totals.cgstPaise)}</td>
          <td className="px-3 py-2">{inr(totals.sgstPaise)}</td>
          <td className="px-3 py-2">{inr(totals.taxPaise)}</td>
          <td className="px-3 py-2">{inr(totals.grossPaise)}</td>
          <td className="px-3 py-2">{totals.lineCount}</td>
        </tr>
      </Table>
      <Note>
        GST figures are computed from finalized bills only (intra-state CGST + SGST). Credit notes carry a
        single tax-inclusive amount and are not netted per rate, so reconcile returns separately. Please
        have your CA review this summary before filing.
      </Note>
    </div>
  );
}

function ItemsView({
  payload,
  rankBy,
  onRankBy,
}: {
  payload: ItemsPayload;
  rankBy: "quantity" | "revenue";
  onRankBy: (mode: "quantity" | "revenue") => void;
}) {
  const top = rankBy === "quantity" ? payload.ranking.topByQuantity : payload.ranking.topByRevenue;
  const slow = rankBy === "quantity" ? payload.ranking.slowByQuantity : payload.ranking.slowByRevenue;
  const topRevenue = payload.ranking.topByRevenue[0]?.revenuePaise ?? 0;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <div className="grid flex-1 gap-3 sm:grid-cols-3">
          <Kpi label="Top seller" value={top[0]?.name ?? "—"} hint={top[0] ? `${top[0].quantity} sold` : undefined} />
          <Kpi label="Top revenue" value={inr(topRevenue)} />
          <Kpi label="Ranked items" value={String(payload.ranking.topByQuantity.length)} />
        </div>
        <div className="flex gap-1 rounded-xl border border-border bg-surface-elevated p-1">
          {(["quantity", "revenue"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => onRankBy(mode)}
              aria-pressed={rankBy === mode}
              className={`inline-flex h-9 items-center rounded-lg px-3 text-xs font-semibold capitalize ${
                rankBy === mode ? "bg-pine text-cream" : "text-text-muted"
              }`}
            >
              By {mode}
            </button>
          ))}
        </div>
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        <div className="space-y-2">
          <h2 className="font-display text-sm font-bold">Fast movers</h2>
          <Table head={["#", "Item", "Qty", "Revenue"]} empty={top.length === 0}>
            {top.map((entry, index) => (
              <tr key={entry.itemId}>
                <td className="px-3 py-2 text-text-muted">{index + 1}</td>
                <td className="px-3 py-2 font-semibold">{entry.name}</td>
                <td className="px-3 py-2">{entry.quantity}</td>
                <td className="px-3 py-2">{inr(entry.revenuePaise)}</td>
              </tr>
            ))}
          </Table>
        </div>
        <div className="space-y-2">
          <h2 className="font-display text-sm font-bold">Slow movers</h2>
          <Table head={["#", "Item", "Qty", "Revenue"]} empty={slow.length === 0}>
            {slow.map((entry, index) => (
              <tr key={entry.itemId}>
                <td className="px-3 py-2 text-text-muted">{index + 1}</td>
                <td className="px-3 py-2 font-semibold">{entry.name}</td>
                <td className="px-3 py-2">{entry.quantity}</td>
                <td className="px-3 py-2">{inr(entry.revenuePaise)}</td>
              </tr>
            ))}
          </Table>
        </div>
      </div>
    </div>
  );
}

function ProfitView({ payload }: { payload: ProfitPayload }) {
  const report = payload.report;
  const margin =
    report.totalRevenueExTaxPaise > 0
      ? `${((report.totalGrossProfitPaise / report.totalRevenueExTaxPaise) * 100).toFixed(1)}%`
      : "—";
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi label="Revenue ex-tax" value={inr(report.totalRevenueExTaxPaise)} />
        <Kpi label="Cost" value={inr(report.totalCostPaise)} />
        <Kpi label="Gross profit" value={inr(report.totalGrossProfitPaise)} />
        <Kpi label="Margin" value={margin} />
      </div>
      <Table
        head={["Item", "Qty sold", "Revenue ex-tax", "Cost", "Gross profit", "Cost known"]}
        empty={report.items.length === 0}
      >
        {report.items.map((row) => (
          <tr key={row.itemId}>
            <td className="px-3 py-2 font-semibold">{row.name}</td>
            <td className="px-3 py-2">{row.quantitySold}</td>
            <td className="px-3 py-2">{inr(row.revenueExTaxPaise)}</td>
            <td className="px-3 py-2">{inr(row.costPaise)}</td>
            <td className="px-3 py-2 font-semibold">{inr(row.grossProfitPaise)}</td>
            <td className="px-3 py-2">
              {row.costKnown ? (
                <span className="text-text-muted">yes</span>
              ) : (
                <span className="font-semibold text-coral">missing cost</span>
              )}
            </td>
          </tr>
        ))}
      </Table>
      <Note>
        Gross profit = taxable revenue − (item cost × quantity). It excludes bill round-off and credit
        notes, and it is the trading margin before expenses, not net profit.
      </Note>
    </div>
  );
}

/** Signed variance: +₹… excess, −₹… short, ₹0.00 balanced, — when unknown. */
function signedInr(paise: number | null): string {
  if (paise === null) return "—";
  if (paise === 0) return inr(0);
  return `${paise > 0 ? "+" : "−"}${inr(Math.abs(paise))}`;
}

function CashView({ payload }: { payload: CashPayload }) {
  const s = payload.summary;
  const closedSessions = payload.closedSessions ?? [];
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi label="Cash sales" value={inr(s.cashSalesPaise)} />
        <Kpi label="UPI sales" value={inr(s.upiSalesPaise)} />
        <Kpi label="Refunds" value={inr(s.returnsPaise)} />
        <Kpi label="Expected cash" value={inr(payload.expectedCashPaise)} />
      </div>
      <Table head={["Metric", "Value"]} empty={false}>
        <tr>
          <td className="px-3 py-2">Bills</td>
          <td className="px-3 py-2">{s.billCount}</td>
        </tr>
        <tr>
          <td className="px-3 py-2">Cash sales</td>
          <td className="px-3 py-2">{inr(s.cashSalesPaise)}</td>
        </tr>
        <tr>
          <td className="px-3 py-2">UPI sales</td>
          <td className="px-3 py-2">{inr(s.upiSalesPaise)}</td>
        </tr>
        <tr>
          <td className="px-3 py-2">Refunds</td>
          <td className="px-3 py-2">{inr(s.returnsPaise)}</td>
        </tr>
        <tr className="bg-surface-subtle font-semibold">
          <td className="px-3 py-2">Expected cash</td>
          <td className="px-3 py-2">{inr(payload.expectedCashPaise)}</td>
        </tr>
      </Table>
      {payload.session ? (
        <div className="rounded-2xl border border-border bg-surface-elevated p-4 text-xs">
          <h2 className="font-display text-sm font-bold">Drawer session</h2>
          <p className="mt-1 font-mono text-text-muted">{payload.session.id}</p>
          <p className="mt-1">Opened {istDateTime(payload.session.openedAt)} · opening cash {inr(payload.session.openingCashPaise)}</p>
          <p className="mt-1">
            Counted: {payload.session.countedCashPaise === null ? "not counted yet" : inr(payload.session.countedCashPaise)} ·
            variance: {payload.session.variancePaise === null ? "—" : inr(payload.session.variancePaise)}
          </p>
        </div>
      ) : (
        <p className="text-[11px] text-text-muted">
          No drawer session selected. Paste an open session id above to reconcile a shift; closed sessions
          are listed below.
        </p>
      )}
      <section aria-label="Closed cash sessions" className="space-y-2">
        <h2 className="font-display text-sm font-bold">Closed cash sessions</h2>
        {closedSessions.length === 0 ? (
          <p className="rounded-2xl border border-border bg-surface-elevated p-4 text-sm text-text-muted">
            No closed cash sessions yet.
          </p>
        ) : (
          <div className="space-y-2">
            {closedSessions.map((closed) => (
              <article key={closed.id} className="rounded-2xl border border-border bg-surface-elevated p-3 text-xs">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="font-semibold">
                    {istDateTime(closed.closedAt ?? closed.openedAt)}{" "}
                    <span className="font-normal text-text-muted">(closed)</span>
                  </p>
                  <p
                    className={`font-mono font-bold ${
                      closed.variancePaise === null
                        ? "text-text-muted"
                        : closed.variancePaise < 0
                          ? "text-coral"
                          : "text-pine"
                    }`}
                  >
                    variance {signedInr(closed.variancePaise)}
                  </p>
                </div>
                <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-4">
                  <div>
                    <dt className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">Opening</dt>
                    <dd className="mt-0.5 font-semibold">{inr(closed.openingCashPaise)}</dd>
                  </div>
                  <div>
                    <dt className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">Expected</dt>
                    <dd className="mt-0.5 font-semibold">
                      {closed.expectedCashPaise === null ? "—" : inr(closed.expectedCashPaise)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">Counted</dt>
                    <dd className="mt-0.5 font-semibold">
                      {closed.countedCashPaise === null ? "not counted" : inr(closed.countedCashPaise)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">Cashier</dt>
                    <dd className="mt-0.5 font-mono font-semibold" title={closed.cashierId}>
                      {closed.cashierId.slice(0, 8)}
                    </dd>
                  </div>
                </dl>
                <p className="mt-2 text-text-muted">Opened {istDateTime(closed.openedAt)}</p>
              </article>
            ))}
          </div>
        )}
      </section>
      <Note>
        Refunds are treated as cash paid out of the drawer (the credit-note contract has no refund payment
        mode). UPI collections never enter the cash drawer.
      </Note>
    </div>
  );
}

function ValuationView({ payload }: { payload: ValuationPayload }) {
  const v = payload.valuation;
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-3">
        <Kpi label="Stock value" value={inr(v.totalValuePaise)} />
        <Kpi label="Available units" value={String(v.totalAvailableUnits)} />
        <Kpi label="Items valued" value={String(v.lines.length)} />
      </div>
      <Table
        head={["Item", "On hand", "Reserved", "Available", "Unit cost", "Value"]}
        empty={v.lines.length === 0}
      >
        {v.lines.map((line) => (
          <tr key={line.itemId}>
            <td className="px-3 py-2 font-semibold">{line.name}</td>
            <td className="px-3 py-2">{line.onHand}</td>
            <td className="px-3 py-2">{line.reserved}</td>
            <td className="px-3 py-2">{line.available}</td>
            <td className="px-3 py-2">{inr(line.costPaise)}</td>
            <td className="px-3 py-2 font-semibold">{inr(line.valuePaise)}</td>
          </tr>
        ))}
      </Table>
    </div>
  );
}

function ExpiryView({ payload }: { payload: ExpiryPayload }) {
  const report = payload.report;
  const rows = [
    ...report.expired.map((row) => ({ ...row, section: "expired" as const })),
    ...report.expiringSoon.map((row) => ({ ...row, section: "soon" as const })),
  ];
  const valueAtRisk = rows.reduce((sum, row) => sum + row.valuePaise, 0);
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-3">
        <Kpi label="Expired batches" value={String(report.expired.length)} />
        <Kpi label={`Expiring in ${report.withinDays} days`} value={String(report.expiringSoon.length)} />
        <Kpi label="Value at risk" value={inr(valueAtRisk)} />
      </div>
      <Table
        head={["Status", "Batch", "Item", "Expiry", "Days left", "Qty", "Value"]}
        empty={rows.length === 0}
      >
        {rows.map((row) => (
          <tr key={row.batchId}>
            <td className="px-3 py-2">
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                  row.section === "expired" ? "bg-coral/15 text-coral" : "bg-mint/25 text-pine"
                }`}
              >
                {row.section === "expired" ? "expired" : "soon"}
              </span>
            </td>
            <td className="px-3 py-2 font-mono">{row.batchNo}</td>
            <td className="px-3 py-2 font-mono text-text-muted">{row.itemId.slice(0, 8)}</td>
            <td className="px-3 py-2">{row.expiryDate}</td>
            <td className="px-3 py-2">{row.daysUntilExpiry}</td>
            <td className="px-3 py-2">{row.remainingQty}</td>
            <td className="px-3 py-2">{inr(row.valuePaise)}</td>
          </tr>
        ))}
      </Table>
      <p className="text-[11px] text-text-muted">
        As of {report.asOf}. Only batches with remaining stock are listed.
      </p>
    </div>
  );
}

function AuditView({ payload }: { payload: AuditPayload }) {
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-3">
        <Kpi label="Matching entries" value={String(payload.entries.length)} />
        <Kpi label="Latest action" value={payload.entries[0]?.action ?? "—"} />
        <Kpi label="Latest actor" value={payload.entries[0]?.actorId ?? "—"} />
      </div>
      <Table
        head={["Time (IST)", "Actor", "Role", "Action", "Entity", "Summary"]}
        empty={payload.entries.length === 0}
      >
        {payload.entries.map((entry) => (
          <tr key={entry.id}>
            <td className="whitespace-nowrap px-3 py-2">{istDateTime(entry.createdAt)}</td>
            <td className="px-3 py-2 font-mono text-text-muted">{entry.actorId}</td>
            <td className="px-3 py-2 capitalize">{entry.actorRole}</td>
            <td className="px-3 py-2 font-semibold">{entry.action}</td>
            <td className="px-3 py-2">
              {entry.entityType}
              <span className="ml-1 font-mono text-text-muted">{entry.entityId.slice(0, 8)}</span>
            </td>
            <td className="px-3 py-2">{entry.summary}</td>
          </tr>
        ))}
      </Table>
    </div>
  );
}

function SalesRegisterView({ payload }: { payload: SalesRegisterPayload }) {
  const { rows, totals } = payload.register;
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi label="Finalized invoices" value={String(totals.finalizedInvoiceCount)} hint={`${totals.voidedInvoiceCount} voided (excluded from totals)`} />
        <Kpi label="Taxable value" value={inr(totals.taxablePaise)} />
        <Kpi label="CGST + SGST" value={inr(totals.cgstPaise + totals.sgstPaise)} />
        <Kpi label="Invoice total" value={inr(totals.totalPaise)} />
      </div>
      <Table
        head={["Invoice", "Date & time (IST)", "Customer", "Lines", "Taxable", "CGST", "SGST", "Total", "Payment", "Status"]}
        empty={rows.length === 0}
      >
        {rows.map((row) => (
          <tr key={row.saleId} className={row.status === "voided" ? "text-text-muted line-through" : undefined}>
            <td className="px-3 py-2 font-mono font-semibold">{row.invoiceNumber}</td>
            <td className="whitespace-nowrap px-3 py-2">{row.dateTimeIst}</td>
            <td className="px-3 py-2">{row.customerName ?? "—"}</td>
            <td className="px-3 py-2">{row.lineCount}</td>
            <td className="px-3 py-2">{inr(row.taxablePaise)}</td>
            <td className="px-3 py-2">{inr(row.cgstPaise)}</td>
            <td className="px-3 py-2">{inr(row.sgstPaise)}</td>
            <td className="px-3 py-2 font-semibold">{inr(row.totalPaise)}</td>
            <td className="px-3 py-2 capitalize">{row.paymentMode === "upi_manual" ? "UPI (manual)" : row.paymentMode}</td>
            <td className="px-3 py-2 font-semibold">{row.status}</td>
          </tr>
        ))}
      </Table>
      <Note>
        Sales register — for accountant review before filing. Voided invoices are listed for serial
        continuity but excluded from the totals. Credit notes are not netted here (no per-rate GST
        split); reconcile returns with the sales/GST summaries.
      </Note>
    </div>
  );
}

function PurchaseRegisterView({ payload }: { payload: PurchaseRegisterPayload }) {
  const { rows, totals } = payload.register;
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi label="Purchase orders" value={String(totals.purchaseOrderCount)} />
        <Kpi label="Lines" value={String(totals.rowCount)} hint={`${totals.unknownCostRowCount} with cost not recorded`} />
        <Kpi label="Total quantity" value={String(totals.totalQuantity)} />
        <Kpi label="Total amount" value={inr(totals.totalAmountPaise)} />
      </div>
      <Table
        head={["Date (IST)", "Supplier", "PO number", "Item", "Qty", "Unit cost", "Amount", "Source"]}
        empty={rows.length === 0}
      >
        {rows.map((row, index) => (
          <tr key={`${row.poId ?? row.refId}-${row.itemId}-${index}`}>
            <td className="px-3 py-2 font-mono">{row.dateIst}</td>
            <td className="px-3 py-2 font-semibold">{row.supplierName}</td>
            <td className="px-3 py-2 font-mono">{row.poNumber || "—"}</td>
            <td className="px-3 py-2">{row.itemName}</td>
            <td className="px-3 py-2">{row.quantity}</td>
            <td className="px-3 py-2">{row.unitCostPaise === null ? "not recorded" : inr(row.unitCostPaise)}</td>
            <td className="px-3 py-2 font-semibold">{inr(row.amountPaise)}</td>
            <td className="px-3 py-2">{row.source === "purchase_order" ? "Purchase order" : "Goods received"}</td>
          </tr>
        ))}
      </Table>
      <Note>
        Purchase register — for accountant review. Draft and cancelled purchase orders are excluded;
        manual goods receipts without a purchase order appear as &ldquo;Goods received&rdquo;. Rows with
        no recorded cost show &ldquo;not recorded&rdquo; instead of an invented value.
      </Note>
    </div>
  );
}

function TaxQualityView({ payload }: { payload: TaxQualityPayload }) {
  const report = payload.report;
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-3">
        <Kpi label="Items needing tax review" value={String(report.flaggedCount)} />
        <Kpi label="Items checked" value={String(report.totalItems)} />
        <Kpi label="Complete" value={String(report.completeCount)} />
      </div>
      <Table
        head={["Item", "HSN", "GST rate", "Cost", "Active", "Issues"]}
        empty={report.items.length === 0}
      >
        {report.items.map((row) => (
          <tr key={row.itemId}>
            <td className="px-3 py-2 font-semibold">{row.name}</td>
            <td className="px-3 py-2 font-mono">{row.hsn || "—"}</td>
            <td className="px-3 py-2">{row.gstRateBps === null ? "—" : gstPercent(row.gstRateBps)}</td>
            <td className="px-3 py-2">{row.costPaise === null ? "—" : inr(row.costPaise)}</td>
            <td className="px-3 py-2">{row.isActive ? "yes" : "no"}</td>
            <td className="px-3 py-2">
              {row.issues.map((issue) => (
                <span key={issue} className="mr-1 inline-block rounded-full bg-coral/15 px-2 py-0.5 text-[10px] font-bold text-coral">
                  {issue.replaceAll("_", " ")}
                </span>
              ))}
            </td>
          </tr>
        ))}
      </Table>
      <Note>
        Missing tax data — for accountant review. Nothing here is guessed: fill the HSN / GST rate /
        cost in the item master. A 0% rate with zero cost is flagged because it matches the catalogue
        placeholder exactly; a reviewed exempt item with a recorded cost is not flagged.
      </Note>
    </div>
  );
}

/* --------------------------------- Screen --------------------------------- */

export function ReportsScreen() {
  const [session, setSession] = useState<Session | null | "loading">("loading");
  // Deep link (?type=gst etc.): the server parent may SSR this client
  // screen, so guard `window` and fall back to the sales default.
  const [tab, setTab] = useState<Tab>(() =>
    reportTypeFromSearch(typeof window === "undefined" ? "" : window.location.search)
  );
  const [from, setFrom] = useState(() => addIstDays(istToday(), -29));
  const [to, setTo] = useState(() => istToday());
  const [actorFilter, setActorFilter] = useState("");
  const [actionFilter, setActionFilter] = useState("");
  const [entityFilter, setEntityFilter] = useState("");
  const [sessionId, setSessionId] = useState("");
  const [withinDays, setWithinDays] = useState("30");
  const [rankBy, setRankBy] = useState<"quantity" | "revenue">("quantity");
  const [report, setReport] = useState<ReportPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadSession = useCallback(async () => {
    try {
      const res = await fetch("/api/counter/session");
      if (res.status === 401) {
        setSession(null);
        return;
      }
      const body = (await res.json()) as { actorId: string; role: Session["role"]; deviceId: string | null };
      setSession({ actorId: body.actorId, role: body.role, deviceId: body.deviceId });
    } catch {
      setSession(null);
    }
  }, []);

  useEffect(() => {
    const id = window.setTimeout(() => void loadSession(), 0);
    return () => window.clearTimeout(id);
  }, [loadSession]);

  const params = useMemo(() => {
    const p = new URLSearchParams({ type: tab, from, to });
    if (tab === "audit") {
      if (actorFilter.trim()) p.set("actorId", actorFilter.trim());
      if (actionFilter.trim()) p.set("action", actionFilter.trim());
      if (entityFilter.trim()) p.set("entityType", entityFilter.trim());
    }
    if (tab === "expiry") {
      p.set("asOf", to);
      if (withinDays.trim()) p.set("withinDays", withinDays.trim());
    }
    if (tab === "cash" && sessionId.trim()) p.set("sessionId", sessionId.trim());
    return p.toString();
  }, [tab, from, to, actorFilter, actionFilter, entityFilter, sessionId, withinDays]);

  const csvUrl = `/api/counter/owner/reports?${params}&format=csv`;

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/counter/owner/reports?${params}`);
      const body = (await res.json().catch(() => null)) as
        | (ReportPayload & { error?: string })
        | { error?: string }
        | null;
      if (!res.ok) throw new Error(body?.error ?? `Failed (${res.status})`);
      setReport(body as ReportPayload);
    } catch (err) {
      setReport(null);
      setError(err instanceof Error ? err.message : "Could not load the report.");
    } finally {
      setLoading(false);
    }
  }, [params]);

  useEffect(() => {
    if (session === null || session === "loading") return;
    const id = window.setTimeout(() => void load(), 200);
    return () => window.clearTimeout(id);
  }, [session, load]);

  if (session === "loading") {
    return <div className="flex min-h-dvh items-center justify-center text-sm text-text-muted">Loading…</div>;
  }
  if (session === null) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-4 px-6 text-center">
        <h1 className="font-display text-2xl font-extrabold text-text">Reports</h1>
        <p className="text-sm text-text-muted">
          Sign in first: use the owner admin login, or a manager PIN at{" "}
          <a className="font-semibold underline" href="/counter">
            /counter
          </a>
          .
        </p>
      </main>
    );
  }

  const inputClass = "h-11 rounded-xl border border-border bg-surface px-3 text-sm";

  return (
    <div className="min-h-dvh bg-surface text-text">
      <header className="border-b border-border bg-surface-elevated px-4 py-3">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <h1 className="font-display text-lg font-extrabold">Reports</h1>
            <span className="rounded-full bg-surface-subtle px-2.5 py-1 text-[11px] font-semibold capitalize">
              {session.role}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <a
              href="/inventory"
              className="inline-flex h-11 items-center rounded-xl border border-border px-4 text-xs font-semibold"
            >
              Inventory
            </a>
            <a
              href="/counter"
              className="inline-flex h-11 items-center rounded-xl border border-border px-4 text-xs font-semibold"
            >
              Counter
            </a>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-4 p-4">
        <section className="rounded-2xl border border-border bg-surface-elevated p-4">
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1 text-[11px] font-semibold uppercase tracking-wide text-text-muted">
              From
              <input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} className={inputClass} />
            </label>
            <label className="flex flex-col gap-1 text-[11px] font-semibold uppercase tracking-wide text-text-muted">
              To
              <input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} className={inputClass} />
            </label>
            <div className="flex gap-1">
              {[
                { label: "Today", days: 0 },
                { label: "7 days", days: 6 },
                { label: "30 days", days: 29 },
              ].map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => {
                    const end = istToday();
                    setTo(end);
                    setFrom(addIstDays(end, -preset.days));
                  }}
                  className="inline-flex h-11 items-center rounded-xl border border-border px-3 text-xs font-semibold"
                >
                  {preset.label}
                </button>
              ))}
            </div>
            <a
              href={csvUrl}
              download
              className="ml-auto inline-flex h-11 items-center rounded-xl bg-pine px-4 text-xs font-bold text-cream"
            >
              Download CSV
            </a>
          </div>
          {tab === "expiry" ? (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <label className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">Within days</label>
              <input
                value={withinDays}
                onChange={(e) => setWithinDays(e.target.value)}
                inputMode="numeric"
                className={`${inputClass} w-24`}
              />
            </div>
          ) : null}
          {tab === "cash" ? (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <label className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">Drawer session id</label>
              <input
                value={sessionId}
                onChange={(e) => setSessionId(e.target.value)}
                placeholder="Optional: open session id"
                className={`${inputClass} w-full max-w-md font-mono`}
              />
            </div>
          ) : null}
        </section>

        <nav className="flex gap-1 overflow-x-auto rounded-2xl border border-border bg-surface-elevated p-1" aria-label="Report sections">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              aria-pressed={tab === t.id}
              className={`inline-flex h-11 shrink-0 items-center rounded-xl px-4 text-xs font-semibold ${
                tab === t.id ? "bg-pine text-cream" : "text-text-muted"
              }`}
            >
              {t.label}
            </button>
          ))}
        </nav>

        {tab === "audit" ? (
          <section className="grid gap-2 rounded-2xl border border-border bg-surface-elevated p-4 sm:grid-cols-3">
            <input
              value={actorFilter}
              onChange={(e) => setActorFilter(e.target.value)}
              placeholder="Actor id"
              className={inputClass}
            />
            <input
              value={actionFilter}
              onChange={(e) => setActionFilter(e.target.value)}
              placeholder="Action (e.g. SALE_COMPLETED)"
              className={inputClass}
            />
            <input
              value={entityFilter}
              onChange={(e) => setEntityFilter(e.target.value)}
              placeholder="Entity type (e.g. sale)"
              className={inputClass}
            />
          </section>
        ) : null}

        {error ? (
          <p role="alert" className="rounded-xl border border-coral/50 bg-coral/10 px-3 py-2 text-xs font-semibold">
            {error}
          </p>
        ) : null}

        {loading ? (
          <p className="text-sm text-text-muted">Loading report…</p>
        ) : report ? (
          <>
            {report.type === "sales" ? <SalesView payload={report} /> : null}
            {report.type === "gst" ? <GstView payload={report} /> : null}
            {report.type === "items" ? (
              <ItemsView payload={report} rankBy={rankBy} onRankBy={setRankBy} />
            ) : null}
            {report.type === "profit" ? <ProfitView payload={report} /> : null}
            {report.type === "cash" ? <CashView payload={report} /> : null}
            {report.type === "valuation" ? <ValuationView payload={report} /> : null}
            {report.type === "expiry" ? <ExpiryView payload={report} /> : null}
            {report.type === "audit" ? <AuditView payload={report} /> : null}
            {report.type === "sales-register" ? <SalesRegisterView payload={report} /> : null}
            {report.type === "purchase-register" ? <PurchaseRegisterView payload={report} /> : null}
            {report.type === "tax-quality" ? <TaxQualityView payload={report} /> : null}
          </>
        ) : null}
      </main>
    </div>
  );
}
