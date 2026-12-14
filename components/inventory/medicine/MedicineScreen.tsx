"use client";

import React, { useCallback, useEffect, useState } from "react";
import type { BatchExpiryRow, ExpiryClassification } from "@/lib/inventory/medicine";

interface Session {
  actorId: string;
  role: "owner" | "manager" | "cashier";
  deviceId: string | null;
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
  if (!res.ok) throw new ApiError((body as { error?: string } | null)?.error ?? `Failed (${res.status})`, res.status);
  return body as T;
}

function inr(paise: number): string {
  return `₹${(paise / 100).toFixed(2)}`;
}

function parseRupees(value: string): number {
  const n = Number(value.replace(/[₹,\s]/g, ""));
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : 0;
}

function expiryLabel(row: BatchExpiryRow): string {
  if (row.daysToExpiry < 0) return `expired ${Math.abs(row.daysToExpiry)} day${row.daysToExpiry === -1 ? "" : "s"} ago`;
  if (row.daysToExpiry === 0) return "expires today";
  return `in ${row.daysToExpiry} day${row.daysToExpiry === 1 ? "" : "s"}`;
}

function BatchGroup({
  title,
  hint,
  rows,
  tone,
}: {
  title: string;
  hint: string;
  rows: BatchExpiryRow[];
  tone: "expired" | "expiring" | "ok";
}) {
  const pill =
    tone === "expired"
      ? "bg-coral text-ink"
      : tone === "expiring"
        ? "bg-coral/20 text-text"
        : "bg-mint/30 text-text";
  const border = tone === "expired" ? "border-coral/50" : tone === "expiring" ? "border-coral/30" : "border-border";
  return (
    <section className={`overflow-hidden rounded-2xl border bg-surface-elevated ${border}`}>
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
        <div>
          <h2 className="font-display text-base font-bold">{title}</h2>
          <p className="text-xs text-text-muted">{hint}</p>
        </div>
        <span className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${pill}`}>{rows.length}</span>
      </header>
      {rows.length === 0 ? (
        <p className="px-4 py-4 text-sm text-text-muted">No batches.</p>
      ) : (
        <ul className="divide-y divide-border">
          {rows.map((row) => (
            <li key={row.batchId} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold">{row.itemName ?? row.itemId}</p>
                <p className="font-mono text-xs text-text-muted">
                  Batch {row.batchNo} · exp {row.expiryDate} · {expiryLabel(row)}
                </p>
              </div>
              <div className="text-right text-xs">
                <p className="font-mono font-bold">{row.remainingQty} left</p>
                <p className="text-text-muted">{inr(row.costPaise)} cost</p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function MedicineScreen() {
  const [session, setSession] = useState<Session | null | "loading">("loading");
  const [expiry, setExpiry] = useState<ExpiryClassification | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // receive-batch form
  const [barcode, setBarcode] = useState("");
  const [batchNo, setBatchNo] = useState("");
  const [expiryDate, setExpiryDate] = useState("");
  const [quantity, setQuantity] = useState("");
  const [cost, setCost] = useState("");
  const [allowExpired, setAllowExpired] = useState(false);

  // register export
  const [registerFrom, setRegisterFrom] = useState("");
  const [registerTo, setRegisterTo] = useState("");

  const loadSession = useCallback(async () => {
    try {
      const res = await fetch("/api/counter/session");
      if (res.status === 401) {
        setSession(null);
        return;
      }
      const body = await res.json();
      setSession({ actorId: body.actorId, role: body.role, deviceId: body.deviceId });
    } catch {
      setSession(null);
    }
  }, []);

  const loadBatches = useCallback(async () => {
    try {
      const body = await api<{ expiry: ExpiryClassification }>("/api/counter/owner/batches");
      setExpiry(body.expiry);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load batches.");
    }
  }, []);

  useEffect(() => {
    const id = window.setTimeout(() => void loadSession(), 0);
    return () => window.clearTimeout(id);
  }, [loadSession]);

  useEffect(() => {
    if (session === null || session === "loading") return;
    const id = window.setTimeout(() => void loadBatches(), 0);
    return () => window.clearTimeout(id);
  }, [session, loadBatches]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Operation failed.");
    } finally {
      setBusy(false);
    }
  };

  const receiveBatch = () =>
    run(async () => {
      const qty = parseInt(quantity, 10);
      if (!Number.isInteger(qty) || qty <= 0) throw new Error("Enter a whole number quantity.");
      if (!barcode.trim()) throw new Error("Scan or type the item barcode.");
      if (!batchNo.trim()) throw new Error("Batch number is required.");
      if (!expiryDate) throw new Error("Expiry date is required.");
      const body = await api<{ batch: { batchNo: string; quantity: number } }>(
        "/api/counter/owner/batches",
        {
          method: "POST",
          body: JSON.stringify({
            barcode: barcode.trim(),
            batchNo: batchNo.trim(),
            expiryDate,
            quantity: qty,
            costPaise: cost ? parseRupees(cost) : undefined,
            allowExpired,
          }),
        }
      );
      setMessage(`Batch ${body.batch.batchNo} received (${body.batch.quantity} units).`);
      setBarcode("");
      setBatchNo("");
      setExpiryDate("");
      setQuantity("");
      setCost("");
      setAllowExpired(false);
      await loadBatches();
    });

  const exportRegister = () =>
    run(async () => {
      const params = new URLSearchParams({ register: "1" });
      if (registerFrom.trim()) params.set("from", registerFrom.trim());
      if (registerTo.trim()) params.set("to", registerTo.trim());
      const res = await fetch(`/api/counter/owner/batches?${params.toString()}`);
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new ApiError(body?.error ?? `Failed (${res.status})`, res.status);
      }
      const csv = await res.text();
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `schedule-h-register-${registerFrom || "all"}_${registerTo || "all"}.csv`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      setMessage("Schedule H/H1 register exported (CSV).");
    });

  if (session === "loading") {
    return <div className="flex min-h-dvh items-center justify-center text-sm text-text-muted">Loading…</div>;
  }
  if (session === null) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-4 px-6 text-center">
        <h1 className="font-display text-2xl font-extrabold text-text">Medicines</h1>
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
          <h1 className="font-display text-lg font-extrabold">Medicines</h1>
          <span className="rounded-full bg-surface-subtle px-2.5 py-1 text-[11px] font-semibold capitalize">
            {session.role}
          </span>
        </div>
        <div className="flex gap-2">
          <a href="/inventory" className="inline-flex h-11 items-center rounded-xl border border-border px-4 text-xs font-semibold">
            Inventory
          </a>
          <a href="/counter" className="inline-flex h-11 items-center rounded-xl border border-border px-4 text-xs font-semibold">
            Counter
          </a>
        </div>
      </header>

      <main className="mx-auto max-w-4xl space-y-4 p-4">
        <div role="alert" className="rounded-2xl border-2 border-coral bg-coral/10 px-4 py-3">
          <p className="text-sm font-extrabold uppercase tracking-wide text-coral">Compliance warning</p>
          <p className="mt-1 text-sm font-semibold">
            Do not enable until a registered pharmacist and a chartered accountant approve the rules.
          </p>
          <p className="mt-1 text-xs text-text-muted">
            Schedule H/H1 billing, batch/expiry handling, FEFO and the register export are legal-record
            features. The prescriber and pharmacist columns are placeholders for manual signatures.
          </p>
        </div>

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

        <div className="grid gap-4 lg:grid-cols-2">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void receiveBatch();
            }}
            className="space-y-3 rounded-2xl border border-border bg-surface-elevated p-4"
          >
            <h2 className="font-display text-lg font-bold">Receive batch</h2>
            <input
              autoFocus
              value={barcode}
              onChange={(e) => setBarcode(e.target.value)}
              placeholder="Scan or type barcode"
              className="h-12 w-full rounded-xl border border-border bg-surface px-3 font-mono text-sm"
            />
            <div className="grid gap-2 sm:grid-cols-2">
              <input
                value={batchNo}
                onChange={(e) => setBatchNo(e.target.value)}
                placeholder="Batch number"
                className="h-11 rounded-xl border border-border bg-surface px-3 font-mono text-sm"
              />
              <input
                type="date"
                value={expiryDate}
                onChange={(e) => setExpiryDate(e.target.value)}
                aria-label="Expiry date"
                className="h-11 rounded-xl border border-border bg-surface px-3 text-sm"
              />
              <input
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                placeholder="Units received"
                inputMode="numeric"
                className="h-11 rounded-xl border border-border bg-surface px-3 text-sm"
              />
              <input
                value={cost}
                onChange={(e) => setCost(e.target.value)}
                placeholder="Unit cost ₹ (optional)"
                inputMode="decimal"
                className="h-11 rounded-xl border border-border bg-surface px-3 text-sm"
              />
            </div>
            <label className="flex items-center gap-2 text-xs font-semibold text-text-muted">
              <input
                type="checkbox"
                checked={allowExpired}
                onChange={(e) => setAllowExpired(e.target.checked)}
                className="h-4 w-4"
              />
              Allow an already-expired batch (quarantine / damage intake only)
            </label>
            <button
              type="submit"
              disabled={busy}
              className="h-11 rounded-xl bg-coral px-5 text-xs font-bold text-ink disabled:opacity-50"
            >
              {busy ? "Posting…" : "Receive batch"}
            </button>
          </form>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void exportRegister();
            }}
            className="space-y-3 rounded-2xl border border-border bg-surface-elevated p-4"
          >
            <h2 className="font-display text-lg font-bold">Schedule H/H1 register</h2>
            <p className="text-xs text-text-muted">
              CSV of Rx-required sale lines (invoice, IST date, customer, item, batch, qty, prescriber and
              pharmacist signature columns). Leave the dates blank for everything.
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              <input
                type="date"
                value={registerFrom}
                onChange={(e) => setRegisterFrom(e.target.value)}
                aria-label="Register from date"
                className="h-11 rounded-xl border border-border bg-surface px-3 text-sm"
              />
              <input
                type="date"
                value={registerTo}
                onChange={(e) => setRegisterTo(e.target.value)}
                aria-label="Register to date"
                className="h-11 rounded-xl border border-border bg-surface px-3 text-sm"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="h-11 rounded-xl border border-border bg-surface px-5 text-xs font-bold disabled:opacity-50"
            >
              {busy ? "Working…" : "Export register CSV"}
            </button>
          </form>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-lg font-bold">Batches by expiry</h2>
          {expiry ? (
            <p className="text-xs text-text-muted">
              As of {expiry.asOf} · near-expiry horizon {expiry.withinDays} days · {expiry.counts.total} batches
            </p>
          ) : null}
        </div>

        {expiry ? (
          <div className="space-y-4">
            <BatchGroup
              title="Expired"
              hint="Remove from sale immediately; quarantine and return to the supplier."
              rows={expiry.expired}
              tone="expired"
            />
            <BatchGroup
              title="Near expiry"
              hint={`Expiring within ${expiry.withinDays} days (including today).`}
              rows={expiry.expiringSoon}
              tone="expiring"
            />
            <BatchGroup title="OK" hint="Beyond the near-expiry horizon." rows={expiry.ok} tone="ok" />
          </div>
        ) : (
          <p className="rounded-2xl border border-border bg-surface-elevated p-6 text-center text-sm text-text-muted">
            No batches yet. Receive one above.
          </p>
        )}
      </main>
    </div>
  );
}
