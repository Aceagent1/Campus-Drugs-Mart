"use client";

import React, { useState } from "react";

/**
 * Cashier PIN login for the counter. The device id and cashier id are
 * remembered on this device after a successful login (they are enrolled by
 * the owner via POST /api/counter/bootstrap).
 */
export function PinLogin({
  onLoggedIn,
  devSetup,
}: {
  onLoggedIn: () => void;
  devSetup?: { deviceId: string; cashierId: string; pin: string } | null;
}) {
  const [deviceId, setDeviceId] = useState(() => {
    // PinLogin only mounts client-side (after the session probe), so reading
    // storage in the initializer cannot cause a hydration mismatch.
    try {
      return typeof window === "undefined" ? "" : (window.localStorage.getItem("cdm-counter-device") ?? "");
    } catch {
      return "";
    }
  });
  const [cashierId, setCashierId] = useState(() => {
    try {
      return typeof window === "undefined" ? "" : (window.localStorage.getItem("cdm-counter-cashier") ?? "");
    } catch {
      return "";
    }
  });
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/counter/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cashierId: cashierId.trim(), pin, deviceId: deviceId.trim() }),
      });
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        setError(body?.error ?? `Login failed (${res.status})`);
        return;
      }
      try {
        window.localStorage.setItem("cdm-counter-device", deviceId.trim());
        window.localStorage.setItem("cdm-counter-cashier", cashierId.trim());
      } catch {
        // ignore
      }
      setPin("");
      onLoggedIn();
    } catch {
      setError("Cannot reach the counter service. Check the network.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-5">
      <div className="rounded-3xl border border-border bg-surface-elevated p-6 shadow-sm">
        <h1 className="font-display text-2xl font-extrabold text-text">Counter sign-in</h1>
        <p className="mt-1 text-sm text-text-muted">
          Enter the cashier PIN. The device and cashier ids are saved on this device after the first
          login.
        </p>
        <form onSubmit={submit} className="mt-5 space-y-4">
          <label className="block text-xs font-semibold text-text">
            Device ID
            <input
              value={deviceId}
              onChange={(e) => setDeviceId(e.target.value)}
              required
              autoComplete="off"
              className="mt-1 h-11 w-full rounded-xl border border-border bg-surface px-3 font-mono text-sm text-text"
            />
          </label>
          <label className="block text-xs font-semibold text-text">
            Cashier ID
            <input
              value={cashierId}
              onChange={(e) => setCashierId(e.target.value)}
              required
              autoComplete="off"
              className="mt-1 h-11 w-full rounded-xl border border-border bg-surface px-3 font-mono text-sm text-text"
            />
          </label>
          <label className="block text-xs font-semibold text-text">
            PIN
            <input
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
              required
              inputMode="numeric"
              autoComplete="off"
              type="password"
              className="mt-1 h-12 w-full rounded-xl border border-border bg-surface px-3 text-center font-mono text-xl tracking-[0.4em] text-text"
            />
          </label>
          {error ? (
            <p role="alert" className="rounded-xl border border-coral/50 bg-coral/10 px-3 py-2 text-xs font-semibold text-text">
              {error}
            </p>
          ) : null}
          {devSetup ? (
            <button
              type="button"
              onClick={() => {
                setDeviceId(devSetup.deviceId);
                setCashierId(devSetup.cashierId);
                setPin(devSetup.pin);
              }}
              className="w-full rounded-xl border border-dashed border-pine/40 bg-mint/10 px-3 py-2 text-left text-xs font-medium text-text dark:border-mint/40"
            >
              Development account found. Tap to fill device, cashier and PIN.
            </button>
          ) : null}
          <button
            type="submit"
            disabled={busy}
            className="h-12 w-full rounded-xl bg-coral text-sm font-bold text-ink disabled:opacity-50"
          >
            {busy ? "Signing in…" : "Open counter"}
          </button>
        </form>
      </div>
    </div>
  );
}
