import type { Metadata } from "next";
import { CheckoutForm } from "@/components/customer/checkout-form";
import { BackButton } from "@/components/ui/back-button";
import { LockIcon } from "@/components/ui/icons";
import { getRepositories } from "@/lib/adapters";
import { deliveryWindowLabel, resolveDeliveryWindow } from "@/lib/domain/delivery-window";
import { formatPaise } from "@/lib/money";

export const metadata: Metadata = { title: "Checkout" };
export const dynamic = "force-dynamic";

export default async function CheckoutPage() {
  const settings = await getRepositories().getSettings();
  const windowLabel = deliveryWindowLabel(resolveDeliveryWindow(settings));

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-col gap-2 pt-1">
        <p className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.18em] text-muted">
          <LockIcon size={12} />
          Pay at checkout
        </p>
        <div className="flex items-center gap-2">
          <BackButton href="/cart" variant="compact" className="shrink-0" />
          <h1 className="font-display text-3xl font-bold tracking-tight sm:text-4xl">Checkout</h1>
        </div>
        <p className="max-w-md text-sm leading-relaxed text-muted">
          Flat {formatPaise(settings.deliveryFee)} delivery to your hostel gate. Orders are delivered
          between {windowLabel} IST.
        </p>
      </header>
      <CheckoutForm />
    </div>
  );
}
