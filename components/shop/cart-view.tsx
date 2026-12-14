"use client";

import Link from "next/link";
import { useShop } from "@/components/customer/store";
import { ButtonLink } from "@/components/ui/button";
import { BasketIcon, ClockIcon, MinusIcon, PlusIcon, TrashIcon } from "@/components/ui/icons";
import { ProductImage } from "@/components/ui/product-image";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/states";
import { useCatalog } from "@/hooks/useCatalog";
import { deliveryWindowLabel, resolveDeliveryWindow } from "@/lib/domain/delivery-window";
import { computeDeliveryFee } from "@/lib/domain/pricing";
import { formatPaise } from "@/lib/money";

export function CartView() {
  const { cart, hydrated, setQty, removeItem } = useShop();
  const { data, loading, error } = useCatalog();

  if (!hydrated || (loading && !data)) {
    return (
      <div className="flex flex-col gap-3">
        <Skeleton className="h-20 w-full rounded-2xl" />
        <Skeleton className="h-20 w-full rounded-2xl" />
        <Skeleton className="h-36 w-full rounded-2xl" />
      </div>
    );
  }

  if (error && !data) return <ErrorState body={error} />;

  const lines = cart.flatMap((line) => {
    const product = data?.products.find((item) => item.id === line.productId);
    return product ? [{ line, product }] : [];
  });
  const subtotal = lines.reduce((sum, entry) => sum + entry.product.price * entry.line.qty, 0);
  const deliveryFee = data ? computeDeliveryFee(subtotal, data.settings) : 0;
  const itemCount = lines.reduce((sum, entry) => sum + entry.line.qty, 0);

  if (lines.length === 0) {
    return (
      <EmptyState
        icon={<BasketIcon size={26} />}
        title="Your cart is empty"
        body={`Add snacks, skincare or daily essentials — flat ${formatPaise(
          data?.settings.deliveryFee ?? 2000,
        )} delivery to your hostel gate.`}
        action={
          <ButtonLink href="/shop" size="sm" className="active:scale-[0.98]">
            Start shopping
          </ButtonLink>
        }
      />
    );
  }

  return (
    <div className="flex flex-col gap-3 sm:gap-4">
      <header className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-display text-xl font-bold tracking-tight sm:text-2xl">Your cart</h1>
          <p className="mt-0.5 text-[11px] text-muted sm:text-xs">
            {itemCount} {itemCount === 1 ? "item" : "items"} · Flat {formatPaise(deliveryFee)} delivery to your gate
          </p>
        </div>
        <Link
          href="/shop"
          className="shrink-0 rounded-full bg-surface2 px-2.5 py-1.5 text-[10px] font-semibold text-muted transition hover:text-text active:scale-95 sm:text-[11px]"
        >
          + Add more
        </Link>
      </header>

      <ul className="flex flex-col gap-2">
        {lines.map(({ line, product }) => (
          <li key={product.id} className="flex gap-2.5 rounded-2xl bg-surface p-2.5 sm:gap-3 sm:p-3">
            <Link href={`/product/${product.slug}`} className="shrink-0">
              <ProductImage product={product} className="h-16 w-16 sm:h-20 sm:w-20" />
            </Link>
            <div className="flex min-w-0 flex-1 flex-col">
              <div className="flex items-start justify-between gap-1">
                <Link
                  href={`/product/${product.slug}`}
                  className="line-clamp-2 text-[13px] font-semibold leading-snug hover:text-accent sm:text-sm"
                >
                  {product.name}
                </Link>
                <button
                  type="button"
                  onClick={() => removeItem(product.id)}
                  className="-m-1 grid h-9 w-9 shrink-0 place-items-center text-muted transition hover:text-accent active:scale-[0.98] sm:h-10 sm:w-10"
                  aria-label={`Remove ${product.name}`}
                >
                  <TrashIcon size={15} />
                </button>
              </div>
              <p className="text-[10px] text-muted sm:text-[11px]">{product.unit}</p>
              <div className="mt-auto flex items-center justify-between gap-2 pt-1.5">
                <div className="flex items-center gap-0.5 rounded-lg border border-line p-0.5">
                  <button
                    type="button"
                    className="grid h-9 w-9 place-items-center rounded transition hover:bg-surface2 active:scale-[0.96] sm:h-10 sm:w-10"
                    onClick={() => setQty(product.id, line.qty - 1)}
                    aria-label={`Decrease ${product.name} quantity`}
                  >
                    <MinusIcon size={14} />
                  </button>
                  <span className="w-5 text-center font-mono text-xs font-semibold" aria-live="polite">
                    {line.qty}
                  </span>
                  <button
                    type="button"
                    className="grid h-9 w-9 place-items-center rounded transition hover:bg-surface2 active:scale-[0.96] sm:h-10 sm:w-10"
                    onClick={() => setQty(product.id, line.qty + 1)}
                    aria-label={`Increase ${product.name} quantity`}
                  >
                    <PlusIcon size={14} />
                  </button>
                </div>
                <span className="shrink-0 font-mono text-[13px] font-bold sm:text-sm">
                  {formatPaise(product.price * line.qty)}
                </span>
              </div>
            </div>
          </li>
        ))}
      </ul>

      <section className="rounded-2xl bg-surface p-3.5 sm:p-4">
        <h2 className="mb-2.5 font-display text-sm font-bold sm:mb-3 sm:text-base">Bill details</h2>
        <div className="flex flex-col gap-2 text-[13px] sm:text-sm">
          <div className="flex justify-between gap-3">
            <span className="text-muted">Item total ({itemCount})</span>
            <span aria-hidden="true" className="bill-leader" />
            <span className="font-mono">{formatPaise(subtotal)}</span>
          </div>
          <div className="flex justify-between gap-3">
            <span className="text-muted">Flat delivery</span>
            <span aria-hidden="true" className="bill-leader" />
            <span className="font-mono">{formatPaise(deliveryFee)}</span>
          </div>
          <div className="mt-1 flex justify-between border-t border-line/70 pt-2 text-base font-bold">
            <span>Total</span>
            <span aria-hidden="true" className="bill-leader" />
            <span className="font-mono">{formatPaise(subtotal + deliveryFee)}</span>
          </div>
        </div>
        <p className="mt-2.5 flex items-start gap-2 rounded-lg bg-surface2 p-2.5 text-[11px] leading-relaxed text-muted sm:mt-3 sm:text-xs">
          <ClockIcon size={14} className="mt-0.5 shrink-0" />
          Orders are delivered to your hostel gate between{" "}
          {deliveryWindowLabel(resolveDeliveryWindow(data?.settings ?? {}))} IST.
        </p>
        <div className="mt-3 hidden lg:block">
          <ButtonLink href="/checkout" size="lg" className="w-full active:scale-[0.98]">
            Continue to checkout
          </ButtonLink>
        </div>
      </section>

      <div className="h-20 lg:hidden" aria-hidden="true" />

      <div
        className="fixed inset-x-0 z-30 border-t border-line bg-surface/95 px-3 py-2 backdrop-blur-xl lg:hidden"
        style={{ bottom: "var(--bottom-nav-h)" }}
        role="region"
        aria-label="Cart actions"
      >
        <div className="mx-auto flex max-w-6xl items-center gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-[10px] font-medium uppercase tracking-[0.16em] text-muted">Total</p>
            <p className="truncate font-mono text-base font-bold leading-tight" aria-live="polite">
              {formatPaise(subtotal + deliveryFee)}
            </p>
          </div>
          <ButtonLink href="/checkout" size="md" className="shrink-0 px-5 text-sm active:scale-[0.98]">
            Checkout
          </ButtonLink>
        </div>
      </div>
    </div>
  );
}
