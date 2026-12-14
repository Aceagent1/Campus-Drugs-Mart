import type { Metadata } from "next";
import { HelpScreen } from "@/components/help/HelpScreen";

export const metadata: Metadata = {
  title: "Help",
  robots: { index: false, follow: false },
};

/**
 * Help index (owner: A14 DEMO+HELP). Static role guides (Owner / Cashier /
 * Rider) linking to the real screens; the content itself never reads or
 * writes shop data.
 */
export default function HelpPage() {
  return <HelpScreen />;
}
