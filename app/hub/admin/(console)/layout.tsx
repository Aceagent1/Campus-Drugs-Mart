import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ViewWebsiteLink } from "@/components/hub/ViewWebsiteLink";
import { ArrowLeftIcon } from "@/components/ui/icons";
import { isSessionCurrent } from "@/lib/auth/guard";
import { readSession } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const session = await readSession();
  if (!session || !(await isSessionCurrent(session))) redirect("/hub/admin/login");
  if (session.role !== "admin") redirect("/hub/delivery");
  return (
    <>
      <div className="border-b border-line bg-accent/10">
        <div className="mx-auto flex min-h-9 max-w-6xl items-center justify-between gap-3 px-3 sm:px-5">
          <Link
            href="/hub"
            className="inline-flex min-h-9 items-center gap-1.5 text-[11px] font-semibold text-accent transition hover:text-text active:scale-95"
          >
            <ArrowLeftIcon size={13} />
            Hub
          </Link>
          <ViewWebsiteLink className="inline-flex min-h-8 items-center gap-1.5 rounded-lg bg-accent px-3 text-[11px] font-semibold text-accent-text" />
        </div>
      </div>
      {children}
    </>
  );
}
