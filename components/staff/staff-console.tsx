"use client";

import Image from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  AlertIcon,
  BellIcon,
  CheckIcon,
  ClockIcon,
  PhoneIcon,
  PinIcon,
  ShieldIcon,
} from "@/components/ui/icons";
import { Sheet } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/states";
import { cn } from "@/lib/cn";
import {
  ALERTS_REASON,
  canRequestAlertPermission,
  staffAlertsStatus,
  type AlertPermission,
} from "@/lib/domain/alerts";
import { canShareLiveLocation } from "@/lib/domain/location-sharing";
import { STATUS_LABELS } from "@/lib/domain/order-state";
import { deliveredActionBody } from "@/lib/domain/staff-delivery";
import { formatPaise } from "@/lib/money";
import type { StaffDashboard, StaffOrderView } from "@/lib/services/staff";
import type { OrderStatus } from "@/types";

import { LocationShare } from "./location-share";

const NEXT_ACTION: Partial<
  Record<OrderStatus, { action: "packing" | "out_for_delivery" | "arrived"; label: string }>
> = {
  accepted: { action: "packing", label: "Start packing" },
  packing: { action: "out_for_delivery", label: "Packed · leave shop" },
  out_for_delivery: { action: "arrived", label: "I've arrived at the hostel" },
};

const ALERTS_KEY = "campus-mart-staff-alerts";

function notificationPermission(): AlertPermission {
  if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
  return window.Notification.permission;
}

/** Body sent to POST /api/staff/orders/:id/action. */
type StaffActionBody = { action: string } & Record<string, unknown>;

function alertBeep() {
  try {
    const AudioContextClass =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextClass) return;
    const context = new AudioContextClass();
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = "sine";
    oscillator.frequency.setValueAtTime(880, context.currentTime);
    oscillator.frequency.setValueAtTime(1170, context.currentTime + 0.14);
    gain.gain.setValueAtTime(0.12, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.35);
    oscillator.connect(gain).connect(context.destination);
    oscillator.start();
    oscillator.stop(context.currentTime + 0.36);
    oscillator.onended = () => void context.close();
  } catch {
    /* audio is a nice-to-have */
  }
}

function itemSummary(order: StaffOrderView): string {
  return order.items.map((item) => `${item.qty}× ${item.name}`).join(", ");
}

function handoffLabel(order: StaffOrderView): string {
  return order.handoff === "room" ? `Room ${order.room} · Floor ${order.floor}` : "Hostel gate";
}

function paymentTone(order: StaffOrderView): string {
  if (order.paymentStatus === "paid") return "border-mint/40 bg-mint/15 text-pine dark:text-mint";
  if (order.paymentStatus === "cod_due") return "border-amber/40 bg-amber/10 text-amber";
  if (order.paymentStatus === "refunded") return "border-line bg-surface2 text-muted";
  return "border-coral/40 bg-coral/10 text-coral";
}

function PaymentPill({ order }: { order: StaffOrderView }) {
  const label =
    order.paymentStatus === "paid"
      ? "Paid online"
      : order.paymentStatus === "cod_due"
        ? "Cash due"
        : order.paymentStatus === "refunded"
          ? "Refunded"
          : "Payment pending";
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide",
        paymentTone(order),
      )}
    >
      {order.paymentStatus === "paid" ? <CheckIcon size={10} /> : null}
      {label}
    </span>
  );
}

function formatClock(iso: string | null): string {
  if (!iso) return "";
  return new Date(iso).toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}

function mapHref(order: StaffOrderView): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
    `Sandip University campus ${order.hostelId}`,
  )}`;
}

function SectionHeading({ title, count }: { title: string; count: number }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <h2 className="font-display text-base font-semibold">{title}</h2>
      <span className="rounded-full bg-surface2 px-2 py-0.5 font-mono text-[11px] text-muted">
        {count}
      </span>
    </div>
  );
}

function NewOrderCard({
  order,
  busy,
  onAccept,
}: {
  order: StaffOrderView;
  busy: boolean;
  onAccept: () => void;
}) {
  return (
    <article className="rounded-2xl border border-line bg-surface p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-mono text-sm font-semibold">{order.ref}</p>
          <p className="mt-0.5 truncate text-xs text-muted">
            {order.customerName} · {order.hostelId}
          </p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <p className="font-mono text-base font-semibold">{formatPaise(order.total)}</p>
          <PaymentPill order={order} />
        </div>
      </div>

      <div className="mt-3 flex items-start gap-2 rounded-xl bg-surface2/70 px-3 py-2.5">
        <PinIcon size={15} className="mt-0.5 shrink-0 text-muted" />
        <p className="min-w-0 text-sm">
          <span className="font-medium">{order.hostelId}</span>
          <span className="text-muted"> · {handoffLabel(order)}</span>
        </p>
      </div>

      <p className="mt-3 text-sm leading-relaxed">{itemSummary(order)}</p>

      <Button size="lg" className="mt-3 w-full" disabled={busy} onClick={onAccept}>
        {busy ? (
          "Accepting…"
        ) : (
          <>
            <CheckIcon size={18} /> Accept order
          </>
        )}
      </Button>
    </article>
  );
}

function EtaControl({
  order,
  minEta,
  options,
  busy,
  onSet,
}: {
  order: StaffOrderView;
  minEta: number;
  options: number[];
  busy: boolean;
  onSet: (minutes: number) => void;
}) {
  const [custom, setCustom] = useState("");
  const presets = Array.from(new Set(options.filter((value) => value >= minEta))).sort(
    (a, b) => a - b,
  );
  const parsed = Number(custom);
  const valid = Number.isInteger(parsed) && parsed >= minEta && parsed <= 24 * 60;

  return (
    <div className="rounded-xl border border-line bg-surface2/50 p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-xs font-semibold text-text">
          <ClockIcon size={14} /> Delivery ETA
        </span>
        <span className="text-[11px] text-muted">min {minEta} min</span>
      </div>
      <div className="mt-2 grid grid-cols-4 gap-2">
        {presets.map((minutes) => (
          <button
            key={minutes}
            type="button"
            disabled={busy}
            onClick={() => onSet(minutes)}
            aria-pressed={order.etaMinutes === minutes}
            className={cn(
              "min-h-9 rounded-lg border px-1 font-mono text-xs font-semibold transition active:scale-95 disabled:opacity-50",
              order.etaMinutes === minutes
                ? "border-pine bg-pine text-cream"
                : "border-line bg-surface text-text",
            )}
          >
            {minutes}m
          </button>
        ))}
      </div>
      <div className="mt-2 flex gap-2">
        <input
          type="number"
          inputMode="numeric"
          min={minEta}
          max={1440}
          value={custom}
          onChange={(event) => setCustom(event.target.value)}
          placeholder={`Custom (${minEta}+)`}
          aria-label="Custom ETA in minutes"
          className="h-9 min-w-0 flex-1 rounded-lg border border-line bg-surface px-3 font-mono text-xs outline-none focus:border-accent"
        />
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!valid || busy}
          onClick={() => {
            if (!valid) return;
            onSet(parsed);
            setCustom("");
          }}
        >
          Set
        </Button>
      </div>
    </div>
  );
}

function ActiveOrderCard({
  order,
  minEta,
  etaOptions,
  busy,
  onAct,
  onSetEta,
  onOpenOtp,
  onPrintSlip,
}: {
  order: StaffOrderView;
  minEta: number;
  etaOptions: number[];
  busy: boolean;
  onAct: (order: StaffOrderView, body: StaffActionBody) => void;
  onSetEta: (order: StaffOrderView, minutes: number) => void;
  onOpenOtp: (order: StaffOrderView) => void;
  onPrintSlip: (order: StaffOrderView) => void;
}) {
  const next = NEXT_ACTION[order.status];
  const hasOverride = Boolean(order.otpOverrideBy && order.otpOverrideReason);
  const needsCode = order.otpRequired && !order.otpVerified && !hasOverride;
  const paymentBlocked =
    order.paymentStatus !== "paid" && order.paymentStatus !== "cod_due";
  const completeLabel =
    order.paymentStatus === "paid"
      ? "Complete delivery"
      : order.paymentStatus === "cod_due"
        ? `Collect ${formatPaise(order.total)} · complete`
        : "Payment pending";

  return (
    <article className="flex flex-col gap-3 rounded-2xl border border-line bg-surface p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-mono text-base font-semibold">{order.ref}</p>
          <p className="mt-1 text-xs text-muted">
            {order.hostelId} · {handoffLabel(order)}
          </p>
        </div>
        <Badge tone={order.isLate ? "coral" : "pine"}>
          {order.isLate ? "Late" : STATUS_LABELS[order.status]}
        </Badge>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 truncate text-sm font-medium">{order.customerName}</p>
        <PaymentPill order={order} />
      </div>

      <p className="rounded-xl bg-surface2/60 px-3 py-2.5 text-sm leading-relaxed">
        {itemSummary(order)}
      </p>

      {order.status === "accepted" ? (
        <EtaControl
          order={order}
          minEta={minEta}
          options={etaOptions}
          busy={busy}
          onSet={(minutes) => onSetEta(order, minutes)}
        />
      ) : order.etaMinutes ? (
        <div className="flex items-center justify-between gap-2 rounded-xl bg-surface2/60 px-3 py-2 text-xs">
          <span className="flex items-center gap-1.5">
            <ClockIcon size={14} /> ETA {order.etaMinutes} min
            {order.etaDueAt ? <span className="text-muted">· by {formatClock(order.etaDueAt)}</span> : null}
          </span>
          <span className={order.isLate ? "font-semibold text-coral" : "text-muted"}>
            {order.isLate ? "Running late" : "On time"}
          </span>
        </div>
      ) : null}

      {order.status === "arrived" ? (
        needsCode ? (
          <Button
            size="lg"
            className="w-full"
            disabled={busy}
            onClick={() => onOpenOtp(order)}
          >
            <ShieldIcon size={18} /> Verify customer code
          </Button>
        ) : (
          <div className="flex flex-col gap-2">
            {order.otpVerified ? (
              <p className="flex items-center gap-1.5 text-xs font-medium text-pine dark:text-mint">
                <CheckIcon size={13} /> Delivery code verified
              </p>
            ) : hasOverride ? (
              <p className="flex items-center gap-1.5 text-xs font-medium text-muted">
                <ShieldIcon size={13} /> Admin override on file
              </p>
            ) : null}
            {paymentBlocked ? (
              <p className="rounded-lg border border-coral/30 bg-coral/10 px-3 py-2 text-xs text-coral">
                {order.paymentStatus === "refunded"
                  ? "This order was refunded. Do not hand over the order."
                  : "Online payment has not been confirmed. Do not hand over the order."}
              </p>
            ) : order.paymentStatus === "cod_due" ? (
              <p className="text-xs text-muted">
                Collect {formatPaise(order.total)} in cash before completing.
              </p>
            ) : null}
            <Button
              size="lg"
              className="w-full"
              disabled={busy || paymentBlocked}
              onClick={() => onAct(order, deliveredActionBody(order))}
            >
              {busy ? "Completing…" : completeLabel}
            </Button>
          </div>
        )
      ) : next ? (
        <Button
          size="lg"
          className="w-full"
          disabled={busy}
          onClick={() => onAct(order, { action: next.action })}
        >
          {busy ? "Updating…" : next.label}
        </Button>
      ) : null}

      <div className="flex items-center gap-1">
        <a
          href={`tel:${order.customerPhone}`}
          aria-label={`Call ${order.customerName}`}
          className="inline-flex h-10 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-muted transition hover:bg-surface2 hover:text-text active:scale-95"
        >
          <PhoneIcon size={15} /> Call
        </a>
        <a
          href={mapHref(order)}
          target="_blank"
          rel="noreferrer"
          className="inline-flex h-10 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-muted transition hover:bg-surface2 hover:text-text active:scale-95"
        >
          <PinIcon size={15} /> Map
        </a>
      </div>

      <Button
        type="button"
        variant="outline"
        className="hidden w-full lg:inline-flex print:hidden"
        onClick={() => onPrintSlip(order)}
      >
        Print slip
      </Button>

      <LocationShare orderId={order.id} active={canShareLiveLocation(order.status)} />
    </article>
  );
}

/** Print-only packing slip for an assigned order; hidden on screen. */
function PackingSlip({ order }: { order: StaffOrderView }) {
  return (
    <section className="hidden text-black print:block" aria-hidden="true">
      <h1 className="text-lg font-bold">Campus Drugs Mart — packing slip</h1>
      <p className="mt-1 font-mono text-sm">
        {order.ref} · {new Date(order.createdAt).toLocaleString("en-IN")}
      </p>
      <p className="mt-2 text-sm">
        {order.customerName} · {order.customerPhone}
      </p>
      <p className="text-sm">
        {order.hostelId} · {handoffLabel(order)}
        {order.etaMinutes ? ` · ETA ${order.etaMinutes} min` : ""}
      </p>
      <ul className="mt-3 flex flex-col gap-1 text-sm">
        {order.items.map((item, index) => (
          <li key={`${item.productId}-${index}`}>
            {item.qty}× {item.name}
            {item.unit ? ` (${item.unit})` : ""}
          </li>
        ))}
      </ul>
      <p className="mt-3 border-t border-black pt-2 text-sm">
        Subtotal {formatPaise(order.subtotal)} · Delivery {formatPaise(order.deliveryFee)}
      </p>
      <p className="text-base font-bold">
        Total {formatPaise(order.total)}
        {order.paymentStatus === "cod_due" ? " — collect cash on delivery" : ""}
      </p>
    </section>
  );
}

export function StaffConsole() {
  const [data, setData] = useState<StaffDashboard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [shiftBusy, setShiftBusy] = useState(false);
  const [alertsOn, setAlertsOn] = useState(false);
  const [alertsMessage, setAlertsMessage] = useState<string | null>(null);
  const [slipOrder, setSlipOrder] = useState<StaffOrderView | null>(null);
  const [otpOrder, setOtpOrder] = useState<StaffOrderView | null>(null);
  const [otp, setOtp] = useState("");
  const [otpMessage, setOtpMessage] = useState<string | null>(null);
  const seenOrderIds = useRef<Set<string> | null>(null);

  const load = useCallback(async () => {
    try {
      const dashboard = await fetch("/api/staff/dashboard", { cache: "no-store" });
      const payload = (await dashboard.json()) as
        | { ok: true; data: StaffDashboard }
        | { ok: false; error: { message: string } };
      if (!payload.ok) {
        setError(payload.error.message);
        return;
      }
      setData(payload.data);
      setError(null);
    } catch {
      setError("Could not refresh. Check your connection.");
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 4000);
    return () => clearInterval(timer);
  }, [load]);

  // Print after the slip section has committed, so the printout holds only it.
  useEffect(() => {
    if (!slipOrder) return;
    const frame = requestAnimationFrame(() => window.print());
    return () => cancelAnimationFrame(frame);
  }, [slipOrder]);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(ALERTS_KEY);
      const permission = notificationPermission();
      const on = saved === "1" || (saved === null && permission === "granted");
      setAlertsOn(on);
      if (on) setAlertsMessage(staffAlertsStatus(true, permission));
    } catch {
      /* local storage can be unavailable in private mode */
    }
  }, []);

  // Browser permission can change outside the tab. Sound alerts stay on; the
  // note just explains whether browser notifications still work.
  useEffect(() => {
    if (!alertsOn) return;
    const refresh = () => setAlertsMessage(staffAlertsStatus(true, notificationPermission()));
    const onVisibility = () => {
      if (document.visibilityState === "visible") refresh();
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [alertsOn]);

  useEffect(() => {
    if (!data) return;
    const ids = data.unassigned.map((order) => order.id);
    const previous = seenOrderIds.current;
    seenOrderIds.current = new Set(ids);

    if (alertsOn && previous) {
      const fresh = data.unassigned.filter((order) => !previous.has(order.id));
      if (fresh.length > 0) {
        alertBeep();
        if (navigator.vibrate) navigator.vibrate([180, 90, 180]);
        try {
          if ("Notification" in window && window.Notification.permission === "granted") {
            const first = fresh[0];
            const notification = new Notification(
              fresh.length === 1 ? "New order waiting" : `${fresh.length} new orders waiting`,
              {
                body:
                  fresh.length === 1
                    ? `${first.ref} · ${first.hostelId} · ${formatPaise(first.total)} · Open to accept`
                    : "Open the delivery app to accept the waiting orders.",
                tag: "staff-new-order",
                icon: "/brand/v4/notification-icon.png",
              },
            );
            notification.onclick = () => {
              window.focus();
              notification.close();
            };
          }
        } catch {
          /* notifications are best effort */
        }
      }
    }

    document.title =
      ids.length > 0
        ? `(${ids.length}) NEW ORDERS · Campus Drugs Mart`
        : "Delivery app · Campus Drugs Mart";
  }, [data, alertsOn]);

  const toggleAlerts = async () => {
    if (alertsOn) {
      setAlertsOn(false);
      setAlertsMessage(null);
      try {
        window.localStorage.setItem(ALERTS_KEY, "0");
      } catch {
        /* ignore */
      }
      return;
    }

    setAlertsOn(true);
    try {
      window.localStorage.setItem(ALERTS_KEY, "1");
    } catch {
      /* ignore */
    }

    const permission = notificationPermission();
    if (!canRequestAlertPermission(permission)) {
      setAlertsMessage(staffAlertsStatus(true, permission));
      return;
    }
    try {
      const result = await window.Notification.requestPermission();
      setAlertsMessage(staffAlertsStatus(true, result));
    } catch {
      setAlertsMessage("Sound alerts are on. Notifications could not be enabled.");
    }
  };

  const act = async (order: StaffOrderView, actionBody: StaffActionBody) => {
    const action = actionBody.action;
    setBusyId(order.id);
    setError(null);
    try {
      const response = await fetch(`/api/staff/orders/${order.id}/action`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(actionBody),
      });
      const payload = (await response.json()) as
        | { ok: true; data?: StaffOrderView }
        | { ok: false; error: { message: string } };
      if (!response.ok || !payload.ok) {
        setError(payload.ok ? "Action failed." : payload.error.message);
      } else {
        if (action === "claim" && payload.data) {
          const claimed = payload.data;
          setData((current) => {
            if (!current) return current;
            const alreadyMine = current.mine.some((item) => item.id === order.id);
            return {
              ...current,
              unassigned: current.unassigned.filter((item) => item.id !== order.id),
              mine: alreadyMine
                ? current.mine
                : [{ ...claimed, otpRequired: order.otpRequired }, ...current.mine],
              activeCount: alreadyMine ? current.activeCount : current.activeCount + 1,
              acceptedCount: alreadyMine ? current.acceptedCount : current.acceptedCount + 1,
            };
          });
        } else if (payload.data) {
          const updated = payload.data;
          setData((current) =>
            current
              ? {
                  ...current,
                  mine: current.mine
                    .filter((item) => !(action === "delivered" && item.id === order.id))
                    .map((item) =>
                      item.id === order.id
                        ? { ...updated, otpRequired: item.otpRequired }
                        : item,
                    ),
                }
              : current,
          );
        }
      }
      await load();
    } catch {
      setError("Network problem. Try again.");
    } finally {
      setBusyId(null);
    }
  };

  const verifyOtp = async () => {
    if (!otpOrder) return;
    setOtpMessage(null);
    setBusyId(otpOrder.id);
    try {
      const response = await fetch(`/api/staff/orders/${otpOrder.id}/action`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "verify_otp", code: otp }),
      });
      const payload = (await response.json()) as
        | { ok: true; data: { verified: boolean; attemptsLeft: number } }
        | { ok: false; error: { message: string } };
      if (!response.ok || !payload.ok) {
        setOtpMessage(payload.ok ? "Could not verify." : payload.error.message);
      } else if (payload.data.verified) {
        const orderId = otpOrder.id;
        setData((current) =>
          current
            ? {
                ...current,
                mine: current.mine.map((item) =>
                  item.id === orderId ? { ...item, otpVerified: true } : item,
                ),
              }
            : current,
        );
        setOtpOrder(null);
        setOtp("");
        await load();
      } else {
        setOtpMessage(`Incorrect code. ${payload.data.attemptsLeft} attempts left.`);
        setOtp("");
      }
    } catch {
      setOtpMessage("Network problem. Try again.");
    } finally {
      setBusyId(null);
    }
  };

  const toggleShift = async () => {
    setShiftBusy(true);
    try {
      await fetch("/api/staff/shift", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: data?.shiftActive ? "end" : "start" }),
      });
      await load();
    } finally {
      setShiftBusy(false);
    }
  };

  if (!data && !error) {
    return (
      <div className="flex flex-col gap-3">
        <Skeleton className="h-28 w-full" />
        <Skeleton className="h-36 w-full" />
        <Skeleton className="h-36 w-full" />
      </div>
    );
  }

  const unassigned = data?.unassigned ?? [];
  const mine = data?.mine ?? [];
  const preparing = mine.filter(
    (order) => order.status === "accepted" || order.status === "packing",
  );
  const outForDelivery = mine.filter(
    (order) => order.status === "out_for_delivery" || order.status === "arrived",
  );
  const recentDelivered = data?.recentDelivered ?? [];
  const minEta = data?.settings.minEtaMinutes ?? 30;
  const etaOptions = data?.settings.etaOptions?.length
    ? data.settings.etaOptions
    : [30, 45, 60, 90];

  return (
    <>
    <div className="flex flex-col gap-4 print:hidden">
      {error ? (
        <p
          role="alert"
          className="rounded-xl border border-accent/40 bg-accent/10 px-3 py-2 text-sm text-accent"
        >
          {error}
        </p>
      ) : null}

      <section className="rounded-2xl border border-line bg-surface px-3 py-2.5 lg:rounded-3xl lg:p-4">
        <div className="flex items-center gap-3">
          <Image
            src="/brand/v4/logo-master.png"
            alt="Campus Drugs Mart"
            width={44}
            height={44}
            sizes="44px"
            className="hidden h-11 w-11 shrink-0 rounded-lg object-contain lg:block"
          />
          <p className="min-w-0 flex-1 truncate text-sm font-medium lg:hidden">
            Today · {data?.deliveredToday ?? 0} delivered · {formatPaise(data?.todayTotalPaise ?? 0)}
          </p>
          <div className="hidden min-w-0 flex-1 lg:block">
            <p className="text-[11px] uppercase tracking-[0.14em] text-muted">Today</p>
            <p className="font-display text-xl font-semibold leading-tight">
              {data?.deliveredToday ?? 0} delivered
            </p>
            <p className="truncate text-xs text-muted">
              {formatPaise(data?.todayTotalPaise ?? 0)} · {data?.activeCount ?? 0} active
            </p>
          </div>
          <Button
            size="sm"
            variant={data?.shiftActive ? "outline" : "accent"}
            disabled={shiftBusy}
            onClick={() => void toggleShift()}
          >
            {shiftBusy ? "Saving…" : data?.shiftActive ? "End shift" : "Start shift"}
          </Button>
        </div>

        <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 lg:mt-3">
          <button
            type="button"
            onClick={() => void toggleAlerts()}
            aria-pressed={alertsOn}
            className={cn(
              "inline-flex min-h-9 items-center gap-1.5 text-xs font-semibold transition active:scale-95",
              alertsOn ? "text-pine dark:text-mint" : "text-muted hover:text-text",
            )}
          >
            <BellIcon size={14} />
            {alertsOn ? "Alerts on" : "Enable alerts"}
          </button>
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex min-h-9 items-center gap-1.5 text-xs font-semibold text-muted transition hover:text-text active:scale-95"
          >
            <ClockIcon size={14} /> Refresh now
          </button>
        </div>
        <p className="mt-0.5 text-[11px] text-muted lg:mt-2">{ALERTS_REASON}</p>
        {alertsMessage ? (
          <p className="mt-1 text-[11px] text-muted">{alertsMessage}</p>
        ) : null}
      </section>

      {unassigned.length > 0 ? (
        <section className="rounded-3xl border-2 border-accent/50 bg-accent/10 p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="live-dot h-2.5 w-2.5 rounded-full bg-accent" />
              <h2 className="font-display text-lg font-semibold">
                {unassigned.length} order{unassigned.length === 1 ? "" : "s"} waiting — take one
              </h2>
            </div>
            <span className="rounded-full bg-accent/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-accent">
              {unassigned.length}
            </span>
          </div>
          <p className="mt-1 text-xs text-muted">
Accept one or more. Already-paid orders may be confirmed; you just take them for packing and delivery. You can run multiple deliveries at once.
          </p>
          <div className="mt-3 flex flex-col gap-3">
            {unassigned.map((order) => (
              <NewOrderCard
                key={order.id}
                order={order}
                busy={busyId === order.id}
                onAccept={() => void act(order, { action: "claim" })}
              />
            ))}
          </div>
        </section>
      ) : (
        <p className="rounded-2xl border border-dashed border-line bg-surface/60 px-4 py-3 text-center text-sm text-muted">
          No new orders waiting. This screen refreshes every 4 seconds.
        </p>
      )}

      {mine.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-line bg-surface/60 px-4 py-6 text-center text-sm text-muted">
          No active deliveries. Accept a new order to start.
        </p>
      ) : (
        <>
          {preparing.length > 0 ? (
            <section className="flex flex-col gap-2.5">
              <SectionHeading title="Preparing" count={preparing.length} />
              {preparing.map((order) => (
                <ActiveOrderCard
                  key={order.id}
                  order={order}
                  minEta={minEta}
                  etaOptions={etaOptions}
                  busy={busyId === order.id}
                  onAct={(item, body) => void act(item, body)}
                  onSetEta={(item, minutes) => void act(item, { action: "set_eta", minutes })}
                  onOpenOtp={(item) => {
                    setOtpOrder(item);
                    setOtp("");
                    setOtpMessage(null);
                  }}
                  onPrintSlip={(item) => setSlipOrder(item)}
                />
              ))}
            </section>
          ) : null}

          {outForDelivery.length > 0 ? (
            <section className="flex flex-col gap-2.5">
              <SectionHeading title="Out for delivery" count={outForDelivery.length} />
              {outForDelivery.map((order) => (
                <ActiveOrderCard
                  key={order.id}
                  order={order}
                  minEta={minEta}
                  etaOptions={etaOptions}
                  busy={busyId === order.id}
                  onAct={(item, body) => void act(item, body)}
                  onSetEta={(item, minutes) => void act(item, { action: "set_eta", minutes })}
                  onOpenOtp={(item) => {
                    setOtpOrder(item);
                    setOtp("");
                    setOtpMessage(null);
                  }}
                  onPrintSlip={(item) => setSlipOrder(item)}
                />
              ))}
            </section>
          ) : null}
        </>
      )}

      <details className="rounded-2xl border border-line bg-surface">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 p-4 transition active:scale-[0.99]">
          <span className="flex items-center gap-2 font-display text-base font-semibold">
            <CheckIcon size={17} /> Delivered today
          </span>
          <span className="font-mono text-[11px] text-muted">
            {data?.deliveredToday ?? 0}
          </span>
        </summary>
        <div className="border-t border-line p-3">
          {recentDelivered.length === 0 ? (
            <p className="px-1 py-2 text-sm text-muted">No deliveries completed yet today.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {recentDelivered.map((order) => (
                <li
                  key={order.id}
                  className="flex items-center justify-between gap-2 rounded-xl bg-surface2/60 px-3 py-2 text-xs"
                >
                  <span className="min-w-0">
                    <span className="block font-mono font-semibold">{order.ref}</span>
                    <span className="block truncate text-muted">
                      {order.hostelId} · {formatClock(order.deliveredAt)}
                    </span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="block font-mono font-semibold">{formatPaise(order.total)}</span>
                    <span className="block text-muted">
                      {order.paymentStatus === "paid" ? "Paid online" : "Cash"}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </details>

      <OtpSheet
        order={otpOrder}
        otp={otp}
        setOtp={setOtp}
        message={otpMessage}
        busy={busyId === otpOrder?.id}
        onClose={() => {
          setOtpOrder(null);
          setOtp("");
          setOtpMessage(null);
        }}
        onVerify={() => void verifyOtp()}
      />

      {data?.settings.phone ? (
        <a
          href={`tel:${data.settings.phone}`}
          className="mx-auto inline-flex min-h-10 items-center gap-2 rounded-full border border-line bg-surface px-4 text-xs font-medium text-muted transition active:scale-95"
        >
          <PhoneIcon size={13} /> Shop support · {data.settings.phone}
        </a>
      ) : null}

      <span className="sr-only" aria-live="polite">
        {unassigned.length ? `${unassigned.length} orders waiting` : "No orders waiting"}
        {mine.some((order) => order.isLate) ? " Some orders are late" : ""}
      </span>
    </div>
    {slipOrder ? <PackingSlip order={slipOrder} /> : null}
    </>
  );
}

function OtpSheet({
  order,
  otp,
  setOtp,
  message,
  busy,
  onClose,
  onVerify,
}: {
  order: StaffOrderView | null;
  otp: string;
  setOtp: React.Dispatch<React.SetStateAction<string>>;
  message: string | null;
  busy: boolean;
  onClose: () => void;
  onVerify: () => void;
}) {
  return (
    <Sheet
      open={Boolean(order)}
      onClose={onClose}
      title="Verify delivery code"
      footer={
        <Button
          size="lg"
          className="w-full"
          disabled={otp.length !== 4 || busy}
          onClick={onVerify}
        >
          {busy ? "Verifying…" : "Verify code"}
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="flex items-start gap-2 rounded-xl bg-surface2 p-3 text-sm">
          <AlertIcon size={18} className="mt-0.5 shrink-0" />
          <p>
            Ask the customer for the 4-digit code shown on their tracking page for{" "}
            <span className="font-mono font-semibold">{order?.ref}</span>. The code is never
            shown on this screen.
          </p>
        </div>
        <p className="text-center font-mono text-3xl tracking-[0.4em]" aria-live="polite">
          {otp ? otp.padEnd(4, "•") : "••••"}
        </p>
        <div className="grid grid-cols-3 gap-2">
          {["1", "2", "3", "4", "5", "6", "7", "8", "9", "del", "0", "clear"].map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => {
                if (key === "del") setOtp((value) => value.slice(0, -1));
                else if (key === "clear") setOtp("");
                else setOtp((value) => (value.length < 4 ? value + key : value));
              }}
              className="h-12 rounded-lg border border-line bg-surface2 font-mono text-sm transition active:scale-95"
            >
              {key === "del" ? "Del" : key === "clear" ? "Clear" : key}
            </button>
          ))}
        </div>
        {message ? (
          <p className="text-sm text-accent" role="alert">
            {message}
          </p>
        ) : null}
        {order?.otpAttempts ? (
          <p className="text-xs text-muted">Failed attempts: {order.otpAttempts}/5</p>
        ) : null}
      </div>
    </Sheet>
  );
}
