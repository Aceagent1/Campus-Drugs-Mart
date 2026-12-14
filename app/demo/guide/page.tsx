import type { Metadata } from "next";
import Link from "next/link";
import { DemoBanner } from "@/components/demo/DemoBanner";
import { isDemoModeEnabled } from "@/lib/demo/flags";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Demo guide — 5-minute checklist",
  robots: { index: false, follow: false },
};

/**
 * Five-minute demo checklist (owner: B9 DEMO). Same server-side DEMO_MODE
 * gate as /demo: when the flag is off this page only says so. It reads and
 * writes nothing — it is a static checklist for the guided tour.
 */
const CHECKLIST: Array<{ title: string; detail: string }> = [
  {
    title: "Sell 3 items (1 min)",
    detail:
      "On the demo tour press “Try it: sell 3 items”. One cash sale with 3 units completes, with CGST/SGST split like a real bill. Notice the invoice number and stock dropping.",
  },
  {
    title: "Hold a bill (30 sec)",
    detail:
      "Press “Try it: hold a bill”. Holds park a bill on the device for a customer who stepped away; the seeded held bill shows the same state already waiting.",
  },
  {
    title: "Process a return (1 min)",
    detail:
      "Press “Try it: process a return”. A credit note is issued and stock goes back — the original bill is never edited.",
  },
  {
    title: "Close the cash drawer (30 sec)",
    detail:
      "Press “Try it: close the cash drawer”. The counted cash is compared with opening + cash sales − refunds and any variance is shown. Selling again reopens a drawer automatically in the demo.",
  },
  {
    title: "Receive stock, then count (1 min)",
    detail:
      "Press “Try it: receive stock” (+10 units), then “Try it: run a stock count” (+1 found, with a reason). Both are ledger movements — history is appended, never rewritten.",
  },
  {
    title: "Read low stock and approve a reorder (1 min)",
    detail:
      "Press “Try it: read the low-stock list” to see the seeded low items, then “Try it: approve a reorder”. A purchase order is approved and the supplier message is written out below — it is never sent.",
  },
  {
    title: "Open a report (30 sec)",
    detail:
      "Press “Try it: open a report” for the demo shift summary over the seeded 14 days of sales plus your own actions. Then press Reset demo to wipe the tab and start again.",
  },
];

export default function DemoGuidePage() {
  if (!isDemoModeEnabled()) {
    return (
      <div>
        <DemoBanner />
        <main className="mx-auto flex min-h-[50dvh] max-w-md flex-col items-center justify-center gap-4 px-6 py-16 text-center">
          <h1 className="font-display text-2xl font-extrabold text-text">Demo is disabled</h1>
          <p className="text-sm leading-relaxed text-text-muted">
            The demo guide is turned off on this deployment. It can be enabled on a local/dev machine with{" "}
            <code className="rounded bg-surface-subtle px-1.5 py-0.5 font-mono text-xs">DEMO_MODE=true</code> — see{" "}
            <code className="font-mono text-xs">docs/counter/DEMO.md</code>. It can never be enabled in production.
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

  return (
    <div>
      <DemoBanner />
      <main className="mx-auto w-full max-w-2xl px-4 py-6">
        <h1 className="font-display text-2xl font-extrabold text-text">Demo guide — 5-minute checklist</h1>
        <p className="mt-2 text-sm leading-relaxed text-text-muted">
          Work through these in order on the{" "}
          <Link href="/demo" className="font-semibold text-text underline">
            demo tour page
          </Link>
          . Everything uses fictional data living only in this browser tab.
        </p>
        <ol className="mt-5 space-y-3">
          {CHECKLIST.map((item, index) => (
            <li
              key={item.title}
              className="rounded-2xl border border-border bg-surface-elevated p-4"
            >
              <h2 className="font-display text-base font-bold text-text">
                {index + 1}. {item.title}
              </h2>
              <p className="mt-1 text-sm leading-relaxed text-text-muted">{item.detail}</p>
            </li>
          ))}
        </ol>
        <p className="mt-5 text-sm text-text-muted">
          Finished? Go back to the{" "}
          <Link href="/demo" className="font-semibold text-text underline">
            demo tour
          </Link>{" "}
          and press <strong className="text-text">Reset demo</strong> to wipe and re-seed the fictional shop.
        </p>
      </main>
    </div>
  );
}
