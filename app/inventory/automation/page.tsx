import type { Metadata } from "next";
import Link from "next/link";
import { flags } from "@/lib/inventory/flags";
import { AutomationScreen } from "@/components/automation/AutomationScreen";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Automation & email",
  robots: { index: false, follow: false },
};

export default function AutomationPage() {
  if (!flags.automationEnabled) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-4 px-6 text-center">
        <h1 className="font-display text-2xl font-extrabold text-text">Automation is disabled</h1>
        <p className="text-sm text-text-muted">
          Set{" "}
          <code className="rounded bg-surface-subtle px-1.5 py-0.5 font-mono text-xs">
            AUTOMATION_ENABLED=true
          </code>{" "}
          on this deployment to configure the daily closing email. Nothing is sent
          automatically while this is off. See docs/counter/FLAGS.md.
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
  return <AutomationScreen />;
}
