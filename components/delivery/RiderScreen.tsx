"use client";

/**
 * Simplified rider view (/hub/delivery/rider), A6.
 *
 * Reuses the EXISTING staff APIs only — no new endpoints:
 *  - GET  /api/staff/dashboard            (available + my orders, ETA/settings read-only)
 *  - POST /api/staff/orders/:id/action    (claim / packing / out_for_delivery /
 *                                          arrived / verify_otp / delivered)
 * Auth is the staff session (requireAuth("staff") server-side); an
 * unauthenticated rider gets a sign-in link to /hub/delivery/login instead of a
 * dead screen. ETA setting and shift start/end stay in the full /hub/delivery
 * console — they are shown read-only here from the dashboard payload.
 */

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonClass } from "@/components/ui/button";
import { AlertIcon, CheckIcon, ClockIcon, PhoneIcon, PinIcon, ShieldIcon } from "@/components/ui/icons";
import { Sheet } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/states";
import { cn } from "@/lib/cn";
import { delayAssessment } from "@/lib/orders-guard/delay";
import {
  riderActionBody,
  shapeRiderBoard,
  type RiderActionBody,
  type RiderCard,
} from "@/lib/orders-guard/rider";
import { formatPaise } from "@/lib/money";
import type { StaffDashboard, StaffOrderView } from "@/lib/services/staff";

type DashboardPayload =
  | { ok: true; data: StaffDashboard }
  | { ok: false; error: { message: string } };

function paymentLabel(card: RiderCard): string {
  if (card.paymentStatus === "paid") return "Paid online";
  if (card.paymentStatus === "cod_due") return "Cash due";
  if (card.paymentStatus === "refunded") return "Refunded";
  return "Payment pending";
}

function formatClock(iso: string | null): string {
  if (!iso) return "";
  return new Date(iso).toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}

function mapHref(card: RiderCard): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
    `Sandip University campus ${card.hostelId}`,
  )}`;
}

function RiderOrderCard({
  card,
  raw,
  busy,
  onAction,
  onOpenOtp,
}: {
  card: RiderCard;
  raw: StaffOrderView | undefined;
  busy: boolean;
  onAction: (card: RiderCard, body: RiderActionBody) => void;
  onOpenOtp: (card: RiderCard) => void;
}) {
  const delay = raw ? delayAssessment(raw) : null;
  const showDeliveredWarning =
    card.status === "arrived" && card.nextAction === "delivered" && card.paymentBlocked;

  return (
    <article className="rounded-2xl border border-line bg-surface p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-mono text-lg font-semibold">{card.ref}</p>
          <p className="mt-0.5 text-sm text-muted">
            {card.hostelId} · {card.handoffLabel}
          </p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <p className="font-mono text-xl font-semibold">{formatPaise(card.totalPaise)}</p>
          <span className="text-[11px] font-semibold uppercase tracking-wide text-muted">
            {paymentLabel(card)}
          </span>
        </div>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Badge tone={card.isLate ? "coral" : "neutral"}>
          {card.isLate ? "Late" : card.statusLabel}
        </Badge>
        {delay?.delayed ? (
          <Badge tone="coral">
            <ClockIcon size={11} /> Long wait
          </Badge>
        ) : null}
        {card.etaMinutes ? (
          <span className="text-xs text-muted">
            ETA {card.etaMinutes} min
            {card.etaDueAt ? ` · by ${formatClock(card.etaDueAt)}` : ""}
          </span>
        ) : null}
      </div>

      <p className="mt-1 text-base font-medium">{card.customerName}</p>
      <p className="mt-2 rounded-xl bg-surface2/70 px-3 py-2.5 text-base leading-relaxed">
        {card.itemsSummary}
      </p>

      {card.cashToCollectPaise > 0 ? (
        <p className="mt-2 text-base font-semibold">
          Cash to collect: <span className="font-mono">{formatPaise(card.cashToCollectPaise)}</span>
        </p>
      ) : null}

      {showDeliveredWarning ? (
        <p className="mt-2 rounded-lg border border-coral/30 bg-coral/10 px-3 py-2 text-sm text-coral">
          {card.paymentStatus === "refunded"
            ? "This order was refunded. Do not hand over the order."
            : "Online payment has not been confirmed. Do not hand over the order."}
        </p>
      ) : null}

      {card.nextAction === "verify_otp" ? (
        <p className="mt-2 flex items-center gap-1.5 text-sm text-muted">
          <ShieldIcon size={15} /> Ask the customer for their 4-digit handover code.
        </p>
      ) : null}
      {card.nextAction === "delivered" && !card.paymentBlocked ? (
        <p className="mt-2 flex items-center gap-1.5 text-sm font-medium text-pine dark:text-mint">
          <CheckIcon size={15} /> Ready to complete
        </p>
      ) : null}

      {card.nextAction ? (
        card.nextAction === "verify_otp" ? (
          <Button
            size="lg"
            className="mt-3 min-h-14 w-full text-lg"
            disabled={busy}
            onClick={() => onOpenOtp(card)}
          >
            <ShieldIcon size={20} /> {card.primaryActionLabel}
          </Button>
        ) : (
          <Button
            size="lg"
            className="mt-3 min-h-14 w-full text-lg"
            disabled={busy || (card.nextAction === "delivered" && card.paymentBlocked)}
            onClick={() => {
              if (!raw) return;
              const body = riderActionBody(card.nextAction ?? "claim", raw);
              if (body) onAction(card, body);
            }}
          >
            {busy ? "Updating…" : card.primaryActionLabel}
          </Button>
        )
      ) : null}

      <div className="mt-2 flex items-center gap-1">
        <a
          href={`tel:${card.customerPhone}`}
          aria-label={`Call ${card.customerName}`}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-3 text-sm font-medium text-muted transition hover:bg-surface2 hover:text-text active:scale-95"
        >
          <PhoneIcon size={16} /> Call customer
        </a>
        <a
          href={mapHref(card)}
          target="_blank"
          rel="noreferrer"
          className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-3 text-sm font-medium text-muted transition hover:bg-surface2 hover:text-text active:scale-95"
        >
          <PinIcon size={16} /> Map
        </a>
      </div>
    </article>
  );
}

export function RiderScreen() {
  const [data, setData] = useState<StaffDashboard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [unauthenticated, setUnauthenticated] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [otpCard, setOtpCard] = useState<RiderCard | null>(null);
  const [otp, setOtp] = useState("");
  const [otpMessage, setOtpMessage] = useState<string | null>(null);
  const unauthenticatedRef = useRef(false);

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/staff/dashboard", { cache: "no-store" });
      const payload = (await response.json()) as DashboardPayload;
      if (response.status === 401 || response.status === 403) {
        unauthenticatedRef.current = true;
        setUnauthenticated(true);
        setError(null);
        return;
      }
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
    const timer = setInterval(() => {
      if (!unauthenticatedRef.current) void load();
    }, 4000);
    return () => clearInterval(timer);
  }, [load]);

  const act = async (card: RiderCard, body: RiderActionBody) => {
    setBusyId(card.orderId);
    setError(null);
    try {
      const response = await fetch(`/api/staff/orders/${card.orderId}/action`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const payload = (await response.json()) as
        | { ok: true }
        | { ok: false; error: { message: string } };
      if (!response.ok || !payload.ok) {
        setError(payload.ok ? "Action failed." : payload.error.message);
      } else {
        await load();
      }
    } catch {
      setError("Network problem. Try again.");
    } finally {
      setBusyId(null);
    }
  };

  const ordersById = new Map(
    [...(data?.unassigned ?? []), ...(data?.mine ?? [])].map((order) => [order.id, order]),
  );
  const otpOrder = otpCard ? ordersById.get(otpCard.orderId) : undefined;

  const verifyOtp = async () => {
    if (!otpCard || !otpOrder) return;
    const body = riderActionBody("verify_otp", otpOrder, otp);
    if (!body) {
      setOtpMessage("Enter the 4-digit code.");
      return;
    }
    setOtpMessage(null);
    setBusyId(otpCard.orderId);
    try {
      const response = await fetch(`/api/staff/orders/${otpCard.orderId}/action`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const payload = (await response.json()) as
        | { ok: true; data: { verified: boolean; attemptsLeft: number } }
        | { ok: false; error: { message: string } };
      if (!response.ok || !payload.ok) {
        setOtpMessage(payload.ok ? "Could not verify." : payload.error.message);
      } else if (payload.data.verified) {
        setOtpCard(null);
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

  const board = data ? shapeRiderBoard(data) : null;

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-3 pb-16 pt-4 sm:px-4">
      <header className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1">
          <h1 className="font-display text-2xl font-semibold">Rider deliveries</h1>
          <p className="text-sm text-muted">Accept, carry and hand over — one big button per order.</p>
        </div>
        <Link href="/hub" className={buttonClass("outline", "sm")}>
          Hub
        </Link>
        <Link href="/hub/delivery" className={buttonClass("outline", "sm")}>
          Full console
        </Link>
        <Button type="button" size="sm" variant="outline" disabled={unauthenticated} onClick={() => void load()}>
          Refresh
        </Button>
      </header>

      {unauthenticated ? (
        <section className="rounded-2xl border border-line bg-surface p-5 text-center">
          <ShieldIcon size={28} className="mx-auto text-muted" />
          <h2 className="mt-2 font-display text-lg font-semibold">Sign in as delivery staff</h2>
          <p className="mt-1 text-sm text-muted">
            Rider orders need a staff sign-in. After signing in, come back here for the simple
            delivery view.
          </p>
          <Link href="/hub/delivery/login" className={buttonClass("accent", "lg", "mt-4 w-full")}>
            Go to staff sign in
          </Link>
        </section>
      ) : null}

      {error ? (
        <p role="alert" className="rounded-xl border border-accent/40 bg-accent/10 px-3 py-2 text-sm text-accent">
          {error}
        </p>
      ) : null}

      {!data && !error && !unauthenticated ? (
        <div className="flex flex-col gap-3" aria-label="Loading orders">
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-36 w-full" />
          <Skeleton className="h-36 w-full" />
        </div>
      ) : null}

      {board ? (
        <>
          <section className="grid grid-cols-3 gap-2" aria-label="Today summary">
            <div className="rounded-2xl border border-line bg-surface px-3 py-2.5 text-center">
              <p className="font-display text-xl font-semibold">{board.available.length}</p>
              <p className="text-[11px] uppercase tracking-wide text-muted">Available</p>
            </div>
            <div className="rounded-2xl border border-line bg-surface px-3 py-2.5 text-center">
              <p className="font-mono text-base font-semibold sm:text-xl">
                {formatPaise(board.cashToCollectPaise)}
              </p>
              <p className="text-[11px] uppercase tracking-wide text-muted">Cash to collect</p>
            </div>
            <div className="rounded-2xl border border-line bg-surface px-3 py-2.5 text-center">
              <p className="font-display text-xl font-semibold">{board.deliveredToday}</p>
              <p className="text-[11px] uppercase tracking-wide text-muted">
                Delivered · {formatPaise(board.todayTotalPaise)}
              </p>
            </div>
          </section>
          <p className="-mt-2 text-center text-xs text-muted">
            {data?.shiftActive
              ? "Shift active."
              : "Shift not started — start it in the full staff console."}
          </p>

          <section className="flex flex-col gap-2.5" aria-label="Available orders">
            <h2 className="font-display text-lg font-semibold">
              Available orders{" "}
              <span className="font-mono text-sm text-muted">({board.available.length})</span>
            </h2>
            {board.available.length === 0 ? (
              <p className="rounded-2xl border border-dashed border-line bg-surface/60 px-4 py-3 text-center text-sm text-muted">
                No orders waiting to be accepted.
              </p>
            ) : (
              board.available.map((card) => (
                <RiderOrderCard
                  key={card.orderId}
                  card={card}
                  raw={ordersById.get(card.orderId)}
                  busy={busyId === card.orderId}
                  onAction={(item, body) => void act(item, body)}
                  onOpenOtp={(item) => {
                    setOtpCard(item);
                    setOtp("");
                    setOtpMessage(null);
                  }}
                />
              ))
            )}
          </section>

          <section className="flex flex-col gap-2.5" aria-label="My deliveries">
            <h2 className="font-display text-lg font-semibold">
              My deliveries{" "}
              <span className="font-mono text-sm text-muted">({board.mine.length})</span>
            </h2>
            {board.mine.length === 0 ? (
              <p className="rounded-2xl border border-dashed border-line bg-surface/60 px-4 py-6 text-center text-sm text-muted">
                No deliveries assigned to you yet. Accept an available order to start.
              </p>
            ) : (
              board.mine.map((card) => (
                <RiderOrderCard
                  key={card.orderId}
                  card={card}
                  raw={ordersById.get(card.orderId)}
                  busy={busyId === card.orderId}
                  onAction={(item, body) => void act(item, body)}
                  onOpenOtp={(item) => {
                    setOtpCard(item);
                    setOtp("");
                    setOtpMessage(null);
                  }}
                />
              ))
            )}
          </section>

          <p className="text-center text-xs text-muted">
            This screen refreshes every 4 seconds. Need ETA or shift controls? Use the{" "}
            <Link href="/hub/delivery" className="font-medium text-accent underline">
              full staff console
            </Link>
            .
          </p>
        </>
      ) : null}

      <Sheet
        open={Boolean(otpCard)}
        onClose={() => {
          setOtpCard(null);
          setOtp("");
          setOtpMessage(null);
        }}
        title="Handover code"
        footer={
          <Button
            size="lg"
            className="min-h-14 w-full text-lg"
            disabled={otp.length !== 4 || busyId === otpCard?.orderId}
            onClick={() => void verifyOtp()}
          >
            {busyId === otpCard?.orderId ? "Verifying…" : "Verify code"}
          </Button>
        }
      >
        <div className="flex flex-col gap-4">
          <div className="flex items-start gap-2 rounded-xl bg-surface2 p-3 text-sm">
            <AlertIcon size={18} className="mt-0.5 shrink-0" />
            <p>
              Ask the customer for the 4-digit code on their tracking page for{" "}
              <span className="font-mono font-semibold">{otpCard?.ref}</span>. The code is never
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
                className={cn(
                  "min-h-12 rounded-lg border border-line bg-surface2 font-mono text-base transition active:scale-95",
                )}
              >
                {key === "del" ? "Del" : key === "clear" ? "Clear" : key}
              </button>
            ))}
          </div>
          {otpMessage ? (
            <p className="text-sm text-accent" role="alert">
              {otpMessage}
            </p>
          ) : null}
          {otpOrder?.otpAttempts ? (
            <p className="text-xs text-muted">Failed attempts: {otpOrder.otpAttempts}/5</p>
          ) : null}
        </div>
      </Sheet>
    </div>
  );
}
