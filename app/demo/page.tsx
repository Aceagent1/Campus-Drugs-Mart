import type { Metadata } from "next";
import Link from "next/link";
import { DemoBanner } from "@/components/demo/DemoBanner";
import { DemoShell } from "@/components/demo/DemoShell";
import {
  buildDemoDataset,
  toDemoCatalogueProduct,
  type DemoCatalogueProduct,
  type DemoDataset,
} from "@/lib/demo/dataset";
import { isDemoModeEnabled } from "@/lib/demo/flags";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Demo counter",
  robots: { index: false, follow: false },
};

/**
 * Demo page (owner: B9 DEMO). Flag-gated server-side: when DEMO_MODE is off
 * the demo is simply disabled — it never auto-enables. When on, the
 * storefront catalogue is read once (read-only, via the repository
 * interface) to name the demo items, and the synthetic dataset + tour run
 * entirely in the browser against an in-memory demo repository. This page
 * never reads or writes the real inventory repository.
 */
async function loadDemoDataset(): Promise<DemoDataset> {
  const nowIso = new Date().toISOString();
  try {
    const { getRepositories } = await import("@/lib/adapters");
    const products = await getRepositories().listProducts();
    const catalogue: DemoCatalogueProduct[] = products.map(toDemoCatalogueProduct);
    return buildDemoDataset(nowIso, catalogue.length > 0 ? catalogue : null);
  } catch {
    // Catalogue unavailable (e.g. no local DB in this environment): the
    // dataset falls back to its built-in fictional item list.
    return buildDemoDataset(nowIso, null);
  }
}

export default async function DemoPage() {
  if (!isDemoModeEnabled()) {
    return (
      <div>
        <DemoBanner />
        <main className="mx-auto flex min-h-[50dvh] max-w-md flex-col items-center justify-center gap-4 px-6 py-16 text-center">
          <h1 className="font-display text-2xl font-extrabold text-text">Demo is disabled</h1>
          <p className="text-sm leading-relaxed text-text-muted">
            The demo tour is turned off on this deployment. On a local/dev machine it can be enabled by
            setting <code className="rounded bg-surface-subtle px-1.5 py-0.5 font-mono text-xs">DEMO_MODE=true</code>{" "}
            in the server environment — see <code className="font-mono text-xs">docs/counter/DEMO.md</code>. It can
            never be enabled in production.
          </p>
          <Link
            href="/"
            className="inline-flex h-11 items-center rounded-xl border border-border bg-surface-elevated px-5 text-sm font-semibold text-text"
          >
            Back to the shop
          </Link>
        </main>
      </div>
    );
  }

  const dataset = await loadDemoDataset();
  return <DemoShell dataset={dataset} />;
}
