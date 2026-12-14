"use client";

/**
 * Automation & email settings screen.
 *
 * Persistence is the API route (lib/notifications/mailer/settings on the
 * server, in-memory + env-seeded) — this component only mirrors the JSON
 * contract locally; it does not import any server mailer code. Saving
 * recipients/schedule and sending a test email are owner-only
 * (counter:settings); previewing and sending today's closing need
 * counter:reports. Errors from the API are shown honestly, including 403s.
 *
 * Auto-sending supplier orders stays OFF (locked rule below) — purchase
 * orders are drafts a person reviews and shares manually.
 */

import { useCallback, useEffect, useState } from "react";
import { formatPaise } from "@/lib/billing/money";

interface Session {
  actorId: string;
  role: "owner" | "manager" | "cashier";
  deviceId: string | null;
}

interface LastSend {
  action: "send-test" | "send-daily";
  ok: boolean;
  at: string;
  messageId?: string;
  error?: string;
  day?: string;
}

interface Settings {
  recipients: string[];
  schedule: string;
  dailyClosingEnabled: boolean;
  purchaseListEnabled: boolean;
  lastSend: LastSend | null;
}

interface Rule {
  id: string;
  label: string;
  description: string;
  enabled: boolean;
  lockedOff: boolean;
}

interface DeadStockRow {
  itemId: string;
  name: string;
  onHand: number;
  reserved: number;
  available: number;
  costPaise: number;
  valuePaise: number;
  costKnown: boolean;
  lastSoldIstDay: string | null;
  daysSinceLastSale: number | null;
}

interface DeadStockAlert {
  asOf: string;
  windowDays: number;
  from: string;
  to: string;
  count: number;
  totalOnHandUnits: number;
  totalValuePaise: number;
  rows: DeadStockRow[];
}

interface ExpiryWatchRow {
  batchId: string;
  itemId: string;
  itemName: string | null;
  batchNo: string;
  expiryDate: string;
  remainingQty: number;
  costPaise: number;
  valuePaise: number;
  daysUntilExpiry: number;
  status: "expired" | "expiring_soon";
}

interface ExpiryWatchAlert {
  available: boolean;
  medicineModule: boolean;
  asOf: string;
  withinDays: number;
  count: number;
  expiredCount: number;
  expiringSoonCount: number;
  totalValuePaise: number;
  notice: string | null;
  rows: ExpiryWatchRow[];
}

interface AutomationAlerts {
  generatedAt: string;
  today: string;
  deadStock: DeadStockAlert | null;
  expiryWatch: ExpiryWatchAlert | null;
  notice: string | null;
}

interface SettingsResponse {
  settings: Settings;
  rules: Rule[];
  mailer: { mode: "live" | "mock"; configured: boolean; missing: string[]; from: string; recipients: string[] };
  automationEnabled: boolean;
  /** Present on GET only; POST settings responses omit it. */
  alerts?: AutomationAlerts | null;
}

interface PreviewResponse {
  day: string;
  subject: string;
  text: string;
  sent: boolean;
}

interface SendResponse {
  ok: boolean;
  skipped?: boolean;
  reason?: string;
  messageId?: string | null;
  error?: string | null;
  mode?: string;
  lastSend?: LastSend | null;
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

const RULE_TOGGLES: Record<string, "dailyClosingEnabled" | "purchaseListEnabled" | null> = {
  "daily-closing-email": "dailyClosingEnabled",
  "purchase-list-email-manual": "purchaseListEnabled",
  "supplier-orders-auto-send": null,
};

export function AutomationScreen() {
  const [session, setSession] = useState<Session | null | "loading">("loading");
  const [rules, setRules] = useState<Rule[]>([]);
  const [mailerMode, setMailerMode] = useState<"live" | "mock" | null>(null);
  const [missingEnv, setMissingEnv] = useState<string[]>([]);
  const [recipientsText, setRecipientsText] = useState("");
  const [schedule, setSchedule] = useState("21:30");
  const [dailyClosingEnabled, setDailyClosingEnabled] = useState(false);
  const [purchaseListEnabled, setPurchaseListEnabled] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const [lastSend, setLastSend] = useState<LastSend | null>(null);
  const [alerts, setAlerts] = useState<AutomationAlerts | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const applySettings = useCallback((payload: SettingsResponse) => {
    setRules(payload.rules);
    setMailerMode(payload.mailer.mode);
    setMissingEnv(payload.mailer.missing);
    setRecipientsText(payload.settings.recipients.join(", "));
    setSchedule(payload.settings.schedule);
    setDailyClosingEnabled(payload.settings.dailyClosingEnabled);
    setPurchaseListEnabled(payload.settings.purchaseListEnabled);
    setLastSend(payload.settings.lastSend);
    // Alerts ride on GET only; a settings POST must not blank them.
    if (payload.alerts !== undefined) setAlerts(payload.alerts);
  }, []);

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

  const loadSettings = useCallback(async () => {
    try {
      const body = await api<SettingsResponse>("/api/counter/owner/automation");
      applySettings(body);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load automation settings.");
    }
  }, [applySettings]);

  useEffect(() => {
    const id = window.setTimeout(() => void loadSession(), 0);
    return () => window.clearTimeout(id);
  }, [loadSession]);

  useEffect(() => {
    if (session === null || session === "loading") return;
    const id = window.setTimeout(() => void loadSettings(), 0);
    return () => window.clearTimeout(id);
  }, [session, loadSettings]);

  const toggleRule = async (rule: Rule, enabled: boolean) => {
    const field = RULE_TOGGLES[rule.id];
    if (!field || rule.lockedOff) return;
    if (field === "dailyClosingEnabled") setDailyClosingEnabled(enabled);
    else setPurchaseListEnabled(enabled);
    setRules((prev) => prev.map((r) => (r.id === rule.id ? { ...r, enabled } : r)));
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const body = await api<SettingsResponse>("/api/counter/owner/automation", {
        method: "POST",
        body: JSON.stringify({ action: "update-settings", [field]: enabled }),
      });
      applySettings(body);
      setMessage(enabled ? `${rule.label} turned on.` : `${rule.label} turned off.`);
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 403
          ? "Only the owner can change automation settings."
          : err instanceof Error
            ? err.message
            : "Could not save the setting."
      );
      await loadSettings();
    } finally {
      setBusy(false);
    }
  };

  const saveRecipientsAndSchedule = async () => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const body = await api<SettingsResponse>("/api/counter/owner/automation", {
        method: "POST",
        body: JSON.stringify({
          action: "update-settings",
          recipientsText,
          schedule,
        }),
      });
      applySettings(body);
      setMessage("Recipients and schedule saved on the server for this session.");
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 403
          ? "Only the owner can change recipients and schedule."
          : err instanceof Error
            ? err.message
            : "Could not save settings."
      );
    } finally {
      setBusy(false);
    }
  };

  const runPreview = async () => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const body = await api<PreviewResponse>("/api/counter/owner/automation", {
        method: "POST",
        body: JSON.stringify({ action: "preview" }),
      });
      setPreview(`${body.subject}\n\n${body.text}`);
      setMessage(`Preview for ${body.day} rendered — nothing was sent.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not render the preview.");
    } finally {
      setBusy(false);
    }
  };

  const sendTest = async () => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const body = await api<SendResponse>("/api/counter/owner/automation", {
        method: "POST",
        body: JSON.stringify({ action: "send-test" }),
      });
      if (body.lastSend) setLastSend(body.lastSend);
      if (body.ok) {
        setMessage(
          body.mode === "mock"
            ? "Test email captured in mock mode (no real email sent). Check the server log / outbox."
            : "Test email sent to the configured recipients."
        );
      } else {
        setError(body.error ?? "Test email failed.");
      }
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 403
          ? "Only the owner can send a test email."
          : err instanceof Error
            ? err.message
            : "Could not send the test email."
      );
    } finally {
      setBusy(false);
    }
  };

  const sendDailyNow = async () => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const body = await api<SendResponse>("/api/counter/owner/automation", {
        method: "POST",
        body: JSON.stringify({ action: "send-daily", force: true }),
      });
      if (body.lastSend) setLastSend(body.lastSend);
      if (body.skipped) {
        setMessage(`Daily closing skipped (${body.reason ?? "skipped"}) — no email sent.`);
      } else if (body.ok) {
        setMessage(
          body.mode === "mock"
            ? "Daily closing captured in mock mode (no real email sent)."
            : "Daily closing email sent to the configured recipients."
        );
      } else {
        setError(body.error ?? "Daily closing send failed.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send the daily closing.");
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
        <h1 className="font-display text-2xl font-extrabold text-text">Automation &amp; email</h1>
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
          <h1 className="font-display text-lg font-extrabold">Automation &amp; email</h1>
          <span className="rounded-full bg-surface-subtle px-2.5 py-1 text-[11px] font-semibold capitalize">
            {session.role}
          </span>
          {mailerMode ? (
            <span className="rounded-full border border-border px-2.5 py-1 text-[11px] font-semibold">
              {mailerMode === "live" ? "Live Gmail SMTP" : "Mock mode — no real email"}
            </span>
          ) : null}
        </div>
        <div className="flex items-center gap-2">
          <a href="/inventory" className="inline-flex h-11 items-center rounded-xl border border-border px-4 text-xs font-semibold">
            Inventory
          </a>
          <a href="/inventory/reorder" className="inline-flex h-11 items-center rounded-xl border border-border px-4 text-xs font-semibold">
            Reorder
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

        <p role="status" className="rounded-xl border border-coral/40 bg-coral/10 px-3 py-2 text-xs font-semibold">
          Auto-sending supplier orders stays OFF. Purchase orders are drafts — review them in
          Reorder and share them yourself. This page handles the daily closing email plus
          read-only computed alerts below — alerts are calculated on this page and send nothing.
        </p>

        {mailerMode === "mock" ? (
          <p className="rounded-xl border border-border bg-surface-elevated px-3 py-2 text-xs text-text-muted">
            Gmail credentials are not configured on this deployment, so emails are captured in
            mock mode and logged instead of delivered.
            {missingEnv.length > 0 ? ` Missing env: ${missingEnv.join(", ")}.` : ""}
          </p>
        ) : null}

        <section className="space-y-3 rounded-3xl border border-border bg-surface-elevated p-4" aria-label="Automation rules">
          <h2 className="font-display text-base font-bold">Rules</h2>
          <p className="text-[11px] text-text-muted">
            Settings are saved on the server via the automation API (in-memory for this
            deployment, seeded from environment at startup). Only the owner can change
            recipients, schedule and toggles.
          </p>
          <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
            {rules.length === 0 ? (
              <li className="px-4 py-6 text-center text-sm text-text-muted">Loading rules…</li>
            ) : (
              rules.map((rule) => (
                <li key={rule.id} className="flex flex-wrap items-start gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold">
                      {rule.label}{" "}
                      {rule.lockedOff ? (
                        <span className="rounded-full border border-coral/50 bg-coral/10 px-2 py-0.5 text-[10px] font-bold uppercase">
                          Always off
                        </span>
                      ) : null}
                    </p>
                    <p className="mt-1 text-xs text-text-muted">{rule.description}</p>
                  </div>
                  <label className="flex items-center gap-2 text-xs font-semibold">
                    <input
                      type="checkbox"
                      checked={rule.enabled}
                      disabled={busy || rule.lockedOff}
                      onChange={(e) => void toggleRule(rule, e.target.checked)}
                      aria-label={rule.label}
                      className="h-5 w-5 accent-pine"
                    />
                    {rule.lockedOff ? "Off (locked)" : rule.enabled ? "On" : "Off"}
                  </label>
                </li>
              ))
            )}
          </ul>
          <p className="text-[11px] text-text-muted">
            Daily closing currently {dailyClosingEnabled ? "on" : "off"} · purchase-list email{" "}
            {purchaseListEnabled ? "on" : "off"} (manual only).
          </p>
        </section>

        <section className="space-y-3 rounded-3xl border border-border bg-surface-elevated p-4" aria-label="Computed alerts">
          <h2 className="font-display text-base font-bold">Computed alerts</h2>
          <p className="text-[11px] text-text-muted">
            Calculated from live counter data when this page loads — read-only, with no separate
            toggle yet. Nothing is sent by these alerts; the toggles above still control only the
            closing and purchase-list emails. Cash-variance alerts cannot be shown yet because the
            repository exposes only the open cash session, not closed ones.
          </p>
          {alerts === null ? (
            <p className="text-sm text-text-muted">Loading computed alerts…</p>
          ) : alerts.notice ? (
            <p role="alert" className="rounded-xl border border-coral/50 bg-coral/10 px-3 py-2 text-xs font-semibold">
              {alerts.notice}
            </p>
          ) : (
            <>
              <div className="rounded-2xl border border-border bg-surface p-4" aria-label="Dead stock alert">
                {alerts.deadStock ? (
                  <>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-bold">
                        Dead stock — no sale in last {alerts.deadStock.windowDays} days
                      </h3>
                      <span className="rounded-full bg-surface-subtle px-2.5 py-1 text-[11px] font-semibold">
                        {alerts.deadStock.count} item{alerts.deadStock.count === 1 ? "" : "s"}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-text-muted">
                      {alerts.deadStock.totalOnHandUnits} units on hand ·{" "}
                      {formatPaise(alerts.deadStock.totalValuePaise)} locked at cost (on-hand × cost) ·{" "}
                      {alerts.deadStock.from} to {alerts.deadStock.to} IST, finalized sales only.
                    </p>
                    {alerts.deadStock.rows.length === 0 ? (
                      <p className="mt-2 text-sm text-text-muted">No dead stock in this window.</p>
                    ) : (
                      <ul className="mt-2 divide-y divide-border">
                        {alerts.deadStock.rows.map((row) => (
                          <li key={row.itemId} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2">
                            <span className="min-w-0 flex-1 truncate text-sm font-semibold">{row.name}</span>
                            <span className="text-xs text-text-muted">
                              {row.onHand} on hand · {formatPaise(row.valuePaise)}
                              {row.costKnown ? "" : " · cost unknown"}
                            </span>
                            <span className="text-xs text-text-muted">
                              {row.lastSoldIstDay === null
                                ? "no recorded sale"
                                : `last sold ${row.lastSoldIstDay} (${row.daysSinceLastSale}d ago)`}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                    {alerts.deadStock.count > alerts.deadStock.rows.length ? (
                      <p className="mt-1 text-[11px] text-text-muted">
                        Showing top {alerts.deadStock.rows.length} of {alerts.deadStock.count} by value locked.
                      </p>
                    ) : null}
                  </>
                ) : (
                  <p className="text-sm text-text-muted">Dead stock could not be calculated.</p>
                )}
              </div>

              <div className="rounded-2xl border border-border bg-surface p-4" aria-label="Expiry watch alert">
                {alerts.expiryWatch === null ? (
                  <p className="text-sm text-text-muted">Expiry watch could not be calculated.</p>
                ) : alerts.expiryWatch.available ? (
                  <>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-bold">
                        Expiry watch — expiring within {alerts.expiryWatch.withinDays} days
                      </h3>
                      <span className="rounded-full bg-surface-subtle px-2.5 py-1 text-[11px] font-semibold">
                        {alerts.expiryWatch.count} batch{alerts.expiryWatch.count === 1 ? "" : "es"}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-text-muted">
                      {alerts.expiryWatch.expiredCount} expired · {alerts.expiryWatch.expiringSoonCount} expiring
                      soon · {formatPaise(alerts.expiryWatch.totalValuePaise)} at batch cost · as of{" "}
                      {alerts.expiryWatch.asOf}.
                    </p>
                    {alerts.expiryWatch.rows.length === 0 ? (
                      <p className="mt-2 text-sm text-text-muted">No batches are expiring soon.</p>
                    ) : (
                      <ul className="mt-2 divide-y divide-border">
                        {alerts.expiryWatch.rows.map((row) => (
                          <li key={row.batchId} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2">
                            <span className="min-w-0 flex-1 truncate text-sm font-semibold">
                              {row.itemName ?? "(unknown item)"} · batch {row.batchNo}
                            </span>
                            <span className="text-xs text-text-muted">
                              expires {row.expiryDate} ·{" "}
                              {row.daysUntilExpiry < 0
                                ? `expired ${-row.daysUntilExpiry}d ago`
                                : row.daysUntilExpiry === 0
                                  ? "expires today"
                                  : `in ${row.daysUntilExpiry}d`}{" "}
                              · {row.remainingQty} left · {formatPaise(row.valuePaise)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                    {alerts.expiryWatch.count > alerts.expiryWatch.rows.length ? (
                      <p className="mt-1 text-[11px] text-text-muted">
                        Showing nearest-expiry {alerts.expiryWatch.rows.length} of {alerts.expiryWatch.count}{" "}
                        batches.
                      </p>
                    ) : null}
                  </>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-bold">
                        Expiry watch — expiring within {alerts.expiryWatch.withinDays} days
                      </h3>
                      <span className="rounded-full border border-border px-2.5 py-1 text-[11px] font-semibold">
                        Available with medicines module
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-text-muted">
                      {alerts.expiryWatch.notice ??
                        "Expiry watch is available with the medicines module (MEDICINE_MODULE=true). Batches were not checked, so no rows are shown."}
                    </p>
                  </>
                )}
              </div>
            </>
          )}
        </section>

        <section className="space-y-3 rounded-3xl border border-border bg-surface-elevated p-4" aria-label="Email recipients and schedule">
          <h2 className="font-display text-base font-bold">Recipients &amp; schedule</h2>
          <label className="flex flex-col gap-1 text-[11px] font-semibold text-text-muted">
            Email recipients (comma-separated)
            <input
              value={recipientsText}
              onChange={(e) => setRecipientsText(e.target.value)}
              placeholder="owner@example.com, manager@example.com"
              className="h-11 w-full rounded-xl border border-border bg-surface px-3 text-sm text-text"
            />
          </label>
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-1 text-[11px] font-semibold text-text-muted">
              Daily closing time (Asia/Kolkata)
              <input
                type="time"
                value={schedule}
                onChange={(e) => setSchedule(e.target.value)}
                className="h-11 w-36 rounded-xl border border-border bg-surface px-3 text-sm text-text"
              />
            </label>
            <button
              type="button"
              onClick={() => void saveRecipientsAndSchedule()}
              disabled={busy}
              className="inline-flex h-11 items-center rounded-xl bg-coral px-5 text-xs font-bold text-ink disabled:opacity-50"
            >
              {busy ? "Saving…" : "Save recipients & schedule"}
            </button>
            <p className="w-full text-[11px] text-text-muted">
              The time is a label for the host cron — set the same time in Task Scheduler /
              crontab (see scripts/mailer/README.md). Saving requires the owner role.
            </p>
          </div>
        </section>

        <section className="space-y-3 rounded-3xl border border-border bg-surface-elevated p-4" aria-label="Preview and test">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-display text-base font-bold">Preview &amp; send</h2>
            <span className="flex-1" />
            <button
              type="button"
              onClick={() => void runPreview()}
              disabled={busy}
              className="inline-flex h-11 items-center rounded-xl border border-border px-4 text-xs font-semibold disabled:opacity-50"
            >
              Preview daily closing
            </button>
            <button
              type="button"
              onClick={() => void sendTest()}
              disabled={busy}
              className="inline-flex h-11 items-center rounded-xl border border-border px-4 text-xs font-semibold disabled:opacity-50"
            >
              Send test email
            </button>
            <button
              type="button"
              onClick={() => void sendDailyNow()}
              disabled={busy}
              className="inline-flex h-11 items-center rounded-xl bg-pine px-4 text-xs font-bold text-cream disabled:opacity-50"
            >
              Send daily closing now
            </button>
          </div>
          {preview ? (
            <textarea
              readOnly
              value={preview}
              rows={Math.min(16, Math.max(6, preview.split("\n").length))}
              aria-label="Daily closing email preview"
              className="w-full rounded-2xl border border-border bg-surface px-3 py-2 font-mono text-xs leading-relaxed text-text"
            />
          ) : (
            <p className="text-xs text-text-muted">Preview renders today&apos;s closing email without sending anything.</p>
          )}
          {lastSend ? (
            <p className="text-xs text-text-muted">
              Last send: {lastSend.action} at {lastSend.at} — {lastSend.ok ? "ok" : "failed"}
              {lastSend.messageId ? ` (${lastSend.messageId})` : ""}
              {lastSend.error ? ` — ${lastSend.error}` : ""}
              {lastSend.day ? ` · day ${lastSend.day}` : ""}
            </p>
          ) : (
            <p className="text-xs text-text-muted">No email has been sent from this page yet.</p>
          )}
        </section>
      </main>
    </div>
  );
}
