import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { isSessionCurrent } from "@/lib/auth/guard";
import { readSession } from "@/lib/auth/session";
import { StaffShell } from "@/components/staff/staff-shell";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default async function StaffLayout({ children }: { children: React.ReactNode }) {
  const session = await readSession();
  if (!session || !(await isSessionCurrent(session))) redirect("/hub/delivery/login");
  if (session.role !== "staff") redirect("/hub/admin");
  return <StaffShell name={session.name}>{children}</StaffShell>;
}
