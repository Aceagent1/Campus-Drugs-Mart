"use client";

import React, { useCallback, useEffect, useState } from "react";

export type TeamMode = "practice" | "final";

interface CashierView {
  id: string;
  name: string;
  role: "manager" | "cashier";
  isActive: boolean;
  lockedUntil: string | null;
  createdAt: string;
}

interface DeviceView {
  id: string;
  name: string;
  invoicePrefix: string;
  isActive?: boolean;
  enrolledAt?: string;
}

interface SessionInfo {
  actorId: string;
  role: "owner" | "manager" | "cashier";
  deviceId: string | null;
  source?: string;
  devAutoLogin?: boolean;
}

class ApiError extends Error {
  status: number;
  code: string;
  constructor(message: string, status: number, code: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    throw new ApiError(
      (body as { error?: string } | null)?.error ?? `Request failed (${res.status})`,
      res.status,
      (body as { code?: string } | null)?.code ?? "ERROR"
    );
  }
  return body as T;
}

function isLocked(cashier: CashierView): boolean {
  return Boolean(cashier.lockedUntil && Date.parse(cashier.lockedUntil) > Date.now());
}

const inputClass =
  "h-11 w-full rounded-xl border border-border bg-surface px-3 text-sm text-text";
const pinInputClass =
  "h-11 w-full rounded-xl border border-border bg-surface px-3 text-center font-mono text-base tracking-[0.3em] text-text";
const labelClass = "block text-xs font-semibold text-text";
const primaryButtonClass =
  "h-11 rounded-xl bg-coral px-4 text-xs font-bold text-ink disabled:opacity-50";
const secondaryButtonClass =
  "inline-flex h-11 items-center rounded-xl border border-border px-4 text-xs font-semibold disabled:opacity-50";

export function TeamScreen({
  mode = "practice",
  isProduction = false,
}: {
  mode?: TeamMode;
  isProduction?: boolean;
}) {
  const [session, setSession] = useState<SessionInfo | null | "loading">("loading");
  const [cashiers, setCashiers] = useState<CashierView[]>([]);
  const [devices, setDevices] = useState<DeviceView[]>([]);
  const [devicesApiAvailable, setDevicesApiAvailable] = useState<boolean | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Create-cashier form
  const [newName, setNewName] = useState("");
  const [newRole, setNewRole] = useState<"manager" | "cashier">("cashier");
  const [newPin, setNewPin] = useState("");
  const [newPinConfirm, setNewPinConfirm] = useState("");

  // Per-cashier reset-PIN inputs
  const [resetPins, setResetPins] = useState<Record<string, string>>({});

  // Device enrolment form (+ first cashier required by the current
  // bootstrap endpoint until the owner/devices endpoint lands — see mailbox)
  const [deviceName, setDeviceName] = useState("");
  const [invoicePrefix, setInvoicePrefix] = useState("");
  const [firstCashierName, setFirstCashierName] = useState("");
  const [firstCashierPin, setFirstCashierPin] = useState("");
  const [enrolledSecret, setEnrolledSecret] = useState<string | null>(null);
  const [secretCopied, setSecretCopied] = useState(false);

  // Self PIN change
  const [currentPin, setCurrentPin] = useState("");
  const [newSelfPin, setNewSelfPin] = useState("");
  const [newSelfPinConfirm, setNewSelfPinConfirm] = useState("");

  const loadSession = useCallback(async () => {
    try {
      const res = await fetch("/api/counter/session");
      if (res.status === 401) {
        setSession(null);
        return;
      }
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.actorId) {
        setSession(null);
        return;
      }
      setSession({
        actorId: body.actorId,
        role: body.role,
        deviceId: body.deviceId ?? null,
        source: body.source,
        devAutoLogin: Boolean(body.devAutoLogin),
      });
    } catch {
      setSession(null);
    }
  }, []);

  const loadCashiers = useCallback(async () => {
    try {
      const body = await api<{ cashiers: CashierView[] }>("/api/counter/owner/cashiers");
      setCashiers(body.cashiers);
      setForbidden(false);
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) {
        setForbidden(true);
        setCashiers([]);
      } else {
        setError(err instanceof Error ? err.message : "Could not load the team.");
      }
    }
  }, []);

  const loadDevices = useCallback(async () => {
    try {
      const body = await api<{ devices: DeviceView[] }>("/api/counter/owner/devices");
      setDevices(body.devices);
      setDevicesApiAvailable(true);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        // Dedicated devices endpoint not wired yet (see BUILD/mailbox).
        setDevicesApiAvailable(false);
      } else if (err instanceof ApiError && err.status === 403) {
        setForbidden(true);
        setDevicesApiAvailable(false);
      }
      // Other errors: keep locally enrolled devices shown this session.
    }
  }, []);

  useEffect(() => {
    const id = window.setTimeout(() => void loadSession(), 0);
    return () => window.clearTimeout(id);
  }, [loadSession]);

  useEffect(() => {
    if (session === null || session === "loading") return;
    const id = window.setTimeout(() => {
      void loadCashiers();
      void loadDevices();
    }, 0);
    return () => window.clearTimeout(id);
  }, [session, loadCashiers, loadDevices]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await fn();
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) setForbidden(true);
      setError(err instanceof Error ? err.message : "Operation failed.");
    } finally {
      setBusy(false);
    }
  };

  const createCashier = () =>
    run(async () => {
      if (!newName.trim()) throw new Error("Name is required.");
      if (newPin !== newPinConfirm) throw new Error("PINs do not match. Type the new PIN twice.");
      await api("/api/counter/owner/cashiers", {
        method: "POST",
        body: JSON.stringify({ action: "create", name: newName.trim(), role: newRole, pin: newPin }),
      });
      setMessage(`Team member "${newName.trim()}" added. Hand them their PIN in person — it is never shown again.`);
      setNewName("");
      setNewPin("");
      setNewPinConfirm("");
      await loadCashiers();
    });

  const resetPin = (cashier: CashierView) =>
    run(async () => {
      const pin = resetPins[cashier.id] ?? "";
      if (!pin) throw new Error("Type the new PIN for reset first.");
      await api("/api/counter/owner/cashiers", {
        method: "POST",
        body: JSON.stringify({ action: "reset-pin", cashierId: cashier.id, pin }),
      });
      setMessage(`PIN reset for ${cashier.name}. Hand the new PIN to them in person.`);
      setResetPins((prev) => ({ ...prev, [cashier.id]: "" }));
      await loadCashiers();
    });

  const setActive = (cashier: CashierView, isActive: boolean) =>
    run(async () => {
      await api("/api/counter/owner/cashiers", {
        method: "POST",
        body: JSON.stringify({ action: "set-active", cashierId: cashier.id, isActive }),
      });
      setMessage(isActive ? `${cashier.name} activated.` : `${cashier.name} deactivated. They can no longer sign in.`);
      await loadCashiers();
    });

  const copySecret = async () => {
    if (!enrolledSecret) return;
    try {
      await navigator.clipboard.writeText(enrolledSecret);
      setSecretCopied(true);
      return;
    } catch {
      // Fallback for browsers without async clipboard permission.
    }
    const area = document.createElement("textarea");
    area.value = enrolledSecret;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    try {
      document.execCommand("copy");
      setSecretCopied(true);
    } catch {
      setError("Copy failed — select the secret text and copy it manually.");
    } finally {
      area.remove();
    }
  };

  const enrolDevice = () =>
    run(async () => {
      const name = deviceName.trim();
      const prefix = invoicePrefix.trim().toUpperCase();
      if (!name) throw new Error("Device name is required.");
      if (!prefix) throw new Error("Invoice prefix is required (e.g. C1).");
      setEnrolledSecret(null);
      setSecretCopied(false);

      let result: { device: DeviceView; deviceSecret: string };
      try {
        result = await api<{ device: DeviceView; deviceSecret: string }>(
          "/api/counter/owner/devices",
          {
            method: "POST",
            body: JSON.stringify({ name, invoicePrefix: prefix }),
          }
        );
      } catch (err) {
        if (!(err instanceof ApiError) || err.status !== 404) throw err;
        // Fallback: current bootstrap endpoint also creates a first cashier
        // and reserves an invoice block, so it needs that cashier's PIN.
        if (!firstCashierPin) {
          throw new Error(
            "The dedicated device endpoint is not available yet, so enrolment falls back to first-time bootstrap, which also needs a first cashier PIN. Fill in the first-cashier fields below (or ask the orchestrator to add the owner devices endpoint)."
          );
        }
        result = await api<{ device: DeviceView; deviceSecret: string }>(
          "/api/counter/bootstrap",
          {
            method: "POST",
            body: JSON.stringify({
              deviceName: name,
              invoicePrefix: prefix,
              cashierName: firstCashierName.trim() || `${name} cashier`,
              cashierRole: "cashier",
              pin: firstCashierPin,
            }),
          }
        );
        await loadCashiers();
      }

      setEnrolledSecret(result.deviceSecret);
      setDevices((prev) => [result.device, ...prev.filter((d) => d.id !== result.device.id)]);
      setMessage(
        `Device "${result.device.name}" enrolled with invoice prefix ${result.device.invoicePrefix}. Copy the secret now — it is shown only once.`
      );
      setDeviceName("");
      setInvoicePrefix("");
      setFirstCashierName("");
      setFirstCashierPin("");
      void loadDevices();
    });

  const changeMyPin = () =>
    run(async () => {
      if (newSelfPin !== newSelfPinConfirm) throw new Error("New PINs do not match. Type the new PIN twice.");
      await api("/api/counter/cashiers/pin", {
        method: "POST",
        body: JSON.stringify({ currentPin, newPin: newSelfPin }),
      });
      setMessage("Your PIN has been changed. Use the new PIN next time you sign in.");
      setCurrentPin("");
      setNewSelfPin("");
      setNewSelfPinConfirm("");
    });

  if (session === "loading") {
    return <div className="flex min-h-dvh items-center justify-center text-sm text-text-muted">Loading team setup…</div>;
  }

  const canManage = session !== null && session.role === "owner" && !forbidden;
  const showForbidden = session !== null && (forbidden || session.role !== "owner");

  return (
    <div className="min-h-dvh bg-surface text-text">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-surface-elevated px-4 py-3">
        <div className="flex items-center gap-3">
          <h1 className="font-display text-lg font-extrabold">Team setup</h1>
          {session ? (
            <span className="rounded-full bg-surface-subtle px-2.5 py-1 text-[11px] font-semibold capitalize">
              {session.role}
            </span>
          ) : null}
        </div>
        <div className="flex items-center gap-2">
          <a href="/counter" className={secondaryButtonClass}>
            Go to counter
          </a>
          <a href="/inventory" className={secondaryButtonClass}>
            Inventory
          </a>
        </div>
      </header>

      <main className="mx-auto max-w-4xl space-y-4 p-4">
        {mode === "practice" ? (
          <p role="status" className="rounded-xl border border-pine/30 bg-mint/15 px-3 py-2.5 text-xs font-semibold">
            Practice mode{isProduction ? "" : " (development server)"} — set up devices and the team here to rehearse
            before handover. Changes in practice do not count as the live team.
          </p>
        ) : (
          <p role="status" className="rounded-xl border border-coral/50 bg-coral/10 px-3 py-2.5 text-xs font-semibold">
            Live mode — you are finalising the real counter. Devices and team changes here take effect immediately for
            real sign-ins and billing.
          </p>
        )}

        {session?.devAutoLogin ? (
          <p className="rounded-xl border border-border bg-surface-elevated px-3 py-2.5 text-xs font-semibold">
            Development auto-login is active on this browser (manager). Team and device management needs the owner
            admin sign-in — see below if you hit a permission message.
          </p>
        ) : null}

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

        {session === null ? (
          <section className="rounded-2xl border border-border bg-surface-elevated p-6 text-center">
            <h2 className="font-display text-lg font-bold">Owner sign-in required</h2>
            <p className="mx-auto mt-2 max-w-md text-sm text-text-muted">
              Team and device setup is owner-only. Sign in with the owner admin account (password + authenticator),
              or sign in with a cashier PIN at the counter if you only need to change your own PIN.
            </p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <a href="/hub/admin/login" className={primaryButtonClass + " inline-flex items-center"}>
                Owner sign-in
              </a>
              <a href="/counter" className={secondaryButtonClass}>
                Counter sign-in
              </a>
            </div>
          </section>
        ) : showForbidden && !canManage ? (
          <section className="rounded-2xl border border-coral/50 bg-coral/10 p-6 text-center" role="alert">
            <h2 className="font-display text-lg font-bold">Owner-only page</h2>
            <p className="mx-auto mt-2 max-w-md text-sm">
              Only the owner (admin sign-in with authenticator verified) can manage devices and the team. You are
              signed in as {session.role}, so the server refused the team actions (403). Ask the owner to open this
              page, or sign in as owner at{" "}
              <a className="font-semibold underline" href="/hub/admin/login">
                /admin/login
              </a>
              . You can still change your own PIN below.
            </p>
          </section>
        ) : null}

        {canManage ? (
          <>
            <section aria-labelledby="devices-heading" className="space-y-3 rounded-2xl border border-border bg-surface-elevated p-4">
              <h2 id="devices-heading" className="font-display text-lg font-bold">
                Counter devices
              </h2>
              <p className="text-xs text-text-muted">
                Each billing device has its own invoice prefix and secret. The secret is shown once at enrolment —
                copy it straight onto the device.
              </p>

              {devices.length === 0 ? (
                <p className="text-sm text-text-muted">
                  No devices listed yet.
                  {devicesApiAvailable === false
                    ? " The device list endpoint is not wired yet, so only devices enrolled in this visit are shown."
                    : ""}
                </p>
              ) : (
                <ul className="divide-y divide-border rounded-xl border border-border bg-surface">
                  {devices.map((device) => (
                    <li key={device.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold">{device.name}</p>
                        <p className="font-mono text-xs text-text-muted">
                          {device.invoicePrefix} · {device.id}
                          {device.isActive === false ? " · inactive" : ""}
                        </p>
                      </div>
                    </li>
                  ))}
                </ul>
              )}

              {enrolledSecret ? (
                <div className="rounded-xl border border-coral/50 bg-coral/10 p-3" role="alert">
                  <p className="text-xs font-semibold">Device secret — shown once. Copy it now:</p>
                  <p className="mt-2 break-all font-mono text-sm font-bold">{enrolledSecret}</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button type="button" onClick={() => void copySecret()} className={primaryButtonClass}>
                      {secretCopied ? "Copied" : "Copy secret"}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEnrolledSecret(null);
                        setSecretCopied(false);
                      }}
                      className={secondaryButtonClass}
                    >
                      Done — hide secret
                    </button>
                  </div>
                </div>
              ) : null}

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void enrolDevice();
                }}
                className="grid gap-2 sm:grid-cols-2"
              >
                <label className={labelClass}>
                  Device name
                  <input
                    value={deviceName}
                    onChange={(e) => setDeviceName(e.target.value)}
                    placeholder="Counter 1"
                    autoComplete="off"
                    className={"mt-1 " + inputClass}
                  />
                </label>
                <label className={labelClass}>
                  Invoice prefix (1–8 letters/digits)
                  <input
                    value={invoicePrefix}
                    onChange={(e) => setInvoicePrefix(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8))}
                    placeholder="C1"
                    autoComplete="off"
                    className={"mt-1 font-mono uppercase " + inputClass}
                  />
                </label>
                <label className={labelClass}>
                  First cashier name (bootstrap fallback)
                  <input
                    value={firstCashierName}
                    onChange={(e) => setFirstCashierName(e.target.value)}
                    placeholder="Only needed until the devices endpoint lands"
                    autoComplete="off"
                    className={"mt-1 " + inputClass}
                  />
                </label>
                <label className={labelClass}>
                  First cashier PIN (bootstrap fallback)
                  <input
                    type="password"
                    inputMode="numeric"
                    value={firstCashierPin}
                    onChange={(e) => setFirstCashierPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    autoComplete="off"
                    className={"mt-1 " + pinInputClass}
                  />
                </label>
                <button type="submit" disabled={busy} className={primaryButtonClass + " sm:col-span-2"}>
                  Enrol device
                </button>
              </form>
            </section>

            <section aria-labelledby="team-heading" className="space-y-3 rounded-2xl border border-border bg-surface-elevated p-4">
              <h2 id="team-heading" className="font-display text-lg font-bold">
                Team
              </h2>

              {cashiers.length === 0 ? (
                <p className="text-sm text-text-muted">No team members yet. Add the first manager or cashier below.</p>
              ) : (
                <ul className="divide-y divide-border rounded-xl border border-border bg-surface">
                  {cashiers.map((cashier) => (
                    <li key={cashier.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold">
                          {cashier.name}
                          <span className="ml-2 rounded-full bg-surface-subtle px-2 py-0.5 text-[10px] font-semibold capitalize">
                            {cashier.role}
                          </span>
                          {!cashier.isActive ? (
                            <span className="ml-2 text-[10px] font-semibold uppercase text-text-muted">deactivated</span>
                          ) : null}
                          {isLocked(cashier) ? (
                            <span className="ml-2 text-[10px] font-semibold uppercase text-coral">locked</span>
                          ) : null}
                        </p>
                        <p className="font-mono text-xs text-text-muted">
                          {cashier.isActive ? "active" : "cannot sign in"}
                          {isLocked(cashier) && cashier.lockedUntil
                            ? ` · locked until ${new Date(cashier.lockedUntil).toLocaleString("en-IN")}`
                            : ""}
                        </p>
                      </div>
                      <input
                        type="password"
                        inputMode="numeric"
                        aria-label={`New PIN for ${cashier.name}`}
                        placeholder="New PIN"
                        value={resetPins[cashier.id] ?? ""}
                        onChange={(e) =>
                          setResetPins((prev) => ({
                            ...prev,
                            [cashier.id]: e.target.value.replace(/\D/g, "").slice(0, 6),
                          }))
                        }
                        className="h-11 w-28 rounded-xl border border-border bg-surface px-3 text-center font-mono text-sm"
                      />
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void resetPin(cashier)}
                        className={secondaryButtonClass}
                      >
                        Reset PIN
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void setActive(cashier, !cashier.isActive)}
                        className={secondaryButtonClass}
                      >
                        {cashier.isActive ? "Deactivate" : "Activate"}
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void createCashier();
                }}
                className="grid gap-2 rounded-xl border border-border bg-surface p-3 sm:grid-cols-2"
              >
                <label className={labelClass}>
                  Name
                  <input
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="Team member name"
                    autoComplete="off"
                    className={"mt-1 " + inputClass}
                  />
                </label>
                <label className={labelClass}>
                  Role
                  <select
                    value={newRole}
                    onChange={(e) => setNewRole(e.target.value === "manager" ? "manager" : "cashier")}
                    className={"mt-1 " + inputClass}
                  >
                    <option value="cashier">Cashier — billing only</option>
                    <option value="manager">Manager — discounts, voids, returns</option>
                  </select>
                </label>
                <label className={labelClass}>
                  PIN (4–6 digits)
                  <input
                    type="password"
                    inputMode="numeric"
                    value={newPin}
                    onChange={(e) => setNewPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    autoComplete="off"
                    className={"mt-1 " + pinInputClass}
                  />
                </label>
                <label className={labelClass}>
                  Confirm PIN
                  <input
                    type="password"
                    inputMode="numeric"
                    value={newPinConfirm}
                    onChange={(e) => setNewPinConfirm(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    autoComplete="off"
                    className={"mt-1 " + pinInputClass}
                  />
                </label>
                <p className="text-xs text-text-muted sm:col-span-2">
                  Weak or repeated-digit PINs are rejected by the server and the reason is shown above. Hand each
                  PIN to the person in person; it is never shown again.
                </p>
                <button type="submit" disabled={busy} className={primaryButtonClass + " sm:col-span-2"}>
                  Add team member
                </button>
              </form>
            </section>
          </>
        ) : null}

        {session ? (
          <section aria-labelledby="self-heading" className="space-y-3 rounded-2xl border border-border bg-surface-elevated p-4">
            <h2 id="self-heading" className="font-display text-lg font-bold">
              Change my PIN
            </h2>
            {session.source === "counter-session" ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void changeMyPin();
                }}
                className="grid gap-2 sm:grid-cols-3"
              >
                <label className={labelClass}>
                  Current PIN
                  <input
                    type="password"
                    inputMode="numeric"
                    value={currentPin}
                    onChange={(e) => setCurrentPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    autoComplete="off"
                    className={"mt-1 " + pinInputClass}
                  />
                </label>
                <label className={labelClass}>
                  New PIN
                  <input
                    type="password"
                    inputMode="numeric"
                    value={newSelfPin}
                    onChange={(e) => setNewSelfPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    autoComplete="off"
                    className={"mt-1 " + pinInputClass}
                  />
                </label>
                <label className={labelClass}>
                  Confirm new PIN
                  <input
                    type="password"
                    inputMode="numeric"
                    value={newSelfPinConfirm}
                    onChange={(e) => setNewSelfPinConfirm(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    autoComplete="off"
                    className={"mt-1 " + pinInputClass}
                  />
                </label>
                <button type="submit" disabled={busy} className={primaryButtonClass}>
                  Change my PIN
                </button>
              </form>
            ) : (
              <p className="text-sm text-text-muted">
                Owner admin sign-in has no counter PIN to change. Sign in with a cashier or manager PIN at{" "}
                <a className="font-semibold underline" href="/counter">
                  /counter
                </a>{" "}
                to change that PIN here. To reset someone else&apos;s PIN, the owner uses the Team section above.
              </p>
            )}
          </section>
        ) : null}
      </main>
    </div>
  );
}
