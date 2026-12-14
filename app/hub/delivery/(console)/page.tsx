import type { Metadata } from "next";
import { StaffConsole } from "@/components/staff/staff-console";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Delivery console" };

export default function StaffPage() {
  return (
    <div className="flex flex-col gap-3">
      <header>
        <h1 className="font-display text-2xl font-semibold">Live queue</h1>
        <p className="text-sm text-muted">Accept, pack and deliver orders. Delivery codes are only checked when the owner enables them.</p>
      </header>
      <StaffConsole />
    </div>
  );
}
