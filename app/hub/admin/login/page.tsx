import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { isSessionCurrent } from "@/lib/auth/guard";
import { readSession } from "@/lib/auth/session";
import { getRepositories } from "@/lib/adapters";
import { AdminLogin } from "@/components/admin/admin-login";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Admin sign in",
  robots: { index: false, follow: false },
};

export default async function AdminLoginPage() {
  // Already signed in (DB-current session) -> straight to the console.
  // NOTE (F5-1): never redirect on signature-only cookie decode here — a
  // stale-but-validly-signed session looped login <-> console guard until
  // cookies were cleared. The remember-device token alone also cannot open
  // the console (its layout requires a current session), so the honest
  // behaviour is: current session skips the form, anything else shows it.
  const session = await readSession();
  if (session && (await isSessionCurrent(session))) {
    redirect(session.role === "admin" ? "/hub/admin" : "/hub/delivery");
  }
  return <AdminLogin mode={getRepositories().mode} />;
}
