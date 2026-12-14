import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { isSessionCurrent } from "@/lib/auth/guard";
import { readSession } from "@/lib/auth/session";
import { StaffLogin } from "@/components/staff/staff-login";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Staff sign in",
  robots: { index: false, follow: false },
};

export default async function StaffLoginPage() {
  // Already signed in (DB-current session) -> straight to the console.
  // See the F5-1 note on the admin login page: signature-only decoding
  // looped against the console guards, so anything not current gets the form.
  const session = await readSession();
  if (session && (await isSessionCurrent(session))) {
    redirect(session.role === "staff" ? "/hub/delivery" : "/hub/admin");
  }
  return <StaffLogin />;
}
