"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { formatPaise } from "@/lib/money";
import { barHeights, dayAxisLabel, maxBarValue } from "./chart";
import type { DashboardData } from "./types";

interface Session {
  actorId: string;
  role: "owner" | "manager" | "cashier";
  deviceId: string | null;
}

const panelClass = "rounded-2xl border border-line bg-surface p-4";
const linkClass =
  "inline-flex min-h-11 items-center rounded-xl border border-line bg-surface px-4 text-sm font-medium text-text hover:border-accent/60";

function KpiCard({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint: string;
}) {
  return (
    <div className="rounded-2xl border border-line bg-surface p-3.5 sm:p-4">
      <p className="text-[11px] font-medium text-muted">{label}</p>
      <p className="mt-1 font-mono text-lg font-semibold tracking-tight text-text sm:text-xl">{value}</p>
      <p className="mt-0.5 truncate text-[11px] text-muted">{hint}</p>
    </div>
  );
}

function ItemRankList({
  title,
  emptyText,
  rows,
}: {
  title: string;
  emptyText: string;
  rows: DashboardData["topItems"];
}) {
  return (
    <section className={panelClass} aria-label={title}>
      <h2 className="font-display text-sm font-semibold text-text sm:text-base">{title}</h2>
      {rows.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted">{emptyText}</p>
      ) : (
        <ol className="mt-3 flex flex-col gap-2">
          {rows.map((row, index) => (
            <li
              key={row.itemId}
              className="flex items-center gap-2 rounded-lg border border-line bg-surface2/50 px-2.5 py-2 text-xs sm:text-[13px]"
            >
              <span className="grid h-5 w-5 shrink-0 place-items-center rounded bg-surface font-mono text-[10px] text-muted">
                {index + 1}
              </span>
              <span className="min-w-0 flex-1 truncate font-medium text-text">{row.name}</span>
              <span className="shrink-0 font-mono text-muted">{row.quantity} sold</span>
              <span className="shrink-0 font-mono text-text">{formatPaise(row.revenuePaise)}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

export function DashboardScreen() {
  const [session, setSession] = useState<Session | "loading" | null>("loading");
  const [days, setDays] = useState<7 | 30>(7);
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadSession = useCallback(async () => {
    try {
      const res = await fetch("/api/counter/session", { cache: "no-store" });
      if (!res.ok) {
        setSession(null);
        return;
      }
      const body = (await res.json()) as { actorId: string; role: Session["role"]; deviceId: string | null };
      setSession({ actorId: body.actorId, role: body.role, deviceId: body.deviceId ?? null });
    } catch {
      setSession(null);
    }
  }, []);

  useEffect(() => {
    const id = window.setTimeout(() => void loadSession(), 0);
    return () => window.clearTimeout(id);
  }, [loadSession]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/counter/owner/dashboard?days=${days}`, { cache: "no-store" });
      const body = (await res.json().catch(() => null)) as (DashboardData & { error?: string }) | { error?: string } | null;
      if (!res.ok) throw new Error(body?.error ?? `Failed (${res.status})`);
      setData(body as DashboardData);
    } catch (err) {
      setData(null);
      setError(err instanceof Error ? err.message : "Could not load the dashboard.");
    } finally {
      setLoading(false);
    }
  }, [days]);

  useEffect(() => {
    if (session === null || session === "loading" || session.role === "cashier") return;
    const id = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(id);
  }, [session, load]);

  const heights = useMemo(
    () => barHeights((data?.salesByDay ?? []).map((row) => row.netSalesPaise)),
    [data],
  );
  const peakNetPaise = useMemo(
    () => maxBarValue((data?.salesByDay ?? []).map((row) => row.netSalesPaise)),
    [data],
  );

  if (session === "loading") {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-surface text-sm text-muted">
        Loading dashboard…
      </div>
    );
  }

  if (session === null) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-4 bg-surface px-6 py-10 text-center">
        <h1 className="font-display text-2xl font-semibold text-text">Dashboard</h1>
        <p className="text-sm text-muted">
          Sign in first: use the owner admin login, or a manager PIN at{" "}
          <a className="font-semibold text-accent underline underline-offset-2" href="/counter">
            /counter
          </a>
          . The counter dashboard also needs COUNTER_ENABLED on this deployment.
        </p>
        <a href="/counter" className={linkClass}>
          Go to counter sign-in
        </a>
      </main>
    );
  }

  if (session.role === "cashier") {
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-4 bg-surface px-6 py-10 text-center">
        <h1 className="font-display text-2xl font-semibold text-text">Dashboard is for owners and managers</h1>
        <p className="text-sm text-muted">
          Your cashier role can bill and hold bills at the counter, but shop-wide sales, stock value and cash
          totals are restricted.
        </p>
        <a href="/counter" className={linkClass}>
          Back to counter
        </a>
      </main>
    );
  }

  const automation = data?.automation;

  return (
    <div className="min-h-dvh bg-surface text-text">
      <header className="border-b border-line px-4 py-3">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1">
            <h1 className="font-display text-lg font-semibold sm:text-xl">Dashboard</h1>
            <p className="text-[11px] text-muted sm:text-xs">
              Counter sales, stock and cash · IST today {data?.today ?? "…"}
              {data ? ` · last ${data.days} days (${data.range.from} to ${data.range.to})` : ""}
            </p>
          </div>
          <nav className="flex flex-wrap items-center gap-2" aria-label="Dashboard links">
            <a href="/hub/admin" className={linkClass}>
              Admin overview
            </a>
            <a href="/inventory/reports" className={linkClass}>
              Reports
            </a>
            <a href="/counter" className={linkClass}>
              Counter
            </a>
          </nav>
        </div>
        <div className="mx-auto mt-3 flex max-w-6xl flex-wrap items-center gap-2">
          <div className="flex gap-2" role="group" aria-label="Sales range">
            {([7, 30] as const).map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={days === option}
                onClick={() => setDays(option)}
                className={
                  days === option
                    ? "inline-flex min-h-11 items-center rounded-xl bg-accent px-4 text-sm font-medium text-accent-text"
                    : "inline-flex min-h-11 items-center rounded-xl border border-line bg-surface px-4 text-sm font-medium text-text hover:border-accent/60"
                }
              >
                Last {option} days
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex min-h-11 items-center rounded-xl border border-line bg-surface px-4 text-sm font-medium text-text hover:border-accent/60 disabled:opacity-50"
          >
            {loading ? "Refreshing…" : "Refresh"}
          </button>
          <span className="rounded-full bg-surface2 px-2.5 py-1 text-[11px] font-medium capitalize text-muted">
            {session.role}
          </span>
        </div>
      </header>

      <main className="mx-auto flex max-w-6xl flex-col gap-3 px-4 py-4 sm:gap-4 sm:py-5">
        {error ? (
          <div role="alert" className="rounded-2xl border border-coral/40 bg-coral/10 px-4 py-3.5 text-sm">
            <p className="font-medium text-coral">Could not load the dashboard</p>
            <p className="mt-0.5 text-text/80">{error}</p>
            <button
              type="button"
              onClick={() => void load()}
              className="mt-2 inline-flex min-h-11 items-center rounded-xl border border-line bg-surface px-4 text-sm font-medium text-text"
            >
              Try again
            </button>
          </div>
        ) : null}

        {loading && !data ? (
          <div className="flex flex-col gap-3" aria-busy="true">
            <div className="h-28 animate-pulse rounded-2xl bg-surface2" />
            <div className="h-48 animate-pulse rounded-2xl bg-surface2" />
            <div className="h-32 animate-pulse rounded-2xl bg-surface2" />
          </div>
        ) : data ? (
          <>
            <div className="grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-3">
              <KpiCard
                label="Net sales today"
                value={formatPaise(data.todaySales.netSalesPaise)}
                hint={`${data.todaySales.billCount} bill${data.todaySales.billCount === 1 ? "" : "s"} today`}
              />
              <KpiCard
                label={`Gross · last ${data.days} days`}
                value={formatPaise(data.rangeSales.grossSalesPaise)}
                hint={`${formatPaise(data.rangeSales.returnsPaise)} returned in period`}
              />
              <KpiCard
                label="Average bill"
                value={formatPaise(data.rangeSales.averageBillPaise)}
                hint={`${data.rangeSales.billCount} bills in period`}
              />
              <KpiCard
                label="Orders today"
                value={String(data.ordersToday.total)}
                hint={`${data.ordersToday.billsToday} billed · ${data.ordersToday.heldOpenCount} held open`}
              />
              <KpiCard
                label="Stock value"
                value={formatPaise(data.stockValuePaise)}
                hint={`${data.stock.totalAvailableUnits} units available`}
              />
              <KpiCard
                label="Cash expected"
                value={data.cash.expectedCashPaise === null ? "—" : formatPaise(data.cash.expectedCashPaise)}
                hint={data.cash.hasOpenSession ? "Open drawer session(s)" : "No open cash session"}
              />
            </div>

            <section className={panelClass} aria-label="Sales by day">
              <div className="flex flex-wrap items-baseline gap-2">
                <h2 className="font-display text-sm font-semibold sm:text-base">Sales by day</h2>
                <p className="text-[11px] text-muted">
                  Net of returns · peak day {formatPaise(peakNetPaise)}
                </p>
              </div>
              {peakNetPaise === 0 ? (
                <p className="py-10 text-center text-sm text-muted">
                  No billed sales in this period yet. Bars will appear here as soon as the counter bills.
                </p>
              ) : (
                <div className="mt-3 overflow-x-auto pb-1">
                  <div className="flex h-40 min-w-full items-end gap-1 sm:h-44" style={{ minWidth: data.days > 7 ? "34rem" : undefined }}>
                    {data.salesByDay.map((row, index) => (
                      <div
                        key={row.day}
                        className="group flex h-full min-w-6 flex-1 flex-col items-center justify-end gap-1"
                        title={`${row.day}: ${row.billCount} bills · gross ${formatPaise(row.grossSalesPaise)} · net ${formatPaise(row.netSalesPaise)}`}
                      >
                        <span className="font-mono text-[9px] text-muted opacity-0 transition group-hover:opacity-100">
                          {row.billCount}
                        </span>
                        <div
                          className="w-full max-w-8 rounded-t-md bg-accent/80 transition group-hover:bg-accent"
                          style={{ height: `${Math.max(row.netSalesPaise > 0 ? 4 : 0, heights[index] ?? 0)}%` }}
                          aria-hidden="true"
                        />
                        <span className="text-[9px] text-muted">{dayAxisLabel(row.day)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>

            <div className="grid gap-3 sm:gap-4 lg:grid-cols-2">
              <ItemRankList
                title="Top selling items"
                emptyText="No items have sold in this period yet."
                rows={data.topItems}
              />
              <ItemRankList
                title="Slow selling items"
                emptyText="No catalogue items to compare yet."
                rows={data.slowItems}
              />
            </div>

            <div className="grid gap-3 sm:gap-4 lg:grid-cols-2">
              <section className={panelClass} aria-label="Stock alerts">
                <div className="flex items-center gap-2">
                  <h2 className="font-display text-sm font-semibold sm:text-base">Stock alerts</h2>
                  <span className="ml-auto rounded-full bg-surface2 px-2.5 py-1 text-[11px] font-medium text-muted">
                    {data.lowStockCount} low
                  </span>
                </div>
                {data.stock.lowStockItems.length === 0 ? (
                  <p className="py-6 text-center text-sm text-muted">
                    Nothing is at or below its reorder level.
                  </p>
                ) : (
                  <ul className="mt-3 flex flex-col gap-2">
                    {data.stock.lowStockItems.map((row) => (
                      <li
                        key={row.itemId}
                        className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-surface2/50 px-2.5 py-2 text-xs sm:text-[13px]"
                      >
                        <span className="min-w-0 flex-1 truncate font-medium">{row.name}</span>
                        {row.unverified ? (
                          <span className="rounded-full bg-surface px-2 py-0.5 text-[10px] font-medium text-muted">
                            Unverified
                          </span>
                        ) : null}
                        <span className="font-mono text-muted">
                          {row.available} / reorder {row.reorderLevel}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                <p className="mt-3 text-[11px] text-muted">
                  Expiry:{" "}
                  {!data.expiry.medicineModule
                    ? "medicine module is off, so batches were not checked."
                    : data.expiry.nearExpiryCount === 0
                      ? "no expired or expiring-soon (30 days) batches with stock left."
                      : `${data.expiry.expiredCount} expired · ${data.expiry.expiringSoonCount} expiring within 30 days.`}
                </p>
                {data.expiry.alerts.length > 0 ? (
                  <ul className="mt-2 flex flex-col gap-2">
                    {data.expiry.alerts.map((row) => (
                      <li
                        key={row.batchId}
                        className="flex flex-wrap items-center gap-2 rounded-lg border border-coral/30 bg-coral/5 px-2.5 py-2 text-xs sm:text-[13px]"
                      >
                        <span className="min-w-0 flex-1 truncate font-medium">{row.name}</span>
                        <span className="font-mono text-muted">
                          {row.batchNo} · {row.remainingQty} left · exp {row.expiryDate}
                        </span>
                        <span className="font-medium text-coral">
                          {row.status === "expired"
                            ? `expired ${Math.abs(row.daysUntilExpiry)}d ago`
                            : row.daysUntilExpiry === 0
                              ? "expires today"
                              : `${row.daysUntilExpiry}d left`}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : null}
                <a href="/inventory" className={`${linkClass} mt-3`}>
                  Open inventory
                </a>
              </section>

              <section className={panelClass} aria-label="Automation activity">
                <h2 className="font-display text-sm font-semibold sm:text-base">Automation activity</h2>
                {automation && automation.suggestionsCount !== null ? (
                  <>
                    <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                      <div className="rounded-lg bg-surface2/60 px-2 py-2.5">
                        <p className="font-mono text-base font-semibold">{automation.suggestionsCount}</p>
                        <p className="text-[10px] text-muted">suggested</p>
                      </div>
                      <div className="rounded-lg bg-surface2/60 px-2 py-2.5">
                        <p className="font-mono text-base font-semibold">{automation.criticalCount ?? 0}</p>
                        <p className="text-[10px] text-muted">critical</p>
                      </div>
                      <div className="rounded-lg bg-surface2/60 px-2 py-2.5">
                        <p className="font-mono text-base font-semibold">
                          {formatPaise(automation.estimatedCostPaise ?? 0)}
                        </p>
                        <p className="text-[10px] text-muted">estimated</p>
                      </div>
                    </div>
                    {automation.topSuggestions.length > 0 ? (
                      <ul className="mt-3 flex flex-col gap-1.5 text-xs sm:text-[13px]">
                        {automation.topSuggestions.map((row) => (
                          <li key={row.itemId} className="flex items-center gap-2">
                            <span className="min-w-0 flex-1 truncate font-medium">{row.name}</span>
                            <span className="font-mono text-muted">
                              order {row.suggestedQty} · {formatPaise(row.estimatedCostPaise)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="mt-3 text-sm text-muted">No reorder suggestions right now.</p>
                    )}
                  </>
                ) : (
                  <p className="mt-2 text-sm text-muted">
                    Suggestion count is not available
                    {automation && !automation.enabled ? " because automation is off" : " right now"}. Nothing is
                    ordered automatically either way.
                  </p>
                )}
                <a href="/inventory/reorder" className={`${linkClass} mt-3`}>
                  Open reorder suggestions
                </a>

                <h3 className="mt-5 font-display text-sm font-semibold">Recent failures</h3>
                {data.recentAuditFailures.length === 0 ? (
                  <p className="mt-1.5 text-sm text-muted">No FAILED entries in the recent counter audit log.</p>
                ) : (
                  <ul className="mt-2 flex flex-col gap-1.5 text-xs sm:text-[13px]">
                    {data.recentAuditFailures.map((row) => (
                      <li key={row.id} className="rounded-lg border border-line bg-surface2/50 px-2.5 py-2">
                        <span className="font-mono font-medium">{row.action}</span>{" "}
                        <span className="text-muted">{row.summary}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>

            {data.notes.length > 0 ? (
              <section className={panelClass} aria-label="Data notes">
                <h2 className="font-display text-sm font-semibold sm:text-base">Notes on these figures</h2>
                <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-muted sm:text-[13px]">
                  {data.notes.map((note) => (
                    <li key={note}>{note}</li>
                  ))}
                </ul>
              </section>
            ) : null}
          </>
        ) : null}
      </main>
    </div>
  );
}
