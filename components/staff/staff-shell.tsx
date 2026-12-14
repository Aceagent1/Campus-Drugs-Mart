"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { PinIcon } from "@/components/ui/icons";
import { cn } from "@/lib/cn";

export function StaffShell({ name, children }: { name: string; children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();

  const signOut = async () => {
    await fetch("/api/staff/logout", { method: "POST" });
    router.push("/hub/delivery/login");
    router.refresh();
  };

  return (
    <div className="flex min-h-dvh flex-col bg-bg">
      <header className="sticky top-0 z-30 border-b border-line bg-surface/95 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-3xl items-center gap-2 px-3 sm:gap-3 sm:px-4">
          <Link href="/hub/delivery" className="flex min-w-0 items-center gap-2">
            <Image
              src="/brand/v4/logo-master.png"
              alt="Campus Drugs Mart"
              width={36}
              height={36}
              sizes="36px"
              className="h-9 w-9 shrink-0 rounded-md object-contain"
            />
            <span className="min-w-0">
              <span className="block truncate font-display text-sm font-semibold leading-tight">
                Campus Drugs Mart
              </span>
              <span className="block truncate text-[11px] leading-tight text-muted">
                Delivery app · {name}
              </span>
            </span>
          </Link>
          <span className="hidden items-center gap-1.5 text-[11px] text-muted sm:inline-flex">
            <span className="live-dot h-2 w-2 rounded-full bg-mint" /> Live
          </span>
          <button
            type="button"
            onClick={() => void signOut()}
            className="ml-auto inline-flex min-h-9 shrink-0 items-center rounded-lg border border-line bg-surface2 px-2.5 text-xs font-medium text-muted transition active:scale-95"
          >
            Sign out
          </button>
        </div>
      </header>
      <nav className="mx-auto flex w-full max-w-3xl items-center gap-2 px-3 pt-3 sm:px-4">
        <Link
          href="/hub/delivery"
          data-pressable
          className={cn(
            "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition active:scale-95",
            pathname === "/hub/delivery" ? "bg-pine text-cream" : "bg-surface2 text-muted",
          )}
        >
          <span className="live-dot h-1.5 w-1.5 rounded-full bg-mint" /> Live queue
        </Link>
        <span className="ml-auto inline-flex min-w-0 items-center gap-1 rounded-lg bg-mint/15 px-2.5 py-1.5 text-[11px] text-pine dark:text-mint">
          <PinIcon size={12} className="shrink-0" />
          <span className="truncate">Sandip University</span>
        </span>
      </nav>
      <main className="mx-auto w-full max-w-3xl flex-1 px-3 pb-16 pt-3 sm:px-4">{children}</main>
    </div>
  );
}
