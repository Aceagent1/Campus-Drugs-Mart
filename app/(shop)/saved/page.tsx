import type { Metadata } from "next";
import { getRepositories } from "@/lib/adapters";
import { SavedView } from "@/components/customer/saved-view";
import { BackButton } from "@/components/ui/back-button";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Saved items" };

export default async function SavedPage() {
  const products = await getRepositories().listProducts();

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <div className="flex items-center gap-2">
          <BackButton href="/shop" variant="compact" className="shrink-0" />
          <h1 className="font-display text-2xl font-bold tracking-tight">Saved items</h1>
        </div>
        <p className="text-sm text-muted">Your shortlist, kept on this device. Tap the heart again to remove.</p>
      </header>
      <SavedView products={products} />
    </div>
  );
}
