import type { Metadata } from "next";
import Link from "next/link";
import { flags } from "@/lib/inventory/flags";
import { ReorderScreen } from "@/components/reorder/ReorderScreen";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Reorder",
  robots: { index: false, follow: false },
};

export default function ReorderPage() {
  if (!flags.automationEnabled) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-4 px-6 text-center">
        <h1 className="font-display text-2xl font-extrabold text-text">Reorder is disabled</h1>
        <p className="text-sm text-text-muted">
          Set{" "}
          <code className="rounded bg-surface-subtle px-1.5 py-0.5 font-mono text-xs">
            AUTOMATION_ENABLED=true
          </code>{" "}
          on this deployment to see the buy list. Suggestions only - nothing is ordered
          automatically. See docs/counter/FLAGS.md.
        </p>
        <Link
          href="/inventory"
          className="inline-flex h-11 items-center rounded-xl border border-border bg-surface-elevated px-5 text-sm font-semibold text-text"
        >
          Back to inventory
        </Link>
      </main>
    );
  }
  return <ReorderScreen />;
}
