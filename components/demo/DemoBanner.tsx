/**
 * Demo banner (owner: B9 DEMO). Server-safe (no hooks) so every demo page —
 * including the flag-gated disabled state — can show it.
 */
export function DemoBanner() {
  return (
    <div
      role="note"
      className="border-b border-amber-300 bg-amber-100 px-4 py-2 text-center text-sm font-semibold text-amber-950"
    >
      DEMO — nothing here is real. Fictional data only; nothing is saved to the shop&apos;s records.
    </div>
  );
}
