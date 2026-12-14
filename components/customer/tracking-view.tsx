"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import {
  AlertIcon,
  CheckIcon,
  ClockIcon,
  PhoneIcon,
  PinIcon,
  ShieldIcon,
  TruckIcon,
} from "@/components/ui/icons";
import { EtaCountdown } from "./eta-countdown";
import { ShareOrder } from "./share-order";
import { PushToggle } from "@/components/pwa/push-toggle";
import { cn } from "@/lib/cn";
import { formatPaise } from "@/lib/money";
import { whatsappHref } from "@/lib/domain/legal";
import { STEPPER_STATUSES } from "@/lib/domain/order-state";
import type { OrderStatus, PublicOrder } from "@/types";
import { CampusMap } from "./campus-map";

function WhatsAppIcon({ size = 18 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 3.5a8.5 8.5 0 0 0-7.4 12.8L3.5 20.5l4.3-1.1A8.5 8.5 0 1 0 12 3.5Z" />
      <path d="M9 8.6c.2-.4.4-.4.6-.4h.5c.2 0 .3.1.4.3l.7 1.7c.1.2 0 .4-.1.5l-.4.5a6 6 0 0 0 1.8 1.8l.5-.4c.1-.1.3-.2.5-.1l1.7.7c.2.1.3.2.3.4v.5c0 .2-.1.4-.4.6-2.6 1-6.9-3.3-5.9-5.9Z" />
    </svg>
  );
}

function ClientTime({ iso }: { iso: string | null }) {
  const [text, setText] = useState("--:--");
  useEffect(() => {
    if (!iso) return;
    setText(
      new Date(iso).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true }),
    );
  }, [iso]);
  return <span suppressHydrationWarning>{text}</span>;
}

const STEP_LABELS = [
  "Order placed",
  "Accepted",
  "Preparing",
  "Out for delivery",
  "Arrived",
  "Delivered",
];

const CUSTOMER_STATUS: Record<
  OrderStatus,
  {
    label: string;
    short: string;
    hint: string;
    tone: "mint" | "coral" | "neutral" | "pine";
  }
> = {
  payment_pending: {
    label: "Awaiting payment confirmation",
    short: "Awaiting payment",
    hint: "This order is waiting for payment confirmation.",
    tone: "coral",
  },
  prescription_review: {
    label: "Prescription under review",
    short: "Rx review",
    hint: "Our pharmacist is checking your prescription before accepting the order.",
    tone: "neutral",
  },
  placed: {
    label: "Order placed · waiting for acceptance",
    short: "Waiting acceptance",
    hint: "The shop will accept your order shortly.",
    tone: "neutral",
  },
  accepted: {
    label: "Accepted · preparing",
    short: "Accepted",
    hint: "Our team has accepted your order and started preparing it.",
    tone: "pine",
  },
  packing: {
    label: "Preparing your order",
    short: "Preparing",
    hint: "Your items are being packed for delivery.",
    tone: "pine",
  },
  out_for_delivery: {
    label: "Out for delivery",
    short: "On the way",
    hint: "The delivery partner has left the shop.",
    tone: "pine",
  },
  arrived: {
    label: "Arrived at your hostel",
    short: "Arrived",
    hint: "Meet the delivery partner at your handoff point.",
    tone: "pine",
  },
  delivered: {
    label: "Delivered",
    short: "Delivered",
    hint: "Thanks for shopping with Campus Mart.",
    tone: "mint",
  },
  cancelled: {
    label: "Order cancelled",
    short: "Cancelled",
    hint: "Call the shop if you need help with this order.",
    tone: "coral",
  },
  rejected: {
    label: "Order rejected",
    short: "Rejected",
    hint: "Call the shop if you need help with this order.",
    tone: "coral",
  },
};

const STATUS_ICONS: Record<OrderStatus, typeof ClockIcon> = {
  payment_pending: ClockIcon,
  prescription_review: ShieldIcon,
  placed: ClockIcon,
  accepted: ClockIcon,
  packing: ClockIcon,
  out_for_delivery: TruckIcon,
  arrived: PinIcon,
  delivered: CheckIcon,
  cancelled: AlertIcon,
  rejected: AlertIcon,
};

export function TrackingView({
  initial,
  token,
  shopPhone,
  shopWhatsapp,
  shopName,
}: {
  initial: PublicOrder;
  token: string;
  shopPhone: string;
  shopWhatsapp?: string;
  shopName: string;
  celebrate?: boolean;
}) {
  const [order, setOrder] = useState<PublicOrder>(initial);
  const [live, setLive] = useState(false);

  useEffect(() => {
    if (typeof EventSource === "undefined") return;
    const source = new EventSource(`/api/orders/${token}/live`);
    source.onopen = () => setLive(true);
    source.onmessage = (event) => {
      try {
        setOrder(JSON.parse(event.data) as PublicOrder);
        setLive(true);
      } catch {
        /* ignore malformed frame */
      }
    };
    source.onerror = () => setLive(false);
    return () => source.close();
  }, [token]);

  const closed = order.status === "cancelled" || order.status === "rejected";
  const reviewing = order.status === "prescription_review";
  const stepIndex = closed
    ? -1
    : reviewing
      ? 0
      : Math.max(0, STEPPER_STATUSES.indexOf(order.status));
  const delivered = order.status === "delivered";
  const active = !delivered && !closed;
  const statusMeta = CUSTOMER_STATUS[order.status];
  const StatusIcon = STATUS_ICONS[order.status];
  const shopLabel = shopName.trim() || "Campus Drugs Mart";
  const whatsappLink = whatsappHref(
    shopWhatsapp?.trim() || shopPhone?.trim() || "",
    `Hello ${shopLabel}, I need help with my order ${order.ref}${order.hostelName ? ` for ${order.hostelName}` : ""}.`,
  );

  const stepTime = (index: number): string | null => {
    const status = STEPPER_STATUSES[index];
    switch (status) {
      case "placed":
        return order.placedAt;
      case "accepted":
        return order.acceptedAt;
      case "packing":
        return order.packingAt;
      case "out_for_delivery":
        return order.outForDeliveryAt;
      case "arrived":
        return order.arrivedAt;
      case "delivered":
        return order.deliveredAt;
      default:
        return null;
    }
  };

  const arrived = order.status === "arrived";
  const deliveryCodeCard =
    order.otp && active ? (
      <section className="rounded-2xl border border-pine/25 bg-pine p-4 text-cream">
        <p className="text-xs uppercase tracking-[0.16em] text-cream/60">Delivery code</p>
        <p className="mt-1 font-mono text-3xl font-semibold tracking-[0.35em]">{order.otp}</p>
        <p className="mt-1 text-xs text-cream/70">
          Share this 4-digit code with the delivery employee only when you receive your order.
        </p>
      </section>
    ) : null;

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-4 pb-10">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="font-mono text-xs uppercase tracking-[0.18em] text-muted">Order</p>
          <h1 className="font-display text-2xl font-semibold">{order.ref}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {live ? (
            <span className="flex items-center gap-1.5 text-[11px] text-muted">
              <span className="live-dot h-2 w-2 rounded-full bg-mint" /> Live
            </span>
          ) : null}
          <Badge tone={statusMeta.tone}>{statusMeta.short}</Badge>
          <ShareOrder title={`${shopName} order ${order.ref}`} />
        </div>
      </header>

      {active ? (
        <section
          aria-live="polite"
          className="flex items-start gap-3 rounded-2xl bg-surface p-4"
        >
          <span
            className={cn(
              "grid h-9 w-9 shrink-0 place-items-center rounded-full",
              statusMeta.tone === "coral"
                ? "bg-coral/15 text-coral"
                : statusMeta.tone === "mint"
                  ? "bg-mint/20 text-pine dark:text-mint"
                  : statusMeta.tone === "pine"
                    ? "bg-pine text-cream"
                    : "bg-surface2 text-muted",
            )}
          >
            <StatusIcon size={17} />
          </span>
          <div className="min-w-0">
            <p className="text-[11px] uppercase tracking-[0.14em] text-muted">Live status</p>
            <p className="font-display text-base font-semibold leading-snug">{statusMeta.label}</p>
            <p className="mt-0.5 text-xs text-muted">{statusMeta.hint}</p>
          </div>
        </section>
      ) : null}

      {arrived ? deliveryCodeCard : null}

      {active && order.paymentMode === "cod" && order.paymentStatus === "cod_due" ? (
        <p className="rounded-2xl border border-line bg-surface px-4 py-3 text-sm text-muted">
          Amount payable: {formatPaise(order.total)}
        </p>
      ) : null}

      {arrived ? (
        <p className="self-start rounded-full border border-mint/40 bg-mint/15 px-3 py-1.5 text-xs font-semibold text-pine dark:text-mint">
          At your gate — show this code
        </p>
      ) : active && order.status === "out_for_delivery" && order.etaDueAt ? (
        <div>
          <EtaCountdown dueAt={order.etaDueAt} isLate={order.isLate} />
        </div>
      ) : null}

      <PushToggle orderToken={token} topics={["order"]} label="Order alerts" />

      {reviewing ? (
        <div className="flex gap-2 rounded-xl border border-pine/30 bg-pine/10 p-3 text-sm">
          <ShieldIcon size={18} className="mt-0.5 shrink-0 text-pine dark:text-mint" />
          <p>
            Your prescription is with our pharmacist. The order is not accepted until it is verified —
            you will see the status change here.
          </p>
        </div>
      ) : null}

      {closed ? (
        <div className="flex gap-2 rounded-xl border border-accent/40 bg-accent/10 p-3 text-sm">
          <AlertIcon size={18} className="mt-0.5 shrink-0 text-accent" />
          <p>
            This order was {order.status === "rejected" ? "rejected" : "cancelled"}.
            {order.cancelReason ? ` Reason: ${order.cancelReason}` : " Please call the shop if you need help."}
          </p>
        </div>
      ) : null}

      {delivered ? (
        <div className="flex items-center gap-3 rounded-2xl border border-mint/50 bg-mint/15 p-4">
          <span className="grid h-10 w-10 place-items-center rounded-full bg-mint text-mint-ink">
            <CheckIcon size={22} />
          </span>
          <div>
            <p className="font-display text-base font-semibold">Delivered</p>
            <p className="text-xs text-muted">
              {order.paymentStatus === "paid"
                ? `Thanks! Paid: ${formatPaise(order.total)}`
                : order.paymentMode === "cod"
                  ? `Collected on delivery: ${formatPaise(order.total)}`
                  : `Amount: ${formatPaise(order.total)}`}
            </p>
          </div>
        </div>
      ) : null}

      <section className="rounded-2xl bg-surface p-4">
        <ol className="flex flex-col gap-0">
          {STEP_LABELS.map((label, index) => {
            const done = stepIndex > index || delivered;
            const current = stepIndex === index && !delivered;
            const iso = stepTime(index);
            return (
              <li key={label} className="flex gap-3">
                <div className="flex flex-col items-center">
                  <span
                    className={cn(
                      "grid h-6 w-6 place-items-center rounded-full border text-[10px] font-semibold",
                      done
                        ? "border-mint bg-mint text-mint-ink"
                        : current
                          ? "border-accent bg-accent text-accent-text"
                          : "border-line bg-surface2 text-muted",
                    )}
                  >
                    {done ? <CheckIcon size={13} /> : index + 1}
                  </span>
                  {index < STEP_LABELS.length - 1 ? (
                    <span
                      className={cn("my-0.5 h-6 w-0.5", done ? "bg-mint" : "bg-line")}
                      aria-hidden="true"
                    />
                  ) : null}
                </div>
                <div className="flex flex-1 items-start justify-between gap-2 pb-3">
                  <span
                    className={cn(
                      "text-sm",
                      current ? "font-semibold text-text" : done ? "text-text/80" : "text-muted",
                    )}
                  >
                    {label}
                  </span>
                  {iso ? (
                    <span className="font-mono text-[11px] text-muted">
                      <ClientTime iso={iso} />
                    </span>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ol>
      </section>

      {order.isLate && active ? (
        <div className="flex gap-2 rounded-xl border border-accent/40 bg-accent/10 p-3 text-sm">
          <ClockIcon size={18} className="mt-0.5 shrink-0 text-accent" />
          <p>Your order is taking a little longer than expected. The shop has been alerted.</p>
        </div>
      ) : order.etaMinutes && active ? (
        <div className="flex items-center justify-between rounded-2xl bg-surface p-4">
          <div>
            <p className="text-xs uppercase tracking-wide text-muted">Delivery estimate</p>
            <p className="font-display text-lg font-semibold">About {order.etaMinutes} minutes</p>
          </div>
          {order.etaDueAt ? (
            <span className="font-mono text-xs text-muted">
              by <ClientTime iso={order.etaDueAt} />
            </span>
          ) : null}
        </div>
      ) : (
        <div className="rounded-2xl bg-surface p-4 text-sm text-muted">
          {order.status === "placed" || order.status === "payment_pending"
            ? "Waiting for the shop to accept your order and set a delivery estimate."
            : "Your order is being prepared. A delivery estimate will appear here shortly."}
        </div>
      )}

      {!arrived ? deliveryCodeCard : null}

      <CampusMap hostelId={order.hostelId} active={active} live={order.liveLocation} />

      <section className="rounded-2xl bg-surface p-4">
        <div className="flex flex-col items-start gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-2">
          <h2 className="font-display text-base font-semibold">Order summary</h2>
          <span className="truncate text-xs text-muted">
            {order.hostelName} · {order.handoff === "room" ? `Room ${order.room}, floor ${order.floor}` : "Hostel gate"}
          </span>
        </div>
        <ul className="mt-3 flex flex-col gap-2 text-sm">
          {order.items.map((item) => (
            <li key={item.productId} className="flex justify-between gap-2">
              <span className="min-w-0 truncate">
                <span className="font-mono text-xs text-muted">{item.qty}×</span> {item.name}
              </span>
              <span className="font-mono">{formatPaise(item.lineTotal)}</span>
            </li>
          ))}
        </ul>
        <div className="mt-4 flex flex-col gap-1 text-sm">
          <div className="flex justify-between">
            <span className="text-muted">Subtotal</span>
            <span aria-hidden="true" className="bill-leader" />
            <span className="font-mono">{formatPaise(order.subtotal)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted">Delivery (flat)</span>
            <span aria-hidden="true" className="bill-leader" />
            <span className="font-mono text-pine dark:text-mint">{formatPaise(order.deliveryFee)}</span>
          </div>
          {order.referralDiscount > 0 ? (
            <div className="flex justify-between text-pine dark:text-mint">
              <span>Referral discount</span>
              <span className="font-mono">-{formatPaise(order.referralDiscount)}</span>
            </div>
          ) : null}
          {order.referralCreditUsed > 0 ? (
            <div className="flex justify-between text-pine dark:text-mint">
              <span>Referral credit</span>
              <span className="font-mono">-{formatPaise(order.referralCreditUsed)}</span>
            </div>
          ) : null}
          <div className="mt-1 flex justify-between text-base font-semibold">
            <span>
              {order.paymentStatus === "paid"
                ? "Paid"
                : delivered
                  ? "Collected"
                  : closed
                    ? "Order total"
                    : "Amount to pay"}
            </span>
            <span aria-hidden="true" className="bill-leader" />
            <span className="font-mono">{formatPaise(order.total)}</span>
          </div>
        </div>
      </section>

      <div className="flex flex-wrap gap-2">
        <a
          href={`tel:${shopPhone}`}
          className="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-xl border border-line bg-surface px-4 text-sm font-medium"
        >
          <PhoneIcon size={18} /> Call {shopName}
        </a>
        {whatsappLink ? (
          <a
            href={whatsappLink}
            target="_blank"
            rel="noreferrer"
            aria-label={`Message ${shopLabel} on WhatsApp about order ${order.ref}`}
            className="inline-flex h-11 min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl border border-line bg-surface px-4 text-sm font-medium"
          >
            <WhatsAppIcon size={18} /> WhatsApp
          </a>
        ) : null}
        <ButtonLink href="/shop" variant="outline" size="md" className="flex-1">
          Order something else
        </ButtonLink>
      </div>

      <p className="text-center text-xs text-muted">
        Bookmark this page to check status. Need help?{" "}
        <Link href="/orders" className="underline">
          See all your orders
        </Link>
        .
      </p>
    </div>
  );
}
