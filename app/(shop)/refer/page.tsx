import type { Metadata } from "next";
import { ReferView } from "@/components/customer/refer-view";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Refer & earn" };

export default function ReferPage() {
  return <ReferView />;
}
