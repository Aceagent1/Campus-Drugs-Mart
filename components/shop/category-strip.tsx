import Link from "next/link";
import { cn } from "@/lib/cn";
import { BasketIcon, CATEGORY_GLYPHS } from "@/components/ui/icons";
import type { Category } from "@/types";

const SHORT: Record<string, string> = {
  "snacks-drinks": "Snacks",
  "daily-needs": "Daily",
  skincare: "Skin",
  "medicines-otc": "Meds",
  "health-wellness": "Health",
  "personal-care": "Care",
};

const PRIORITY: Record<string, number> = {
  "snacks-drinks": 0,
  "daily-needs": 1,
  skincare: 2,
  "medicines-otc": 3,
  "health-wellness": 4,
  "personal-care": 5,
};

/** Per-category accent tint so the mobile category rail is colourful, not grey. */
const CATEGORY_TINTS: Record<string, string> = {
  "snacks-drinks": "border-amber/25 bg-amber/12 text-amber",
  "daily-needs": "border-mint/25 bg-mint/12 text-mint",
  skincare: "border-sky/25 bg-sky/12 text-sky",
  "medicines-otc": "border-coral/25 bg-coral/12 text-coral",
  "health-wellness": "border-violet/25 bg-violet/12 text-violet",
  "personal-care": "border-rose/25 bg-rose/12 text-rose",
};

/** Static, glyph-led category row. Always visible on mobile, no menu required. */
export function CategoryStrip({
  categories,
  pathname,
}: {
  categories: Category[];
  pathname: string;
}) {
  if (categories.length === 0) return null;

  const ordered = [...categories].sort(
    (a, b) =>
      (PRIORITY[a.slug] ?? 99) - (PRIORITY[b.slug] ?? 99) || a.sortOrder - b.sortOrder,
  );

  return (
    <nav
      aria-label="Categories"
      className="sticky top-[calc(3.25rem+env(safe-area-inset-top,0px))] z-20 -mx-3 mb-3 border-b border-line bg-bg/85 px-2 py-2 backdrop-blur-xl sm:top-[calc(3.5rem+env(safe-area-inset-top,0px))] lg:hidden"
    >
      <div className="grid grid-cols-6 gap-0.5">
        {ordered.map((category) => {
          const active = pathname === `/category/${category.slug}`;
          // Accessible name starts with the visible word so it passes label-in-name checks.
          const short = SHORT[category.slug] ?? category.name.split(" ")[0];
          const Icon = CATEGORY_GLYPHS[category.slug] ?? BasketIcon;
          return (
            <Link
              key={category.id}
              href={`/category/${category.slug}`}
              aria-label={`${short}: ${category.name}`}
              aria-current={active ? "page" : undefined}
              className={cn(
                "flex min-h-14 min-w-0 flex-col items-center justify-center gap-1 rounded-xl px-0.5 py-1 text-center transition active:scale-95",
                active ? "text-text" : "text-muted hover:bg-surface2 hover:text-text",
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "grid h-8 w-8 place-items-center rounded-full border transition",
                  active
                    ? "border-accent/40 bg-accent/12 text-accent ring-2 ring-accent/10"
                    : CATEGORY_TINTS[category.slug] ?? CATEGORY_TINTS["daily-needs"],
                )}
              >
                <Icon size={16} />
              </span>
              <span
                className={cn(
                  "w-full truncate text-[11px] font-semibold leading-tight",
                  active && "text-text",
                )}
              >
                {short}
              </span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
