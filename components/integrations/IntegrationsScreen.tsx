"use client";

import { useCallback, useEffect, useState } from "react";
import { formatPaise } from "@/lib/billing/money";
import {
  DEFAULT_FIELD_WINNERS,
  type ConflictRecord,
  type ConnectorHealth,
  type FieldWinner,
  type FieldWinners,
  type SyncableField,
} from "@/lib/integrations/types";

interface Session {
  actorId: string;
  role: "owner" | "manager" | "cashier";
  deviceId: string | null;
}

interface MappingRow {
  externalId: string;
  localId: string;
  localName: string | null;
  barcode: string | null;
  lastSyncedAt: string | null;
}

interface StatusResponse {
  mode: "mock";
  health: ConnectorHealth;
  automationEnabled: boolean;
  fieldWinners: FieldWinners;
  lastSyncAt: string | null;
  counts: {
    mapped: number;
    remoteProducts: number;
    conflicts: number;
    records: number;
    pendingRetries: number;
  };
  mappings: MappingRow[];
  conflicts: ConflictRecord[];
  records: unknown[];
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

const FIELD_LABELS: Record<SyncableField, string> = {
  price: "Price (MRP)",
  stock: "Stock",
  name: "Name",
};

const WINNER_OPTIONS: Array<{ value: FieldWinner; label: string; hint: string }> = [
  { value: "local", label: "Ours wins", hint: "keep counter value, push it out" },
  { value: "remote", label: "Theirs wins", hint: "apply external value here" },
];

function renderConflictValue(conflict: ConflictRecord, value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (conflict.field === "price" && typeof value === "number") return formatPaise(value);
  if (typeof value === "number" || typeof value === "string") return String(value);
  return JSON.stringify(value);
}

export function IntegrationsScreen() {
  const [session, setSession] = useState<Session | null | "loading">("loading");
  const [status, setStatus] = useState<StatusResponse | null>(null);
  const [winners, setWinners] = useState<FieldWinners>({ ...DEFAULT_FIELD_WINNERS });
  const [busy, setBusy] = useState(false);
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

  const loadStatus = useCallback(async () => {
    try {
      const body = await api<StatusResponse>("/api/counter/owner/integrations");
      setStatus(body);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load integration status.");
    }
  }, []);

  useEffect(() => {
    const id = window.setTimeout(() => void loadSession(), 0);
    return () => window.clearTimeout(id);
  }, [loadSession]);

  useEffect(() => {
    if (session === null || session === "loading") return;
    const id = window.setTimeout(() => void loadStatus(), 0);
    return () => window.clearTimeout(id);
  }, [session, loadStatus]);

  const syncNow = async () => {
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      const body = await api<{ applied: number; skipped: number; duplicates: number; failed: number; pendingRetries: number }>(
        "/api/counter/owner/integrations",
        { method: "POST", body: JSON.stringify({ action: "sync-now" }) },
      );
      setMessage(
        `Sync done (mock): ${body.applied} applied, ${body.skipped} skipped, ${body.duplicates} duplicates ignored` +
          (body.failed > 0 ? `, ${body.failed} failed (${body.pendingRetries} queued for retry)` : "") +
          ".",
      );
      await loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sync failed.");
    } finally {
      setBusy(false);
    }
  };

  if (session === "loading") {
    return <div className="flex min-h-dvh items-center justify-center text-sm text-text-muted">Loading…</div>;
  }
  if (session === null) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-4 px-6 text-center">
        <h1 className="font-display text-2xl font-extrabold text-text">Integrations</h1>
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

  const curlExample = [
    "curl -X POST https://YOUR-SHOP-HOST/api/counter/owner/integrations/webhook \\",
    '  -H "Content-Type: application/json" \\',
    '  -H "x-integration-signature: sha256=<HMAC-SHA256 hex of the raw body, keyed with INTEGRATION_WEBHOOK_SECRET>" \\',
    "  -d '{\"id\":\"evt_test_1\",\"type\":\"stock.updated\",\"externalId\":\"EXT-1001\",\"payload\":{\"quantity\":42}}'",
  ].join("\n");

  return (
    <div className="min-h-dvh bg-surface text-text">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-surface-elevated px-4 py-3">
        <div className="flex items-center gap-3">
          <h1 className="font-display text-lg font-extrabold">Integrations</h1>
          <span className="rounded-full border border-coral/60 bg-coral/15 px-2.5 py-1 text-[11px] font-bold uppercase text-ink">
            Mock
          </span>
          <span className="rounded-full bg-surface-subtle px-2.5 py-1 text-[11px] font-semibold capitalize">
            {session.role}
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
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-base font-bold">Medical software sync</h2>
            <button
              type="button"
              onClick={() => void syncNow()}
              disabled={busy}
              className="inline-flex h-11 items-center rounded-xl bg-coral px-5 text-xs font-bold text-ink disabled:opacity-50"
            >
              {busy ? "Syncing…" : "Sync now"}
            </button>
          </div>
          <p className="text-xs text-text-muted">
            Mock connector only — in-memory seed catalogue, zero network calls. A real
            connector replaces it once the client&apos;s specification arrives (see
            lib/integrations/README.md checklist).
          </p>
          {status ? (
            <dl className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
              <div className="rounded-xl border border-border bg-surface px-3 py-2">
                <dt className="font-semibold text-text-muted">Health</dt>
                <dd className="mt-0.5 font-bold">{status.health.ok ? "OK" : "Down"} · {status.health.mode}</dd>
              </div>
              <div className="rounded-xl border border-border bg-surface px-3 py-2">
                <dt className="font-semibold text-text-muted">Mapped items</dt>
                <dd className="mt-0.5 font-bold">{status.counts.mapped}</dd>
              </div>
              <div className="rounded-xl border border-border bg-surface px-3 py-2">
                <dt className="font-semibold text-text-muted">External products</dt>
                <dd className="mt-0.5 font-bold">{status.counts.remoteProducts}</dd>
              </div>
              <div className="rounded-xl border border-border bg-surface px-3 py-2">
                <dt className="font-semibold text-text-muted">Conflicts · retries</dt>
                <dd className="mt-0.5 font-bold">
                  {status.counts.conflicts} · {status.counts.pendingRetries}
                </dd>
              </div>
            </dl>
          ) : (
            <p className="text-xs text-text-muted">Loading status…</p>
          )}
          {status?.lastSyncAt ? (
            <p className="text-[11px] text-text-muted">Last sync (UTC): {status.lastSyncAt}</p>
          ) : null}
          {status?.health.message ? (
            <p className="text-[11px] text-text-muted">{status.health.message}</p>
          ) : null}
        </section>

        <section className="space-y-3 rounded-3xl border border-border bg-surface-elevated p-4">
          <h2 className="font-display text-base font-bold">When values differ, who wins?</h2>
          <p className="text-xs text-text-muted">
            Per field group. These toggles apply to this screen session only —
            persistence needs the Postgres settings table (lead-owned migration;
            see the A11 note in BUILD/mailbox/ORCHESTRATOR.md). Until then the
            server uses its defaults: ours wins for price, stock, and name.
          </p>
          <div className="grid gap-2 sm:grid-cols-3">
            {(Object.keys(FIELD_LABELS) as SyncableField[]).map((field) => (
              <fieldset key={field} className="rounded-2xl border border-border bg-surface p-3">
                <legend className="px-1 text-[11px] font-bold uppercase text-text-muted">
                  {FIELD_LABELS[field]}
                </legend>
                <div className="mt-1 flex flex-col gap-1.5">
                  {WINNER_OPTIONS.map((option) => (
                    <label key={option.value} className="flex cursor-pointer items-start gap-2 text-xs">
                      <input
                        type="radio"
                        name={`winner-${field}`}
                        checked={winners[field] === option.value}
                        onChange={() => setWinners((prev) => ({ ...prev, [field]: option.value }))}
                        className="mt-0.5 h-4 w-4 accent-pine"
                      />
                      <span>
                        <span className="font-semibold">{option.label}</span>{" "}
                        <span className="text-text-muted">— {option.hint}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
            ))}
          </div>
        </section>

        <section className="space-y-2 rounded-3xl border border-border bg-surface-elevated p-4">
          <h2 className="font-display text-base font-bold">Item mapping</h2>
          {status && status.mappings.length > 0 ? (
            <div className="overflow-x-auto rounded-2xl border border-border bg-surface">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-border text-text-muted">
                    <th className="px-3 py-2 font-semibold">External id</th>
                    <th className="px-3 py-2 font-semibold">Our item</th>
                    <th className="px-3 py-2 font-semibold">Barcode</th>
                    <th className="px-3 py-2 font-semibold">Last sync (UTC)</th>
                  </tr>
                </thead>
                <tbody>
                  {status.mappings.map((row) => (
                    <tr key={row.externalId} className="border-b border-border last:border-0">
                      <td className="px-3 py-2 font-mono">{row.externalId}</td>
                      <td className="px-3 py-2">{row.localName ?? row.localId}</td>
                      <td className="px-3 py-2 font-mono">{row.barcode ?? "—"}</td>
                      <td className="px-3 py-2">{row.lastSyncedAt ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="rounded-2xl border border-border bg-surface px-4 py-6 text-center text-sm text-text-muted">
              Nothing mapped yet. Run “Sync now” — items matched by barcode (or
              pushed) appear here.
            </p>
          )}
        </section>

        <section className="space-y-2 rounded-3xl border border-border bg-surface-elevated p-4">
          <h2 className="font-display text-base font-bold">Conflict log</h2>
          {status && status.conflicts.length > 0 ? (
            <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
              {status.conflicts.map((conflict) => (
                <li key={conflict.id} className="px-4 py-3 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold capitalize">
                      {conflict.entity} · {conflict.field}
                    </span>
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase ${
                        conflict.winner === "local"
                          ? "border-pine/40 bg-mint/15"
                          : "border-coral/50 bg-coral/10"
                      }`}
                    >
                      {conflict.winner} won
                    </span>
                    <span className="font-mono text-text-muted">{conflict.externalId ?? conflict.localId ?? ""}</span>
                  </div>
                  <p className="mt-1 text-text-muted">
                    Ours: {renderConflictValue(conflict, conflict.localValue)} · Theirs:{" "}
                    {renderConflictValue(conflict, conflict.remoteValue)} · resolved{" "}
                    {conflict.resolvedAt}
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="rounded-2xl border border-border bg-surface px-4 py-6 text-center text-sm text-text-muted">
              No conflicts recorded yet. Differing prices or stock appear here with
              the winning side.
            </p>
          )}
        </section>

        <section className="space-y-2 rounded-3xl border border-border bg-surface-elevated p-4">
          <h2 className="font-display text-base font-bold">Webhook test helper</h2>
          <p className="text-xs text-text-muted">
            The receiver verifies an HMAC-SHA256 signature over the raw body using
            the server env secret named <code className="font-mono">INTEGRATION_WEBHOOK_SECRET</code>{" "}
            (value never shown here). Replays of the same event id are acknowledged
            without re-applying. Example (replace the placeholder signature with a
            real HMAC computed server-side):
          </p>
          <pre className="overflow-x-auto rounded-2xl border border-border bg-surface p-3 font-mono text-[11px] leading-relaxed">
            {curlExample}
          </pre>
        </section>
      </main>
    </div>
  );
}
