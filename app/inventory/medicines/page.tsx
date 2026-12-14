import type { Metadata } from "next";
import Link from "next/link";
import { flags } from "@/lib/inventory/flags";
import { MedicineScreen } from "@/components/inventory/medicine/MedicineScreen";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Medicines",
  robots: { index: false, follow: false },
};

export default function MedicinesPage() {
  if (!flags.counterEnabled || !flags.medicineModule) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-4 px-6 text-center">
        <h1 className="font-display text-2xl font-extrabold text-text">Medicine module is disabled</h1>
        <p className="text-sm text-text-muted">
          Set{" "}
          <code className="rounded bg-surface-subtle px-1.5 py-0.5 font-mono text-xs">COUNTER_ENABLED=true</code>{" "}
          and{" "}
          <code className="rounded bg-surface-subtle px-1.5 py-0.5 font-mono text-xs">MEDICINE_MODULE=true</code>{" "}
          on this deployment. Do not enable the medicine module until a registered pharmacist and a CA approve
          the rules. See docs/counter/FLAGS.md.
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
  return <MedicineScreen />;
}
