"use client";

import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  CartIcon,
  MinusIcon,
  PhoneIcon,
  PlusIcon,
  ShieldIcon,
  TruckIcon,
} from "@/components/ui/icons";
import { formatPaise } from "@/lib/money";
import { flyToCart } from "@/lib/cart-flight";
import type { Product } from "@/types";
import { useShop } from "@/components/customer/store";

/** Live shop values the purchase card needs. Everything is optional in spirit: empty values are simply omitted. */
export interface BuyBoxInfo {
  deliveryWindowLabel: string;
  deliveryFee: number;
  phone: string;
  codEnabled: boolean;
}

export function BuyBox({ product, info }: { product: Product; info: BuyBoxInfo }) {
  const { addItem, cart } = useShop();
  const [qty, setQty] = useState(1);
  const [added, setAdded] = useState(false);
  const disabled = !product.inStock || product.stockQty <= 0;
  const inCart = cart.find((line) => line.productId === product.id)?.qty ?? 0;
  const inStock = product.inStock && product.stockQty > 0;
  const lineTotal = product.price * qty;

  const changeQty = (next: number) => {
    setQty(Math.min(20, Math.max(1, next)));
    setAdded(false);
  };

  const windowLabel = info.deliveryWindowLabel.trim();
  const phone = info.phone.trim();
  const deliveryFeeLabel =
    Number.isFinite(info.deliveryFee) && info.deliveryFee > 0
      ? formatPaise(info.deliveryFee)
      : info.deliveryFee === 0
        ? "Free"
        : null;
  const deliveryLine =
    ["Hostel delivery", deliveryFeeLabel, windowLabel ? `${windowLabel} IST` : null]
      .filter(Boolean)
      .join(" · ");
  const deliveryFeeAmount =
    Number.isFinite(info.deliveryFee) && info.deliveryFee > 0 ? info.deliveryFee : 0;
  const paymentLabel = info.codEnabled
    ? `Total payable at checkout: ${formatPaise(lineTotal + deliveryFeeAmount)}`
    : "Payments are paused right now";
  const stockLabel = inStock ? "In stock" : "Out of stock";

  return (
    <div className="flex flex-col gap-3">
      {/*
        One purchase card for both breakpoints. On mobile it is inline in the
        page flow (no fixed bar, no spacer); from sm: up it unwraps into the
        original roomy desktop layout.
      */}
      <section
        aria-label="Purchase options"
        className="flex flex-col gap-2.5 rounded-2xl border border-line/70 bg-surface p-3 sm:gap-3 sm:rounded-none sm:border-0 sm:bg-transparent sm:p-0"
      >
        <div className="flex items-center gap-2.5 sm:gap-3">
          <span className="shrink-0 text-xs text-muted sm:text-sm">Quantity</span>
          <div className="flex shrink-0 items-center gap-0.5 rounded-xl border border-line p-0.5 sm:gap-1 sm:p-1">
            <button
              type="button"
              onClick={() => changeQty(qty - 1)}
              className="grid h-10 w-10 place-items-center rounded-lg transition hover:bg-surface2 active:bg-surface2 sm:h-8 sm:w-8"
              aria-label="Decrease quantity"
            >
              <MinusIcon size={16} />
            </button>
            <span className="w-6 text-center font-mono text-sm font-semibold sm:w-7" aria-live="polite">
              {qty}
            </span>
            <button
              type="button"
              onClick={() => changeQty(qty + 1)}
              className="grid h-10 w-10 place-items-center rounded-lg transition hover:bg-surface2 active:bg-surface2 sm:h-8 sm:w-8"
              aria-label="Increase quantity"
            >
              <PlusIcon size={16} />
            </button>
          </div>
          <div className="ml-auto min-w-0 text-right">
            <span className="block truncate font-mono text-lg font-bold leading-none" aria-live="polite">
              {formatPaise(lineTotal)}
            </span>
            <span className="mt-0.5 block truncate text-[10px] text-muted">
              {formatPaise(product.price)} × {qty}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button
            size="md"
            className="h-11 min-h-11 min-w-0 flex-1 text-sm active:scale-[0.98] sm:h-13 sm:text-base"
            disabled={disabled}
            onClick={(event) => {
              addItem(product.id, qty);
              flyToCart(event.currentTarget);
              setAdded(true);
            }}
          >
            {disabled ? "Out of stock" : added ? "Added to cart" : "Add to cart"}
          </Button>

          {phone ? (
            <a
              href={`tel:${phone}`}
              aria-label={`Call the shop at ${phone}`}
              className="inline-flex h-11 min-h-11 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-line bg-surface px-3 text-xs font-semibold transition hover:border-accent/60 active:scale-[0.98] sm:h-13 sm:px-4 sm:text-sm"
            >
              <PhoneIcon size={15} />
              Call the shop
            </a>
          ) : null}

          <Link
            href="/cart"
            className="grid h-11 min-h-11 min-w-11 shrink-0 place-items-center rounded-xl bg-surface2 px-3 text-xs font-semibold transition active:scale-[0.98] sm:h-13 sm:px-4 sm:text-sm"
            aria-label={`Open cart${inCart > 0 ? `, ${inCart} items` : ""}`}
          >
            <span className="inline-flex items-center gap-1.5">
              <CartIcon size={15} />
              <span className="hidden sm:inline">Cart{inCart > 0 ? ` (${inCart})` : ""}</span>
            </span>
          </Link>
        </div>

        <div className="flex flex-col gap-1 sm:gap-1.5">
          <p className="flex items-center gap-1.5 text-[11px] sm:hidden">
            <span
              className={`h-1.5 w-1.5 shrink-0 rounded-full ${inStock ? "bg-mint" : "bg-muted"}`}
              aria-hidden="true"
            />
            <span className={inStock ? "font-medium text-mint" : "text-muted"}>{stockLabel}</span>
          </p>
          <p className="flex items-start gap-1.5 text-[11px] leading-snug text-muted sm:text-xs">
            <TruckIcon size={13} className="mt-0.5 shrink-0" />
            <span>{deliveryLine}</span>
          </p>
          <p className="flex items-start gap-1.5 text-[11px] leading-snug text-muted sm:text-xs">
            <ShieldIcon size={13} className="mt-0.5 shrink-0" />
            <span>{paymentLabel}</span>
          </p>
        </div>
      </section>

      {product.rxRequired ? (
        <div className="flex gap-2 rounded-xl bg-surface2 p-3 text-xs">
          <ShieldIcon size={16} className="mt-0.5 shrink-0" />
          This medicine needs a valid prescription. You can upload it at checkout; our pharmacist reviews it before accepting.
        </div>
      ) : null}
    </div>
  );
}
