import type { Metadata } from "next";
import Link from "next/link";
import { flags } from "@/lib/inventory/flags";
import { CounterScreen } from "@/components/counter/CounterScreen";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Counter",
  robots: { index: false, follow: false },
};

export default function CounterPage() {
  if (!flags.counterEnabled) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-4 px-6 text-center">
        <h1 className="font-display text-2xl font-extrabold text-text">Counter is disabled</h1>
        <p className="text-sm leading-relaxed text-text-muted">
          This billing screen is turned off on this deployment. Set{" "}
          <code className="rounded bg-surface-subtle px-1.5 py-0.5 font-mono text-xs">
            COUNTER_ENABLED=true
          </code>{" "}
          on the counter device to use it. See <code className="font-mono text-xs">docs/counter/FLAGS.md</code>.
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
  return <CounterScreen />;
}
