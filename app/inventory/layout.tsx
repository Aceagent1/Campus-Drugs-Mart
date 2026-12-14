import type { Metadata } from "next";
import { flags } from "@/lib/inventory/flags";
import { HubNav } from "@/components/hub/HubNav";
import { HubTopBar } from "@/components/hub/HubTopBar";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

/**
 * Slim shared top bar for every inventory page (items, reorder, reports,
 * medicines), plus the persistent hub nav rail (desktop) / bottom bar
 * (phones) from HubNav. Wraps children only — the screens keep their own
 * headers. The bottom padding clears the phone bar (h-16 + safe area).
 */
export default function InventoryLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh w-full">
      <HubNav medicineModule={flags.medicineModule} />
      <div className="min-w-0 flex-1 pb-20 md:pb-0">
        <HubTopBar medicineModule={flags.medicineModule} />
        {children}
      </div>
    </div>
  );
}
