import type { Metadata } from "next";
import { readSession } from "@/lib/auth/session";
import { AdminConsole } from "@/components/admin/admin-console";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Shop admin" };

export default async function AdminPage() {
  const session = await readSession();
  return <AdminConsole name={session?.name ?? "Owner"} />;
}
