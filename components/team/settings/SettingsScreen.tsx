"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { DEFAULT_REORDER_SETTINGS } from "@/lib/automation/suggestions";
import { getTheme } from "@/lib/domain/themes";
import type { Settings } from "@/types";

interface DeviceView {
  deviceId: string;
  actorId: string | null;
  role: string | null;
  deviceKind: string | null;
  label: string | null;
  issuedAtMs: number | null;
  expiresAtMs: number | null;
  revoked: boolean;
  source: string;
}

type Phase = "loading" | "ready" | "forbidden" | "error";

const inputClass =
  "h-11 w-full rounded-xl border border-border bg-surface px-3 text-sm text-text";
const labelClass = "block text-xs font-semibold text-text";
const primaryButtonClass =
  "h-11 rounded-xl bg-coral px-4 text-xs font-bold text-ink disabled:opacity-50";
const secondaryButtonClass =
  "inline-flex h-11 items-center rounded-xl border border-border px-4 text-xs font-semibold disabled:opacity-50";

function formatPaise(paise: number): string {
  return `₹${(paise / 100).toLocaleString("en-IN")}`;
}

function formatDate(ms: number | null): string | null {
  if (!ms) return null;
  const date = new Date(ms);
  return Number.isNaN(date.getTime()) ? null : date.toLocaleDateString("en-IN");
}

async function patchSettings(patch: Record<string, unknown>): Promise<Settings> {
  const res = await fetch("/api/admin/settings", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  const body = (await res.json().catch(() => null)) as
    | { ok: true; data: { settings: Settings } }
    | { ok: false; error: { message?: string } }
    | null;
  if (!res.ok || !body?.ok) {
    throw new Error(body && !body.ok ? (body.error.message ?? "Could not save settings.") : `Save failed (${res.status}).`);
  }
  return body.data.settings;
}

export function SettingsScreen() {
  const [phase, setPhase] = useState<Phase>("loading");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Shop details form (real Settings shape: lib/domain/shop-details.ts reads
  // shopName/address/phone/whatsapp/pharmacistPhone from the same record).
  const [shopName, setShopName] = useState("");
  const [phone, setPhone] = useState("");
  const [whatsapp, setWhatsapp] = useState("");
  const [address, setAddress] = useState("");
  const [hoursLabel, setHoursLabel] = useState("");
  const [deliveryFeeRupees, setDeliveryFeeRupees] = useState("");
  const [themeLabel, setThemeLabel] = useState<string | null>(null);
  const [savingShop, setSavingShop] = useState(false);

  // Maintenance mode (immediate-save toggle via the same settings API).
  const [maintenanceMode, setMaintenanceMode] = useState(false);
  const [savingMaintenance, setSavingMaintenance] = useState(false);

  // Remembered devices (/team/settings/devices).
  const [devices, setDevices] = useState<DeviceView[] | null>(null);
  const [devicesNote, setDevicesNote] = useState<string | null>(null);
  const [busyDeviceId, setBusyDeviceId] = useState<string | null>(null);

  const loadDevices = useCallback(async () => {
    try {
      const res = await fetch("/team/settings/devices");
      const body = (await res.json().catch(() => null)) as { devices?: DeviceView[] } | null;
      if (res.status === 404) {
        setDevices(null);
        setDevicesNote(
          "Remembered devices need the counter service on this deployment (COUNTER_ENABLED). Turn it on on the counter device to list and revoke devices here.",
        );
        return;
      }
      if (res.status === 401 || res.status === 403) {
        setDevices(null);
        setDevicesNote("Sign in as the owner to list and revoke remembered devices.");
        return;
      }
      if (!res.ok || !body?.devices) {
        setDevices(null);
        setDevicesNote("Could not load remembered devices right now.");
        return;
      }
      setDevices(body.devices);
      setDevicesNote(null);
    } catch {
      setDevices(null);
      setDevicesNote("Could not load remembered devices right now.");
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/admin/settings");
        if (res.status === 401 || res.status === 403) {
          if (!cancelled) setPhase("forbidden");
          return;
        }
        const body = (await res.json().catch(() => null)) as
          | { ok: true; data: { settings: Settings } }
          | null;
        if (!res.ok || !body?.ok) {
          if (!cancelled) setPhase("error");
          return;
        }
        const settings = body.data.settings;
        if (cancelled) return;
        setShopName(settings.shopName ?? "");
        setPhone(settings.phone ?? "");
        setWhatsapp(settings.whatsapp ?? "");
        setAddress(settings.address ?? "");
        setHoursLabel(settings.hoursLabel ?? "");
        setDeliveryFeeRupees(String(Math.round((settings.deliveryFee ?? 0) / 100)));
        setMaintenanceMode(Boolean(settings.maintenanceMode));
        setThemeLabel(getTheme(settings.themeId).label);
        setPhase("ready");
        void loadDevices();
      } catch {
        if (!cancelled) setPhase("error");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadDevices]);

  const run = async (fn: () => Promise<void>) => {
    setError(null);
    setMessage(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    }
  };

  const saveShop = () =>
    run(async () => {
      const rupees = Number(deliveryFeeRupees);
      if (!shopName.trim()) throw new Error("Shop name is required.");
      if (!Number.isFinite(rupees) || rupees < 0 || !Number.isInteger(rupees)) {
        throw new Error("Delivery fee must be a whole number of rupees (0 or more).");
      }
      setSavingShop(true);
      try {
        const settings = await patchSettings({
          shopName: shopName.trim(),
          phone: phone.trim(),
          whatsapp: whatsapp.trim(),
          address: address.trim(),
          hoursLabel: hoursLabel.trim(),
          deliveryFee: rupees * 100,
        });
        setThemeLabel(getTheme(settings.themeId).label);
        setMessage("Shop details saved. Customers see the update on their next page load.");
      } finally {
        setSavingShop(false);
      }
    });

  const toggleMaintenance = (next: boolean) =>
    run(async () => {
      const previous = maintenanceMode;
      setMaintenanceMode(next);
      setSavingMaintenance(true);
      try {
        await patchSettings({ maintenanceMode: next });
        setMessage(
          next
            ? "Maintenance mode is on. The storefront shows the maintenance notice and ordering is paused."
            : "Maintenance mode is off. Ordering follows the normal opening window again.",
        );
      } catch (err) {
        setMaintenanceMode(previous);
        throw err;
      } finally {
        setSavingMaintenance(false);
      }
    });

  const revokeDevice = (device: DeviceView) =>
    run(async () => {
      setBusyDeviceId(device.deviceId);
      try {
        const res = await fetch("/team/settings/devices", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "revoke", deviceId: device.deviceId }),
        });
        if (!res.ok) throw new Error(`Could not revoke this device (${res.status}).`);
        setMessage("Device revoked. That device will need to sign in again.");
        await loadDevices();
      } finally {
        setBusyDeviceId(null);
      }
    });

  const header = (
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-surface-elevated px-4 py-3">
      <h1 className="font-display text-lg font-extrabold">Shop settings</h1>
      <nav className="flex flex-wrap items-center gap-2" aria-label="Settings navigation">
        <a href="/team" className={secondaryButtonClass}>
          Team setup
        </a>
        <a href="/hub/admin" className={secondaryButtonClass}>
          Admin console
        </a>
        <Link href="/" className={primaryButtonClass + " inline-flex items-center"}>
          View store
        </Link>
      </nav>
    </header>
  );

  if (phase === "loading") {
    return (
      <div className="min-h-dvh bg-surface text-text">
        {header}
        <main className="mx-auto max-w-4xl p-4">
          <p className="text-sm text-text-muted">Loading shop settings…</p>
        </main>
      </div>
    );
  }

  if (phase === "forbidden") {
    return (
      <div className="min-h-dvh bg-surface text-text">
        {header}
        <main className="mx-auto max-w-4xl space-y-4 p-4">
          <section
            className="rounded-2xl border border-border bg-surface-elevated p-6 text-center"
            role="alert"
          >
            <h2 className="font-display text-lg font-bold">Owner-only settings</h2>
            <p className="mx-auto mt-2 max-w-md text-sm text-text-muted">
              Shop settings belong to the owner. Sign in with the owner admin account (password +
              authenticator) to open this page. Nothing was changed.
            </p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <a href="/hub/admin/login" className={primaryButtonClass + " inline-flex items-center"}>
                Owner sign-in
              </a>
              <Link href="/" className={secondaryButtonClass}>
                View store
              </Link>
            </div>
          </section>
        </main>
      </div>
    );
  }

  if (phase === "error") {
    return (
      <div className="min-h-dvh bg-surface text-text">
        {header}
        <main className="mx-auto max-w-4xl space-y-4 p-4">
          <section className="rounded-2xl border border-coral/50 bg-coral/10 p-6 text-center" role="alert">
            <h2 className="font-display text-lg font-bold">Could not load settings</h2>
            <p className="mx-auto mt-2 max-w-md text-sm">
              The settings service did not answer. Check the connection and open this page again.
            </p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <a href="/hub/admin/login" className={primaryButtonClass + " inline-flex items-center"}>
                Owner sign-in
              </a>
              <Link href="/" className={secondaryButtonClass}>
                View store
              </Link>
            </div>
          </section>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-surface text-text">
      {header}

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

        <section
          aria-labelledby="shop-heading"
          className="space-y-3 rounded-2xl border border-border bg-surface-elevated p-4"
        >
          <h2 id="shop-heading" className="font-display text-lg font-bold">
            Shop details
          </h2>
          <p className="text-xs text-text-muted">
            Shown on the storefront, receipts and support screens. Saved through the same admin
            settings the Admin console uses.
          </p>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void saveShop();
            }}
            className="grid gap-3 sm:grid-cols-2"
          >
            <label className={labelClass}>
              Shop name
              <input
                value={shopName}
                onChange={(event) => setShopName(event.target.value)}
                maxLength={80}
                autoComplete="organization"
                className={"mt-1 " + inputClass}
              />
            </label>
            <label className={labelClass}>
              Phone
              <input
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
                maxLength={20}
                inputMode="tel"
                autoComplete="tel"
                className={"mt-1 " + inputClass}
              />
            </label>
            <label className={labelClass}>
              WhatsApp number
              <input
                value={whatsapp}
                onChange={(event) => setWhatsapp(event.target.value)}
                maxLength={20}
                inputMode="tel"
                className={"mt-1 " + inputClass}
              />
            </label>
            <label className={labelClass}>
              Hours (display text)
              <input
                value={hoursLabel}
                onChange={(event) => setHoursLabel(event.target.value)}
                maxLength={60}
                placeholder="e.g. 8 PM – 6 AM"
                className={"mt-1 " + inputClass}
              />
            </label>
            <label className={labelClass + " sm:col-span-2"}>
              Address
              <input
                value={address}
                onChange={(event) => setAddress(event.target.value)}
                maxLength={200}
                autoComplete="street-address"
                className={"mt-1 " + inputClass}
              />
            </label>
            <label className={labelClass}>
              Flat delivery fee (₹, once per order)
              <input
                value={deliveryFeeRupees}
                onChange={(event) => setDeliveryFeeRupees(event.target.value.replace(/[^\d]/g, "").slice(0, 6))}
                inputMode="numeric"
                className={"mt-1 " + inputClass}
              />
            </label>
            <div className="flex items-end">
              <button type="submit" disabled={savingShop} className={primaryButtonClass}>
                {savingShop ? "Saving…" : "Save shop details"}
              </button>
            </div>
          </form>
        </section>

        <section
          aria-labelledby="maintenance-heading"
          className="space-y-3 rounded-2xl border border-border bg-surface-elevated p-4"
        >
          <h2 id="maintenance-heading" className="font-display text-lg font-bold">
            Maintenance mode
          </h2>
          <label className="flex cursor-pointer items-start gap-3">
            <input
              type="checkbox"
              checked={maintenanceMode}
              disabled={savingMaintenance}
              onChange={(event) => void toggleMaintenance(event.target.checked)}
              className="mt-0.5 h-5 w-5 shrink-0 accent-coral"
            />
            <span>
              <span className="block text-sm font-semibold">
                {maintenanceMode ? "Maintenance mode is on" : "Maintenance mode is off"}
              </span>
              <span className="mt-0.5 block text-xs text-text-muted">
                When on, the storefront shows the maintenance notice and new orders are paused.
                Applies immediately; turn it off to reopen ordering.
              </span>
            </span>
          </label>
        </section>

        <section
          aria-labelledby="thresholds-heading"
          className="space-y-3 rounded-2xl border border-border bg-surface-elevated p-4"
        >
          <h2 id="thresholds-heading" className="font-display text-lg font-bold">
            Stock thresholds
          </h2>
          <p className="text-xs text-text-muted">
            Current reorder defaults (read-only here — change them with the buy list):
          </p>
          <ul className="divide-y divide-border rounded-xl border border-border bg-surface text-sm">
            <li className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
              <span>Reorder cover</span>
              <span className="font-semibold">{DEFAULT_REORDER_SETTINGS.coverDays} days</span>
            </li>
            <li className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
              <span>Safety buffer days</span>
              <span className="font-semibold">{DEFAULT_REORDER_SETTINGS.safetyDays} days</span>
            </li>
            <li className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
              <span>Default buy-list budget</span>
              <span className="font-semibold">{formatPaise(DEFAULT_REORDER_SETTINGS.spendLimitPaise)}</span>
            </li>
            <li className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
              <span>Storefront safety stock</span>
              <span className="text-xs text-text-muted">
                Set by the server safety-buffer setting (default 0 units hidden from the storefront)
              </span>
            </li>
          </ul>
          <a href="/inventory/reorder" className={secondaryButtonClass}>
            Open reorder buy list
          </a>
        </section>

        <section
          aria-labelledby="appearance-heading"
          className="space-y-3 rounded-2xl border border-border bg-surface-elevated p-4"
        >
          <h2 id="appearance-heading" className="font-display text-lg font-bold">
            Appearance
          </h2>
          <p className="text-sm text-text-muted">
            Current storefront theme: <span className="font-semibold text-text">{themeLabel ?? "—"}</span>.
            Themes are chosen in the Admin console (Settings → Appearance / Themes studio).
          </p>
          <a href="/hub/admin" className={secondaryButtonClass}>
            Change theme in Admin
          </a>
        </section>

        <section
          aria-labelledby="devices-heading"
          className="space-y-3 rounded-2xl border border-border bg-surface-elevated p-4"
        >
          <h2 id="devices-heading" className="font-display text-lg font-bold">
            Remembered devices
          </h2>
          <p className="text-xs text-text-muted">
            A remembered device stays signed in for 30 days and returns to its home screen (owner →
            Admin, counter seller → Counter, rider/staff → Staff). Revoke a device here to make it
            sign in again. Revocations are currently kept in memory on this server and reset when
            the server restarts; permanent storage is a planned database upgrade.
          </p>

          {devicesNote ? (
            <p className="rounded-xl border border-border bg-surface px-3 py-2.5 text-xs font-semibold" role="status">
              {devicesNote}
            </p>
          ) : devices === null ? (
            <p className="text-sm text-text-muted">Loading devices…</p>
          ) : devices.length === 0 ? (
            <p className="text-sm text-text-muted">
              No remembered devices registered yet. Devices appear here once they are remembered at
              sign-in.
            </p>
          ) : (
            <ul className="divide-y divide-border rounded-xl border border-border bg-surface">
              {devices.map((device) => (
                <li key={device.deviceId} className="flex flex-wrap items-center gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">
                      {device.label ?? "Remembered device"}
                      <span className="ml-2 rounded-full bg-surface-subtle px-2 py-0.5 text-[10px] font-semibold capitalize">
                        {device.role ?? "device"}
                      </span>
                      {device.revoked ? (
                        <span className="ml-2 text-[10px] font-semibold uppercase text-coral">revoked</span>
                      ) : null}
                    </p>
                    <p className="truncate font-mono text-xs text-text-muted">
                      {device.deviceId}
                      {formatDate(device.expiresAtMs)
                        ? ` · remembered until ${formatDate(device.expiresAtMs)}`
                        : ""}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={device.revoked || busyDeviceId === device.deviceId}
                    onClick={() => void revokeDevice(device)}
                    className={secondaryButtonClass}
                  >
                    {busyDeviceId === device.deviceId ? "Revoking…" : device.revoked ? "Revoked" : "Revoke"}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section
          aria-labelledby="sign-in-heading"
          className="space-y-3 rounded-2xl border border-border bg-surface-elevated p-4"
        >
          <h2 id="sign-in-heading" className="font-display text-lg font-bold">
            Where each sign-in goes
          </h2>
          <ul className="list-disc space-y-1.5 pl-5 text-sm text-text-muted">
            <li>
              <span className="font-semibold text-text">Owner</span> (admin sign-in) lands on the{" "}
              <span className="font-semibold text-text">Admin console</span>.
            </li>
            <li>
              <span className="font-semibold text-text">Seller at the counter</span> (cashier or
              manager PIN) lands on the <span className="font-semibold text-text">Counter</span>.
            </li>
            <li>
              <span className="font-semibold text-text">Rider / staff</span> (staff sign-in) lands on{" "}
              <span className="font-semibold text-text">Staff deliveries</span>.
            </li>
            <li>
              After sign-in, a <span className="font-semibold text-text">remembered device</span>{" "}
              returns to that same home screen for 30 days, until the owner revokes it above.
            </li>
          </ul>
          <p className="text-sm text-text-muted">
            Checking what customers see?{" "}
            <Link href="/" className="font-semibold text-text underline">
              View store
            </Link>{" "}
            opens the public storefront. There is no admin button on the public website — sign-in
            pages are reached directly (/admin/login, /staff/login, /counter) or from the hub.
          </p>
        </section>
      </main>
    </div>
  );
}
