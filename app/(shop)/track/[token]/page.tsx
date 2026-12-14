import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getRepositories } from "@/lib/adapters";
import { TrackingView } from "@/components/customer/tracking-view";
import { getOrderByToken } from "@/lib/services/orders";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Track your order" };

export default async function TrackPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ placed?: string; paid?: string; pending?: string }>;
}) {
  const [{ token }, query] = await Promise.all([params, searchParams]);
  const [result, settings] = await Promise.all([
    getOrderByToken(token),
    getRepositories().getSettings(),
  ]);

  if (!result.ok) {
    // A bad or expired token is a missing resource, not a 200 error screen.
    notFound();
  }

  return (
    <TrackingView
      initial={result.data}
      token={token}
      shopPhone={settings.phone}
      shopWhatsapp={settings.whatsapp}
      shopName={settings.shopName}
      celebrate={query.placed === "1" || query.paid === "1"}
    />
  );
}
