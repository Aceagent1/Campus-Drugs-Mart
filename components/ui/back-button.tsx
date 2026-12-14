"use client";

import { useRouter } from "next/navigation";
import { ArrowLeftIcon } from "./icons";
import { cn } from "@/lib/cn";

export type BackButtonVariant = "integrated" | "integrated-dark" | "compact" | "boxed";

/**
 * Works on every screen: goes back in history when there is an in-app page to
 * return to, otherwise falls back to a sensible parent route.
 *
 * Visual variants:
 * - `integrated` (default): ghost back link designed to sit in a page header
 *   row, flush with the title's left edge (built-in negative left margin).
 * - `integrated-dark`: same ghost layout, tuned for dark (pine) headers.
 * - `compact`: quiet ghost link for sitting inline next to a heading
 *   (transparent, borderless, `min-h-11` touch target, no negative margin).
 * - `boxed`: the original bordered/surface button, kept for compatibility.
 */
export function BackButton({
  href = "/",
  label = "Back",
  className,
  compact = false,
  variant = "integrated",
}: {
  href?: string;
  label?: string;
  className?: string;
  compact?: boolean;
  variant?: BackButtonVariant;
}) {
  const router = useRouter();

  const goBack = () => {
    const cameFromThisSite =
      typeof document !== "undefined" &&
      document.referrer.length > 0 &&
      new URL(document.referrer).origin === window.location.origin;
    if (typeof window !== "undefined" && window.history.length > 1 && cameFromThisSite) {
      router.back();
      return;
    }
    router.push(href);
  };

  const isBoxed = variant === "boxed";
  const isDark = variant === "integrated-dark";
  const isCompactVariant = variant === "compact";
  const isCompact = compact || isCompactVariant;

  return (
    <button
      type="button"
      onClick={goBack}
      className={cn(
        "group inline-flex items-center gap-1.5 transition focus-visible:outline-none focus-visible:ring-2 active:scale-[0.97]",
        isBoxed
          ? cn(
              "rounded-lg border border-line bg-surface text-xs font-semibold text-muted hover:border-accent/50 hover:text-text focus-visible:ring-accent/40",
              compact ? "h-9 px-2.5" : "h-10 px-3",
            )
          : isCompactVariant
            ? "min-h-11 rounded-full border-transparent bg-transparent px-1.5 text-[13px] font-medium text-muted hover:bg-surface2/70 hover:text-text focus-visible:ring-accent/40"
            : cn(
                "-ml-2 rounded-full px-2 font-medium focus-visible:ring-accent/40",
                isDark
                  ? "text-cream/70 hover:bg-cream/10 hover:text-cream focus-visible:ring-cream/40"
                  : "text-muted hover:bg-surface2/70 hover:text-text",
                compact ? "min-h-9 text-[13px]" : "min-h-11 text-sm",
              ),
        className,
      )}
      aria-label={label}
    >
      <ArrowLeftIcon
        size={isCompact ? 14 : 16}
        className="shrink-0 transition-transform group-hover:-translate-x-0.5"
      />
      {label}
    </button>
  );
}
