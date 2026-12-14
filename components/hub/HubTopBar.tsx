"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowLeftIcon, SearchIcon } from "@/components/ui/icons";
import { CommandPalette, useCommandPaletteShortcut } from "./CommandPalette";
import { ROLE_LABELS, destinationsForRole, pageNameForPath } from "./destinations";
import { useHubSession } from "./useHubSession";

/**
 * The ONE slim top bar shared by the counter and inventory inner pages
 * (h-12, single row): back-to-hub icon button, brand logo + current page
 * name on the left; Ctrl+K search icon button and a role-only pill on the
 * right (the signed-in name rides along as the pill's title). Probing
 * reuses the same session hook as the hub home, so the palette here is
 * role-filtered from the full destination list too.
 */
export function HubTopBar({ medicineModule }: { medicineModule: boolean }) {
  const pathname = usePathname() ?? "/hub";
  const { role, name } = useHubSession();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [tab, setTab] = useState<string | null>(null);

  useCommandPaletteShortcut(() => setPaletteOpen(true));

  useEffect(() => {
    // Deferred a tick: setState in an effect body trips the lint rule here.
    const id = window.setTimeout(() => {
      setTab(new URLSearchParams(window.location.search).get("tab"));
    }, 0);
    return () => window.clearTimeout(id);
  }, [pathname]);

  const destinations = destinationsForRole(role, { medicineModule });
  const pageName = pageNameForPath(pathname, tab);
  const roleLabel = ROLE_LABELS[role];

  return (
    <>
      <header className="sticky top-0 z-40 border-b border-border bg-surface-elevated/95">
        <div className="mx-auto flex h-12 w-full max-w-6xl items-center gap-2 px-2 sm:px-4">
          <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
            <Link
              href="/hub"
              aria-label="Back to hub"
              className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg text-text-muted hover:bg-surface-subtle hover:text-text"
            >
              <ArrowLeftIcon size={18} />
            </Link>
            <Image
              src="/brand/v4/logo-master.png"
              alt="Campus Drugs Mart"
              width={28}
              height={28}
              sizes="28px"
              className="h-7 w-7 shrink-0 object-contain"
            />
            <span className="min-w-0 truncate text-sm font-semibold text-text" aria-current="page">
              {pageName}
            </span>
          </div>
          <div className="ml-auto flex shrink-0 items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              aria-label="Open search (Ctrl K)"
              className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-border bg-surface px-2 text-xs text-text-muted hover:text-text sm:px-2.5"
            >
              <SearchIcon size={16} className="shrink-0" />
              <kbd className="hidden rounded-md border border-border px-1.5 py-0.5 font-mono text-[10px] sm:inline">
                Ctrl K
              </kbd>
            </button>
            {roleLabel ? (
              <span
                title={name ?? undefined}
                className="rounded-full bg-mint/15 px-2.5 py-1 text-[11px] font-semibold text-pine dark:text-mint"
              >
                {roleLabel}
              </span>
            ) : null}
          </div>
        </div>
      </header>
      {paletteOpen ? (
        <CommandPalette destinations={destinations} onClose={() => setPaletteOpen(false)} />
      ) : null}
    </>
  );
}
