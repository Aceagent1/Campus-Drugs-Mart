"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { EmptyState, Skeleton } from "@/components/ui/states";
import { BoxIcon } from "@/components/ui/icons";
import { formatPaise } from "@/lib/money";
import type { CatalogData } from "@/hooks/useCatalog";
import type { OrderStatus } from "@/types";
import { useShop } from "./store";

const CUSTOMER_STATUS_LABELS: Record<OrderStatus, string> = {
  payment_pending: "Awaiting payment",
  prescription_review: "Prescription review",
  placed: "Order placed · waiting for acceptance",
  accepted: "Accepted · preparing",
  packing: "Preparing your order",
  out_for_delivery: "Out for delivery",
  arrived: "Arrived at your hostel",
  delivered: "Delivered",
  cancelled: "Cancelled",
  rejected: "Rejected",
};

function statusTone(status: OrderStatus): "mint" | "coral" | "neutral" | "pine" {
  if (status === "delivered") return "mint";
  if (status === "cancelled" || status === "rejected" || status === "payment_pending") {
    return "coral";
  }
  if (
    status === "accepted" ||
    status === "packing" ||
    status === "out_for_delivery" ||
    status === "arrived"
  ) {
    return "pine";
  }
  return "neutral";
}

export function OrderHistory() {
  const { orders, hydrated, addItem } = useShop();
  const [liveStatus, setLiveStatus] = useState<Record<string, OrderStatus>>({});
  const [note, setNote] = useState<string | null>(null);
  const [busyRef, setBusyRef] = useState<string | null>(null);

  useEffect(() => {
    if (!hydrated || orders.length === 0) return;
    let cancelled = false;
    const refresh = async () => {
      const entries = await Promise.all(
        orders.slice(0, 10).map(async (order) => {
          try {
            const response = await fetch(`/api/orders/${order.token}`, { cache: "no-store" });
            const payload = (await response.json()) as
              | { ok: true; data: { status: OrderStatus } }
              | { ok: false };
            return payload.ok ? ([order.ref, payload.data.status] as const) : null;
          } catch {
            return null;
          }
        }),
      );
      if (cancelled) return;
      setLiveStatus((current) => {
        const next = { ...current };
        entries.forEach((entry) => {
          if (entry) next[entry[0]] = entry[1];
        });
        return next;
      });
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 20_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [hydrated, orders]);

  const reorder = async (token: string) => {
    setNote(null);
    setBusyRef(token);
    try {
      const response = await fetch("/api/catalog", { cache: "no-store" });
      const payload = (await response.json()) as { ok: boolean; data?: CatalogData };
      if (!payload.ok || !payload.data) throw new Error("Could not load the shop.");
      const catalog = payload.data;
      const saved = orders.find((order) => order.token === token);
      if (!saved) return;

      let added = 0;
      let skipped = 0;
      for (const item of saved.items) {
        const product = catalog.products.find((candidate) => candidate.id === item.productId);
        if (!product || !product.inStock || product.stockQty < item.qty) {
          skipped += 1;
          continue;
        }
        addItem(product.id, item.qty);
        added += 1;
      }

      setNote(
        added === 0
          ? "None of those items are available right now. Prices and stock were re-checked."
          : skipped > 0
            ? `Added ${added} item${added === 1 ? "" : "s"} at today's prices. ${skipped} unavailable item${skipped === 1 ? "" : "s"} skipped.`
            : `Added ${added} item${added === 1 ? "" : "s"} at today's prices.`,
      );
    } catch (caught) {
      setNote(caught instanceof Error ? caught.message : "Could not reorder right now.");
    } finally {
      setBusyRef(null);
    }
  };

  if (!hydrated) {
    return (
      <div className="flex flex-col gap-3">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-24 w-full" />
      </div>
    );
  }

  if (orders.length === 0) {
    return (
      <EmptyState
        icon={<BoxIcon size={26} />}
        title="No orders on this device yet"
        body="Orders you place are saved here so you can track them or reorder in one tap."
        action={<ButtonLink href="/shop" size="sm">Start shopping</ButtonLink>}
      />
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {note ? (
        <p className="rounded-xl bg-mint/15 px-3 py-2 text-sm">
          {note}{" "}
          <Link href="/cart" className="font-semibold text-accent underline">
            View cart
          </Link>
        </p>
      ) : null}

      <ul className="flex flex-col gap-3">
        {orders.map((order) => {
          const status = liveStatus[order.ref] ?? (order.status as OrderStatus);
          return (
            <li key={order.ref} className="rounded-2xl border border-line bg-surface p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate font-mono text-sm font-semibold">{order.ref}</p>
                  <p className="text-xs text-muted">
                    {order.hostelId} · <Time iso={order.createdAt} />
                  </p>
                </div>
                <Badge
                  tone={statusTone(status)}
                  className="max-w-[66%] whitespace-normal text-right leading-snug"
                >
                  {CUSTOMER_STATUS_LABELS[status] ?? status}
                </Badge>
              </div>

              <div className="mt-3 flex items-end justify-between gap-2">
                <p className="font-mono text-base">{formatPaise(order.total)}</p>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={busyRef === order.token}
                    onClick={() => void reorder(order.token)}
                  >
                    {busyRef === order.token ? "Checking…" : "Reorder"}
                  </Button>
                  <Link
                    href={`/track/${order.token}`}
                    className="inline-flex h-9 items-center rounded-lg bg-pine px-3 text-sm font-medium text-cream"
                  >
                    Track
                  </Link>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Time({ iso }: { iso: string }) {
  const [text, setText] = useState("");
  useEffect(() => {
    setText(
      new Date(iso).toLocaleString("en-IN", {
        day: "2-digit",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      }),
    );
  }, [iso]);
  return <span suppressHydrationWarning>{text || "—"}</span>;
}
