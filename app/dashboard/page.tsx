import type { Metadata } from "next";
import Link from "next/link";
import { flags } from "@/lib/inventory/flags";
import { DashboardScreen } from "@/components/dashboard/DashboardScreen";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Dashboard",
  robots: { index: false, follow: false },
};

export default function DashboardPage() {
  if (!flags.counterEnabled) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-4 bg-surface px-6 py-10 text-center">
        <h1 className="font-display text-2xl font-semibold text-text">Dashboard is disabled</h1>
        <p className="text-sm text-muted">
          Set <code className="rounded bg-surface2 px-1.5 py-0.5 font-mono text-xs">COUNTER_ENABLED=true</code> on
          this deployment to view the counter dashboard. The shop admin overview at{" "}
          <Link href="/hub/admin" className="font-semibold text-accent underline underline-offset-2">
            /admin
          </Link>{" "}
          is unaffected.
        </p>
        <Link
          href="/"
          className="inline-flex min-h-11 items-center rounded-xl border border-line bg-surface px-5 text-sm font-medium text-text"
        >
          Back to the shop
        </Link>
      </main>
    );
  }
  return <DashboardScreen />;
}
