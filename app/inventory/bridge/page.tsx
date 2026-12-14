import type { Metadata } from "next";
import { flags } from "@/lib/inventory/flags";
import { BridgeScreen } from "@/components/inventory/bridge/BridgeScreen";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Website bridge",
  robots: { index: false, follow: false },
};

/**
 * Unlike the other inventory pages this screen renders even while
 * COUNTER_ENABLED is off: its job includes showing the flag state (the
 * flag-gated API 404s while off, which the screen explains).
 */
export default function BridgePage() {
  return <BridgeScreen counterEnabled={flags.counterEnabled} />;
}
