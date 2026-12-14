"use client";

import { Badge } from "@/components/ui/badge";
import {
  AlertIcon,
  BoxIcon,
  ChartIcon,
  ClockIcon,
  GuardIcon,
  PillIcon,
  ReceiptIcon,
} from "@/components/ui/icons";
import { formatPaise } from "@/lib/money";
import { cn } from "@/lib/cn";
import { STATUS_LABELS } from "@/lib/domain/order-state";

export type LateOrderRow = {
  id: string;
  ref: string;
  hostelId: string;
  status: string;
  etaDueAt: string;
  minutesLate: number;
};

export type OverviewChartOverview = {
  todayOrders: number;
  todayRevenuePaise: number;
  deliveredOrders: number;
  cashCollectedPaise: number;
  pendingOrders: number;
  pendingPayments: number;
  activeOrders: number;
  pendingPrescriptions: number;
  lateOrders: number;
  lateOrderList: LateOrderRow[];
  employees: number;
  failedNotifications: number;
  orderingOpen: boolean;
  recentOrders: { id: string; ref: string; status: string; total: number; hostelId: string; createdAt: string }[];
};

export type OverviewChartReport = {
  days: number;
  totalOrders: number;
  grossPaise: number;
  delivered: number;
  cancelled: number;
  byDay: [string, { orders: number; revenue: number }][];
  topProducts: { name: string; qty: number; revenue: number }[];
};

const TINTS = {
  mint: "border-mint/25 bg-mint/10 text-mint",
  sky: "border-sky/25 bg-sky/10 text-sky",
  violet: "border-violet/25 bg-violet/10 text-violet",
  coral: "border-coral/25 bg-coral/10 text-coral",
  rose: "border-rose/25 bg-rose/10 text-rose",
  neutral: "border-line bg-surface2 text-muted",
} as const;

const STATUS_TONE: Record<string, "mint" | "coral" | "neutral" | "pine"> = {
  delivered: "mint",
  cancelled: "coral",
  rejected: "coral",
  arrived: "pine",
  out_for_delivery: "pine",
  placed: "neutral",
  accepted: "neutral",
  packing: "neutral",
};

function Sparkline({ values, className }: { values: number[]; className?: string }) {
  const max = Math.max(1, ...values);
  const points = values
    .map((value, index) => {
      const x = values.length <= 1 ? 0 : (index / (values.length - 1)) * 100;
      const y = 30 - (value / max) * 26;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  return (
    <svg viewBox="0 0 100 32" preserveAspectRatio="none" className={cn("h-8 w-full", className)} aria-hidden="true">
      <polyline points={points} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" opacity="0.9" />
    </svg>
  );
}

function KpiCard({
  label,
  value,
  hint,
  icon: Icon,
  tint,
  values,
  active,
}: {
  label: string;
  value: string;
  hint: string;
  icon: typeof ChartIcon;
  tint: keyof typeof TINTS;
  values: number[];
  active?: boolean;
}) {
  return (
    <div className="group relative overflow-hidden rounded-2xl border border-line bg-surface p-2.5 transition duration-300 hover:-translate-y-0.5 hover:border-accent/30 hover:shadow-[var(--shadow)] sm:p-3.5">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-[10px] font-medium text-muted sm:text-[11px]">{label}</p>
          <p className="mt-0.5 font-mono text-lg font-semibold tracking-tight sm:mt-1 sm:text-xl">{value}</p>
        </div>
        <span className={cn("grid h-7 w-7 place-items-center rounded-lg border sm:h-8 sm:w-8", TINTS[tint])}>
          <Icon size={15} />
        </span>
      </div>
      <div className={cn("mt-1", TINTS[tint].split(" ").find((c) => c.startsWith("text-")) ?? "text-mint")}>
        <Sparkline values={values} className="h-6 sm:h-8" />
      </div>
      <p className={cn("mt-0.5 truncate text-[9px] sm:text-[10px]", active ? "text-mint" : "text-muted")}>{hint}</p>
    </div>
  );
}

function TrendChart({ byDay }: { byDay: [string, { orders: number; revenue: number }][] }) {
  if (byDay.length === 0) {
    return <p className="py-10 text-center text-sm text-muted">No orders in this period yet.</p>;
  }
  const maxOrders = Math.max(1, ...byDay.map(([, bucket]) => bucket.orders));
  const maxRevenue = Math.max(1, ...byDay.map(([, bucket]) => bucket.revenue));
  const width = 100;
  const height = 34;
  const revenuePoints = byDay
    .map(([, bucket], index) => {
      const x = byDay.length <= 1 ? 0 : (index / (byDay.length - 1)) * width;
      const y = height - (bucket.revenue / maxRevenue) * (height - 4);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  return (
    <div>
      <div className="relative flex h-32 items-end gap-1 rounded-xl border border-line bg-surface2/40 px-2 pb-6 pt-4 sm:h-40 sm:gap-1.5">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          preserveAspectRatio="none"
          className="pointer-events-none absolute inset-x-2 top-4 h-24 w-[calc(100%-1rem)] text-sky/80"
          aria-hidden="true"
        >
          <polyline points={revenuePoints} fill="none" stroke="currentColor" strokeWidth="0.7" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        {byDay.map(([day, bucket]) => (
          <div key={day} className="group relative flex h-full flex-1 items-end justify-center" title={`${day}: ${bucket.orders} orders · ${formatPaise(bucket.revenue)}`}>
            <div
              className="w-full max-w-7 rounded-t-md bg-gradient-to-t from-accent/30 to-accent transition group-hover:brightness-125"
              style={{ height: `${Math.max(3, (bucket.orders / maxOrders) * 100)}%` }}
            />
            <span className="absolute -bottom-5 text-[9px] text-muted">{day.slice(8)}</span>
          </div>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-3 text-[10px] text-muted">
        <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-sm bg-accent" /> Orders per day</span>
        <span className="flex items-center gap-1"><span className="h-px w-4 bg-sky" /> Revenue trend</span>
        <span className="ml-auto">Peak: {maxOrders} orders</span>
      </div>
    </div>
  );
}

export function OverviewCharts({
  overview,
  report,
}: {
  overview: OverviewChartOverview;
  report: OverviewChartReport | null;
}) {
  const revenueValues = report?.byDay.map(([, bucket]) => bucket.revenue) ?? [];
  const orderValues = report?.byDay.map(([, bucket]) => bucket.orders) ?? [];
  const queue = [
    { label: "Awaiting acceptance", value: overview.pendingOrders, tone: "mint" as const },
    { label: "In progress", value: overview.activeOrders, tone: "sky" as const },
    { label: "Prescription review", value: overview.pendingPrescriptions, tone: "violet" as const },
    { label: "Late orders", value: overview.lateOrders, tone: "coral" as const },
  ];
  const queueTotal = Math.max(1, queue.reduce((sum, item) => sum + item.value, 0));
  const worst = Math.max(0, ...queue.map((item) => item.value));

  return (
    <div className="flex flex-col gap-2.5 sm:gap-4">
      {overview.lateOrders > 0 || overview.failedNotifications > 0 || !overview.orderingOpen ? (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-line bg-surface2 px-3.5 py-2.5 text-xs text-muted">
          <AlertIcon size={14} className="shrink-0" />
          <span className="font-medium">Needs attention:</span>
          {overview.lateOrders > 0 ? <span>{overview.lateOrders} late order{overview.lateOrders === 1 ? "" : "s"}</span> : null}
          {overview.failedNotifications > 0 ? <span>{overview.failedNotifications} failed notification{overview.failedNotifications === 1 ? "" : "s"}</span> : null}
          {!overview.orderingOpen ? <span>Ordering is paused</span> : null}
        </div>
      ) : null}

      {overview.lateOrderList.length > 0 ? (
        <section className="rounded-2xl border border-coral/30 bg-coral/5 p-3 sm:p-4">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <span className="grid h-7 w-7 place-items-center rounded-lg border border-coral/25 bg-coral/10 text-coral">
              <AlertIcon size={13} />
            </span>
            <div>
              <h2 className="font-display text-sm font-semibold sm:text-base">Late orders</h2>
              <p className="text-[11px] text-muted">Past the promised ETA and still open</p>
            </div>
            <Badge tone="coral" className="ml-auto">
              {overview.lateOrderList.length}
            </Badge>
          </div>
          <ul className="flex flex-col gap-1.5">
            {overview.lateOrderList.map((order) => (
              <li
                key={order.id}
                className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs"
              >
                <span className="font-mono font-medium">{order.ref}</span>
                <span className="text-muted">{order.hostelId}</span>
                <span className="text-muted">
                  {STATUS_LABELS[order.status as keyof typeof STATUS_LABELS] ?? order.status}
                </span>
                <Badge tone="coral" className="ml-auto">
                  {order.minutesLate} min late
                </Badge>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <KpiCard
          label="Orders today"
          value={String(overview.todayOrders)}
          hint={overview.orderingOpen ? "Ordering is open now" : "Ordering is paused"}
          icon={ReceiptIcon}
          tint="mint"
          values={orderValues.length ? orderValues : [overview.todayOrders]}
          active={overview.orderingOpen}
        />
        <KpiCard
          label="Revenue today"
          value={formatPaise(overview.todayRevenuePaise)}
              hint="Paid orders"
          icon={ChartIcon}
          tint="sky"
          values={revenueValues.length ? revenueValues : [overview.todayRevenuePaise]}
        />
        <KpiCard
          label="Delivered"
          value={String(overview.deliveredOrders)}
          hint={`${formatPaise(overview.cashCollectedPaise)} cash collected`}
          icon={GuardIcon}
          tint="violet"
          values={orderValues.length ? orderValues : [overview.deliveredOrders]}
        />
        <KpiCard
          label="Live queue"
          value={String(overview.pendingOrders + overview.activeOrders)}
          hint={`${overview.pendingPrescriptions} prescription${overview.pendingPrescriptions === 1 ? "" : "s"} pending`}
          icon={ClockIcon}
          tint="mint"
          values={orderValues.length ? orderValues : [overview.pendingOrders + overview.activeOrders]}
        />
      </div>

      <div className="grid gap-2.5 sm:gap-4 xl:grid-cols-[1.6fr_1fr]">
        <section className="rounded-2xl border border-line bg-surface p-3 sm:p-4">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <div>
              <h2 className="font-display text-sm font-semibold sm:text-base">Order flow</h2>
              <p className="text-[11px] text-muted">
                Last {report?.days ?? 7} days · {report?.totalOrders ?? 0} orders · {formatPaise(report?.grossPaise ?? 0)} gross
              </p>
            </div>
            <Badge tone="mint" className="ml-auto">{report?.delivered ?? 0} delivered</Badge>
            {report?.cancelled ? <Badge tone="coral">{report.cancelled} cancelled</Badge> : null}
          </div>
          <TrendChart byDay={report?.byDay ?? []} />
        </section>

        <section className="rounded-2xl border border-line bg-surface p-3 sm:p-4">
          <div className="mb-3 flex items-center gap-2">
            <span className="grid h-7 w-7 place-items-center rounded-lg border border-sky/25 bg-sky/10 text-sky"><ClockIcon size={13} /></span>
            <div>
              <h2 className="font-display text-sm font-semibold sm:text-base">Live queue</h2>
              <p className="text-[11px] text-muted">Action needed right now</p>
            </div>
          </div>
          <div className="flex flex-col gap-2.5">
            {queue.map((item) => (
              <div key={item.label}>
                <div className="mb-1 flex items-center justify-between text-xs">
                  <span className="text-muted">{item.label}</span>
                  <span className={cn("font-mono font-semibold", item.value > 0 ? "text-text" : "text-muted")}>{item.value}</span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-surface2">
                  <div
                    className={cn(
                      "h-full rounded-full",
                      item.tone === "mint" && "bg-mint",
                      item.tone === "sky" && "bg-sky",
                      item.tone === "violet" && "bg-violet",
                      item.tone === "coral" && "bg-coral",
                    )}
                    style={{ width: `${Math.max(item.value > 0 ? 6 : 0, (item.value / queueTotal) * 100)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
          <p className="mt-3 rounded-lg bg-surface2/70 px-2.5 py-2 text-[10px] text-muted">
            {worst > 0
              ? `${worst} item${worst === 1 ? "" : "s"} in the busiest queue. Clear the oldest first.`
              : "All clear. No orders need attention."}
          </p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <div className="rounded-lg border border-line bg-surface2/60 p-2">
              <p className="text-[9px] uppercase tracking-wide text-muted">Staff</p>
              <p className="mt-0.5 font-mono text-sm font-semibold">{overview.employees}</p>
            </div>
            <div className="rounded-lg border border-line bg-surface2/60 p-2">
              <p className="text-[9px] uppercase tracking-wide text-muted">Alerts failed</p>
              <p className={cn("mt-0.5 font-mono text-sm font-semibold", overview.failedNotifications > 0 ? "text-coral" : "")}>{overview.failedNotifications}</p>
            </div>
          </div>
        </section>
      </div>

      <div className="grid gap-2.5 sm:gap-4 xl:grid-cols-[1fr_1.35fr]">
        <section className="rounded-2xl border border-line bg-surface p-3 sm:p-4">
          <div className="mb-3 flex items-center gap-2">
            <span className="grid h-7 w-7 place-items-center rounded-lg border border-sky/25 bg-sky/10 text-sky"><BoxIcon size={13} /></span>
            <div>
              <h2 className="font-display text-sm font-semibold sm:text-base">Top products</h2>
              <p className="text-[11px] text-muted">Best sellers in the selected period</p>
            </div>
          </div>
          {report?.topProducts.length ? (
            <ol className="flex flex-col gap-2.5">
              {report.topProducts.slice(0, 5).map((item, index) => {
                const max = Math.max(1, ...report.topProducts.map((entry) => entry.qty));
                return (
                  <li key={item.name} className="text-xs">
                    <div className="mb-1 flex items-center gap-2">
                      <span className="grid h-4 w-4 place-items-center rounded bg-surface2 font-mono text-[9px] text-muted">{index + 1}</span>
                      <span className="min-w-0 flex-1 truncate font-medium">{item.name}</span>
                      <span className="font-mono text-muted">{item.qty} sold</span>
                    </div>
                    <div className="h-1 overflow-hidden rounded-full bg-surface2">
                      <div className="h-full rounded-full bg-sky/80" style={{ width: `${Math.max(6, (item.qty / max) * 100)}%` }} />
                    </div>
                  </li>
                );
              })}
            </ol>
          ) : (
            <p className="py-8 text-center text-xs text-muted">No paid sales in this period yet.</p>
          )}
        </section>

        <section className="overflow-hidden rounded-2xl border border-line bg-surface">
          <div className="flex items-center gap-2 border-b border-line px-3 py-2.5 sm:px-4 sm:py-3">
            <span className="grid h-7 w-7 place-items-center rounded-lg border border-mint/25 bg-mint/10 text-mint"><ReceiptIcon size={13} /></span>
            <div>
              <h2 className="font-display text-sm font-semibold sm:text-base">Recent orders</h2>
              <p className="text-[11px] text-muted">Newest first</p>
            </div>
            <span className="ml-auto flex items-center gap-1 rounded-full border border-line bg-surface2 px-2 py-0.5 text-[9px] text-muted">
              <PillIcon size={10} /> Live
            </span>
          </div>
          {overview.recentOrders.length === 0 ? (
            <p className="p-6 text-center text-sm text-muted">No orders yet. New orders will appear here.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-line text-[9px] uppercase tracking-wide text-muted">
                    <th className="px-4 py-2 font-medium">Ref</th>
                    <th className="px-2 py-2 font-medium">Hostel</th>
                    <th className="px-2 py-2 font-medium">Status</th>
                    <th className="px-4 py-2 text-right font-medium">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {overview.recentOrders.map((order) => (
                    <tr key={order.id} className="border-b border-line/70 last:border-0 hover:bg-surface2/50">
                      <td className="px-4 py-2 font-mono font-medium">{order.ref}</td>
                      <td className="px-2 py-2 text-muted">{order.hostelId}</td>
                      <td className="px-2 py-2">
                        <Badge tone={STATUS_TONE[order.status] ?? "neutral"}>
                          {STATUS_LABELS[order.status as keyof typeof STATUS_LABELS] ?? order.status}
                        </Badge>
                      </td>
                      <td className="px-4 py-2 text-right font-mono">{formatPaise(order.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
