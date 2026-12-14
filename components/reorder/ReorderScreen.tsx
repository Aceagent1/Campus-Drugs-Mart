"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { formatPaise } from "@/lib/billing/money";
import type { ReorderSettings, Urgency } from "@/lib/automation/suggestions";
import type { PurchaseOrder, Supplier } from "@/lib/inventory/types";

interface Session {
  actorId: string;
  role: "owner" | "manager" | "cashier";
  deviceId: string | null;
}

interface SupplierSummary {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  leadTimeDays: number;
}

interface BuyListRow {
  itemId: string;
  name: string;
  rank: number;
  avgPerDay: number;
  daysLeft: number | null;
  suggestedQty: number;
  estimatedCostPaise: number;
  urgency: Urgency;
  explanation: string;
  cappedByShelfLife: boolean;
  cappedByBudget: boolean;
  available: number;
  reorderLevel: number;
  costPaise: number;
  leadTimeDays: number;
  supplier: SupplierSummary | null;
}

interface BuyListResponse {
  rows: BuyListRow[];
  summary: string;
  today: string;
  settings: ReorderSettings;
}

interface SupplierMessage {
  whatsappText: string;
  whatsappUrl: string | null;
  emailSubject: string;
  emailBody: string;
}

interface PurchaseOrderWithMessage {
  purchaseOrder: PurchaseOrder;
  supplier: Supplier | null;
  message: SupplierMessage | null;
}

interface DraftRow {
  checked: boolean;
  qty: string;
}

class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    throw new ApiError((body as { error?: string } | null)?.error ?? `Failed (${res.status})`, res.status);
  }
  return body as T;
}

function parseRupees(value: string): number {
  const n = Number(value.replace(/[₹,\s]/g, ""));
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : 0;
}

const URGENCY_STYLE: Record<Urgency, string> = {
  critical: "border-coral/60 bg-coral/15 text-ink",
  high: "border-coral/30 bg-coral/10 text-ink",
  normal: "border-border bg-surface-subtle text-text-muted",
};

export function ReorderScreen() {
  const [session, setSession] = useState<Session | null | "loading">("loading");
  const [rows, setRows] = useState<BuyListRow[]>([]);
  const [summary, setSummary] = useState("");
  const [today, setToday] = useState("");
  const [spendLimit, setSpendLimit] = useState("5000");
  const [appliedLimit, setAppliedLimit] = useState("5000");
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [supplierId, setSupplierId] = useState("");
  const [drafts, setDrafts] = useState<Record<string, DraftRow>>({});
  const [orders, setOrders] = useState<PurchaseOrderWithMessage[]>([]);
  const [busy, setBusy] = useState(false);
  const [loadingList, setLoadingList] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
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

  const loadBuyList = useCallback(async () => {
    setLoadingList(true);
    try {
      const params = new URLSearchParams();
      const limit = parseRupees(appliedLimit);
      if (limit > 0) params.set("spendLimitPaise", String(limit));
      const body = await api<BuyListResponse>(`/api/counter/owner/reorder?${params.toString()}`);
      setRows(body.rows);
      setSummary(body.summary);
      setToday(body.today);
      setSupplierId((current) => current || body.rows.find((row) => row.supplier)?.supplier?.id || "");
      setDrafts((previous) => {
        const next: Record<string, DraftRow> = {};
        for (const row of body.rows) {
          const old = previous[row.itemId];
          next[row.itemId] = old ?? { checked: row.suggestedQty > 0, qty: String(row.suggestedQty) };
        }
        return next;
      });
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load the buy list.");
    } finally {
      setLoadingList(false);
    }
  }, [appliedLimit]);

  const loadSuppliers = useCallback(async () => {
    try {
      const body = await api<{ suppliers: Supplier[] }>("/api/counter/owner/reorder/suppliers");
      setSuppliers(body.suppliers);
      setSupplierId((current) => current || body.suppliers[0]?.id || "");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load suppliers.");
    }
  }, []);

  const loadOrders = useCallback(async () => {
    try {
      const body = await api<{ purchaseOrders: PurchaseOrderWithMessage[] }>(
        "/api/counter/owner/reorder/purchase-orders"
      );
      setOrders(body.purchaseOrders);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load purchase orders.");
    }
  }, []);

  useEffect(() => {
    const id = window.setTimeout(() => void loadSession(), 0);
    return () => window.clearTimeout(id);
  }, [loadSession]);

  useEffect(() => {
    if (session === null || session === "loading") return;
    const id = window.setTimeout(() => {
      void loadBuyList();
      void loadSuppliers();
      void loadOrders();
    }, 0);
    return () => window.clearTimeout(id);
  }, [session, loadBuyList, loadSuppliers, loadOrders]);

  const selected = useMemo(
    () =>
      rows
        .filter((row) => drafts[row.itemId]?.checked)
        .map((row) => ({ row, quantity: Number(drafts[row.itemId]?.qty ?? "0") }))
        .filter((entry) => Number.isInteger(entry.quantity) && entry.quantity > 0),
    [rows, drafts]
  );

  const selectedTotal = selected.reduce(
    (sum, entry) => sum + entry.quantity * entry.row.costPaise,
    0
  );

  const approve = async () => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      if (!supplierId) throw new Error("Pick a supplier first.");
      if (selected.length === 0) throw new Error("Tick at least one row with a quantity.");
      const body = await api<{ purchaseOrder: PurchaseOrder; autoSent: boolean }>(
        "/api/counter/owner/reorder/approve",
        {
          method: "POST",
          body: JSON.stringify({
            supplierId,
            rows: selected.map((entry) => ({
              itemId: entry.row.itemId,
              quantity: entry.quantity,
            })),
            spendLimitPaise: parseRupees(spendLimit),
          }),
        }
      );
      setMessage(
        `Draft ${body.purchaseOrder.poNumber} created (${formatPaise(
          body.purchaseOrder.totalCostPaise
        )}). Nothing was sent automatically - share it below.`
      );
      await Promise.all([loadBuyList(), loadOrders()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not approve the buy list.");
    } finally {
      setBusy(false);
    }
  };

  const copy = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setMessage(`${label} copied.`);
      setError(null);
    } catch {
      setError("Clipboard is not available in this browser.");
    }
  };

  if (session === "loading") {
    return <div className="flex min-h-dvh items-center justify-center text-sm text-text-muted">Loading…</div>;
  }
  if (session === null) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-4 px-6 text-center">
        <h1 className="font-display text-2xl font-extrabold text-text">Reorder</h1>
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

  return (
    <div className="min-h-dvh bg-surface text-text">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-surface-elevated px-4 py-3">
        <div className="flex items-center gap-3">
          <h1 className="font-display text-lg font-extrabold">Reorder</h1>
          <span className="rounded-full bg-surface-subtle px-2.5 py-1 text-[11px] font-semibold capitalize">
            {session.role}
          </span>
          <span className="rounded-full border border-border px-2.5 py-1 text-[11px] font-semibold">
            Suggestions only
          </span>
        </div>
        <div className="flex items-center gap-2">
          <a href="/inventory" className="inline-flex h-11 items-center rounded-xl border border-border px-4 text-xs font-semibold">
            Inventory
          </a>
          <a href="/counter" className="inline-flex h-11 items-center rounded-xl border border-border px-4 text-xs font-semibold">
            Counter
          </a>
        </div>
      </header>

      <main className="mx-auto max-w-4xl space-y-4 p-4">
        {message ? (
          <p role="status" className="rounded-xl border border-pine/30 bg-mint/15 px-3 py-2 text-xs font-semibold">
            {message}
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="rounded-xl border border-coral/50 bg-coral/10 px-3 py-2 text-xs font-semibold">
            {error}
          </p>
        ) : null}

        <section className="space-y-3 rounded-3xl border border-border bg-surface-elevated p-4">
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-1 text-[11px] font-semibold text-text-muted">
              Spend limit ₹
              <input
                value={spendLimit}
                onChange={(e) => setSpendLimit(e.target.value)}
                inputMode="decimal"
                className="h-11 w-32 rounded-xl border border-border bg-surface px-3 text-sm text-text"
              />
            </label>
            <button
              type="button"
              onClick={() => {
                if (appliedLimit === spendLimit) void loadBuyList();
                else setAppliedLimit(spendLimit);
              }}
              disabled={loadingList}
              className="inline-flex h-11 items-center rounded-xl border border-border bg-surface px-4 text-xs font-semibold disabled:opacity-50"
            >
              {loadingList ? "Recalculating…" : "Recalculate"}
            </button>
            <label className="flex min-w-48 flex-1 flex-col gap-1 text-[11px] font-semibold text-text-muted">
              Supplier for the PO
              <select
                value={supplierId}
                onChange={(e) => setSupplierId(e.target.value)}
                className="h-11 w-full rounded-xl border border-border bg-surface px-3 text-sm text-text"
              >
                <option value="">Pick a supplier…</option>
                {suppliers.map((supplier) => (
                  <option key={supplier.id} value={supplier.id} disabled={!supplier.isActive}>
                    {supplier.name}
                    {supplier.leadTimeDays ? ` · ${supplier.leadTimeDays}d lead` : ""}
                    {supplier.isActive ? "" : " (inactive)"}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              onClick={() => void approve()}
              disabled={busy || selected.length === 0 || !supplierId}
              className="inline-flex h-11 items-center rounded-xl bg-coral px-5 text-xs font-bold text-ink disabled:opacity-50"
            >
              {busy ? "Approving…" : `Approve ${selected.length} row${selected.length === 1 ? "" : "s"}`}
            </button>
            <p className="w-full text-[11px] text-text-muted">
              Selected total {formatPaise(selectedTotal)} · creates a draft PO only, nothing is sent
              to the supplier automatically.
            </p>
          </div>

          {rows.length === 0 ? (
            <p className="rounded-2xl border border-border bg-surface px-4 py-6 text-center text-sm text-text-muted">
              Nothing needs reordering right now. Slow movers are never suggested.
            </p>
          ) : (
            <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
              {rows.map((row) => {
                const draft = drafts[row.itemId] ?? { checked: false, qty: String(row.suggestedQty) };
                return (
                  <li key={row.itemId} className="flex flex-wrap items-start gap-3 px-4 py-3">
                    <input
                      type="checkbox"
                      checked={draft.checked}
                      onChange={(e) =>
                        setDrafts((prev) => ({
                          ...prev,
                          [row.itemId]: { ...draft, checked: e.target.checked },
                        }))
                      }
                      aria-label={`Include ${row.name}`}
                      className="mt-1 h-5 w-5 accent-pine"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-[11px] text-text-muted">#{row.rank}</span>
                        <p className="text-sm font-semibold">{row.name}</p>
                        <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase ${URGENCY_STYLE[row.urgency]}`}>
                          {row.urgency}
                        </span>
                        {row.cappedByShelfLife ? (
                          <span className="rounded-full border border-border px-2 py-0.5 text-[10px] font-semibold">
                            shelf-life cap
                          </span>
                        ) : null}
                        {row.cappedByBudget ? (
                          <span className="rounded-full border border-coral/50 px-2 py-0.5 text-[10px] font-semibold">
                            budget cap
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-1 text-xs text-text-muted">{row.explanation}</p>
                      <p className="mt-1 font-mono text-[11px] text-text-muted">
                        {row.available} available · {formatPaise(row.costPaise)}/unit ·{" "}
                        {row.supplier ? row.supplier.name : "no supplier linked"}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <label className="flex flex-col gap-1 text-[10px] font-semibold uppercase text-text-muted">
                        Qty
                        <input
                          value={draft.qty}
                          onChange={(e) =>
                            setDrafts((prev) => ({
                              ...prev,
                              [row.itemId]: { ...draft, qty: e.target.value },
                            }))
                          }
                          inputMode="numeric"
                          aria-label={`Quantity for ${row.name}`}
                          className="h-11 w-20 rounded-xl border border-border bg-surface-elevated px-3 text-sm font-mono"
                        />
                      </label>
                      <p className="w-24 text-right text-xs font-semibold">
                        {formatPaise(
                          (Number.isInteger(Number(draft.qty)) ? Number(draft.qty) : 0) * row.costPaise
                        )}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          {today ? (
            <p className="text-[11px] text-text-muted">
              Velocity window: 28 days of sales · business day {today} (Asia/Kolkata).
            </p>
          ) : null}
        </section>

        <section className="space-y-2 rounded-3xl border border-border bg-surface-elevated p-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-base font-bold">Daily summary</h2>
            <button
              type="button"
              onClick={() => void copy(summary, "Summary")}
              disabled={!summary}
              className="inline-flex h-11 items-center rounded-xl border border-border px-4 text-xs font-semibold disabled:opacity-50"
            >
              Copy summary
            </button>
          </div>
          <textarea
            readOnly
            value={summary}
            rows={Math.min(14, Math.max(4, summary.split("\n").length))}
            className="w-full rounded-2xl border border-border bg-surface px-3 py-2 font-mono text-xs leading-relaxed text-text"
            aria-label="Daily reorder summary"
          />
        </section>

        {/* Suppliers deep-link anchor (/inventory/reorder#suppliers); HubTopBar is sticky h-12. */}
        <section id="suppliers" className="scroll-mt-24 space-y-2 rounded-3xl border border-border bg-surface-elevated p-4">
          <h2 className="font-display text-base font-bold">Purchase orders</h2>
          {orders.length === 0 ? (
            <p className="rounded-2xl border border-border bg-surface px-4 py-6 text-center text-sm text-text-muted">
              No purchase orders yet. Approve the buy list to draft one.
            </p>
          ) : (
            <ul className="space-y-2">
              {orders.map(({ purchaseOrder, supplier, message: supplierMessage }) => (
                <li key={purchaseOrder.id} className="rounded-2xl border border-border bg-surface p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-mono text-xs font-bold">{purchaseOrder.poNumber}</p>
                      <p className="text-[11px] text-text-muted">
                        {supplier?.name ?? "Unknown supplier"} · {purchaseOrder.lines.length} line
                        {purchaseOrder.lines.length === 1 ? "" : "s"} ·{" "}
                        {formatPaise(purchaseOrder.totalCostPaise)} ·{" "}
                        <span className="font-semibold uppercase">{purchaseOrder.status}</span>
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {supplierMessage?.whatsappUrl ? (
                        <a
                          href={supplierMessage.whatsappUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex h-11 items-center rounded-xl bg-pine px-4 text-xs font-bold text-cream"
                        >
                          Send WhatsApp
                        </a>
                      ) : (
                        <span
                          title="Add a valid Indian mobile number to this supplier first"
                          className="inline-flex h-11 items-center rounded-xl border border-border px-4 text-xs font-semibold text-text-muted"
                        >
                          No WhatsApp number
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          void copy(
                            `${supplierMessage?.emailSubject ?? purchaseOrder.poNumber}\n\n${
                              supplierMessage?.emailBody ?? ""
                            }`,
                            "Email text"
                          )
                        }
                        className="inline-flex h-11 items-center rounded-xl border border-border px-4 text-xs font-semibold"
                      >
                        Copy email text
                      </button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>
    </div>
  );
}
