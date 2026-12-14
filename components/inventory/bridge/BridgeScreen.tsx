"use client";

import React, { useCallback, useEffect, useState } from "react";

interface BridgeUnmatched {
  id: string;
  name: string;
  reason: string;
  hint: string;
}

interface BridgeStatus {
  counterEnabled: boolean;
  safetyBuffer: number;
  storefrontCount: number;
  counterItemCount: number;
  mappedCount: number;
  unmatchedCount: number;
  unmatched: BridgeUnmatched[];
}

async function loadBridgeStatus(): Promise<BridgeStatus> {
  const res = await fetch("/api/counter/owner/bridge", { headers: { Accept: "application/json" } });
  const body = (await res.json().catch(() => null)) as BridgeStatus & { error?: string } | null;
  if (!res.ok) {
    throw new Error(
      res.status === 401
        ? "Sign in required (owner or manager counter session)."
        : res.status === 404
          ? "Bridge API not found — COUNTER_ENABLED is off on this deployment."
          : body?.error ?? `Could not load bridge status (${res.status}).`
    );
  }
  if (!body) throw new Error("Empty response from the bridge API.");
  return body;
}

/**
 * Owner screen for the website bridge: flag status, safety buffer, mapping
 * counts and the storefront products that have no counter item yet.
 * `counterEnabled` comes from the server page so the flag state is visible
 * even while the flag-gated API has no surface (404).
 */
export function BridgeScreen({ counterEnabled }: { counterEnabled: boolean }) {
  const [status, setStatus] = useState<BridgeStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setStatus(await loadBridgeStatus());
      setError(null);
    } catch (err) {
      setStatus(null);
      setError(err instanceof Error ? err.message : "Could not load bridge status.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const id = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(id);
  }, [load]);

  return (
    <div className="min-h-dvh bg-surface text-text">
      <main className="mx-auto max-w-4xl space-y-4 p-4">
        <header className="space-y-1">
          <h1 className="font-display text-2xl font-extrabold">Website bridge</h1>
          <p className="text-sm text-text-muted">
            Storefront orders reserve counter stock; cancelling releases it and delivery converts it
            to a sale. Products with no counter mapping are never reserved and never block an order —
            they are listed here so the owner can fix the mapping.
          </p>
        </header>

        <section aria-label="Bridge status" className="rounded-2xl border border-border bg-surface-elevated p-4">
          <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            <div>
              <dt className="text-text-muted">Bridge flag</dt>
              <dd className="font-semibold">
                {status ? (status.counterEnabled ? "On" : "Off") : counterEnabled ? "On" : "Off"}
              </dd>
            </div>
            <div>
              <dt className="text-text-muted">Safety buffer</dt>
              <dd className="font-semibold">{status ? `${status.safetyBuffer} units` : "—"}</dd>
            </div>
            <div>
              <dt className="text-text-muted">Mapped products</dt>
              <dd className="font-semibold">
                {status ? `${status.mappedCount} / ${status.storefrontCount}` : "—"}
              </dd>
            </div>
            <div>
              <dt className="text-text-muted">Counter items</dt>
              <dd className="font-semibold">{status ? status.counterItemCount : "—"}</dd>
            </div>
          </dl>
          <p className="mt-3 text-xs text-text-muted">
            A mapped product at or below the safety buffer is shown out of stock on the storefront.
            Counter prices never change storefront prices.
          </p>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="mt-3 inline-flex h-10 items-center rounded-xl border border-border bg-surface px-4 text-sm font-semibold disabled:opacity-60"
          >
            {loading ? "Checking…" : "Refresh"}
          </button>
        </section>

        {error ? (
          <p role="alert" className="rounded-xl border border-border bg-surface-elevated p-3 text-sm">
            {error}
          </p>
        ) : null}

        {status && status.unmatchedCount === 0 ? (
          <p className="rounded-xl border border-border bg-surface-elevated p-3 text-sm">
            Every storefront product is mapped to a counter item.
          </p>
        ) : null}

        {status && status.unmatched.length > 0 ? (
          <section aria-label="Unmatched storefront products" className="space-y-2">
            <h2 className="font-display text-lg font-bold">
              Unmatched storefront products ({status.unmatchedCount})
            </h2>
            <ul className="space-y-2">
              {status.unmatched.map((item) => (
                <li key={item.id} className="rounded-xl border border-border bg-surface-elevated p-3 text-sm">
                  <p className="font-semibold">
                    {item.name} <span className="font-mono text-xs font-normal text-text-muted">{item.id}</span>
                  </p>
                  <p className="mt-1 text-text-muted">{item.reason}</p>
                  <p className="mt-1 text-text-muted">{item.hint}</p>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </main>
    </div>
  );
}
