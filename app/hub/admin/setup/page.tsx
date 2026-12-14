import type { Metadata } from "next";
import Image from "next/image";
import { getRepositories } from "@/lib/adapters";
import { FirstAdminSetup } from "@/components/admin/first-admin-setup";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "One-time owner setup",
  robots: { index: false, follow: false },
};

/**
 * One-time owner setup page (separate admin address, never linked from the
 * public site). The form renders only while no admin exists; the API
 * enforces the same rule again server-side for every attempt.
 */
export default async function AdminSetupPage() {
  const admins = await getRepositories().listAdmins();
  const alreadySetUp = admins.length > 0;

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center px-5 py-12">
      <div className="flex flex-col items-center gap-4 text-center">
        <Image src="/brand/v4/logo-master.png" alt="Campus Drugs Mart" width={64} height={64} className="h-16 w-16 object-contain" />
        <div className="space-y-1.5">
          <h1 className="font-display text-3xl font-extrabold tracking-tight text-text">Owner setup — once only</h1>
          <p className="text-sm leading-relaxed text-muted">
            {alreadySetUp
              ? "This shop already has its admin account, so setup is closed for good."
              : "Create the shop's only admin account. You need the secret setup code that only the owner knows."}
          </p>
        </div>
      </div>
      <div className="mt-8">
        {alreadySetUp ? (
          <p className="rounded-xl border border-line bg-surface px-4 py-3 text-sm leading-relaxed text-text">
            Setup is already complete. Sign in at the admin page instead.
          </p>
        ) : (
          <FirstAdminSetup />
        )}
      </div>
    </main>
  );
}
