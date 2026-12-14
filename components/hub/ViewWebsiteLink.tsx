"use client";

import Link from "next/link";
import type { ReactNode } from "react";

export const VIA_HUB_STORAGE_KEY = "cdm-via-hub";

const DEFAULT_CLASSNAME =
  "inline-flex min-h-11 items-center gap-2 rounded-xl bg-accent px-4 text-sm font-semibold text-accent-text";

/** Flag this tab as a hub preview (D-024) so the shop can show its back bar. */
export function markViaHub(): void {
  try {
    window.sessionStorage.setItem(VIA_HUB_STORAGE_KEY, "1");
  } catch {
    // Storage can be unavailable (private mode); the link still navigates.
  }
}

export function ViewWebsiteLink({
  className,
  children,
  label,
}: {
  className?: string;
  children?: ReactNode;
  label?: ReactNode;
}) {
  return (
    <Link
      href="/?via=hub"
      onClick={markViaHub}
      className={className ?? DEFAULT_CLASSNAME}
    >
      {children ?? label ?? "View website"}
    </Link>
  );
}

export default ViewWebsiteLink;
