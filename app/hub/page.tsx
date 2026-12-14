import type { Metadata } from "next";
import { flags } from "@/lib/inventory/flags";
import { HubHome } from "@/components/hub/HubHome";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Hub",
  robots: { index: false, follow: false },
};

export default function HubPage() {
  return (
    <HubHome counterEnabled={flags.counterEnabled} medicineModule={flags.medicineModule} />
  );
}
