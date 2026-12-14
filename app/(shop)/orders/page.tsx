import type { Metadata } from "next";
import { OrderHistory } from "@/components/customer/order-history";

export const metadata: Metadata = { title: "My orders" };

export default function OrdersPage() {
  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h1 className="font-display text-2xl font-semibold">My orders</h1>
        <p className="text-sm text-muted">
          Saved on this device only. Reordering always re-checks today&apos;s prices and stock.
        </p>
      </header>
      <OrderHistory />
    </div>
  );
}
