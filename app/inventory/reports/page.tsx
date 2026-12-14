import type { Metadata } from "next";
import Link from "next/link";
import { flags } from "@/lib/inventory/flags";
import { ReportsScreen } from "@/components/reports/ReportsScreen";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Reports",
  robots: { index: false, follow: false },
};

export default function ReportsPage() {
  if (!flags.counterEnabled) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-4 px-6 text-center">
        <h1 className="font-display text-2xl font-extrabold text-text">Reports are disabled</h1>
        <p className="text-sm text-text-muted">
          Set <code className="rounded bg-surface-subtle px-1.5 py-0.5 font-mono text-xs">COUNTER_ENABLED=true</code> on
          this deployment to view reports and exports. See docs/counter/FLAGS.md.
        </p>
        <Link
          href="/"
          className="inline-flex h-11 items-center rounded-xl border border-border bg-surface-elevated px-5 text-sm font-semibold text-text"
        >
          Back to the shop
        </Link>
      </main>
    );
  }
  return <ReportsScreen />;
}
