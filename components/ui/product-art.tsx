import { cn } from "@/lib/cn";
import { BasketIcon, CATEGORY_ICONS } from "./icons";

function hashString(value: string): number {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) | 0;
  }
  return Math.abs(hash);
}

const HUES = [132, 152, 104, 170, 40, 16, 88];

/**
 * Placeholder product art generated locally as CSS + SVG.
 * Real photos replace this once the owner uploads them from the admin panel.
 */
export function ProductArt({
  productId,
  categorySlug,
  className,
  compact = false,
}: {
  productId: string;
  categorySlug: string;
  className?: string;
  compact?: boolean;
}) {
  const seed = hashString(productId);
  const hue = HUES[seed % HUES.length] ?? 132;
  const rotate = (seed % 7) - 3;
  const Icon = CATEGORY_ICONS[categorySlug] ?? BasketIcon;

  return (
    <div
      className={cn("relative overflow-hidden rounded-xl", className)}
      style={{
        background: `linear-gradient(148deg, hsl(${hue} 38% 90%) 0%, hsl(${hue} 26% 79%) 100%)`,
      }}
      aria-hidden="true"
    >
      <div
        className="absolute inset-0 opacity-60"
        style={{
          backgroundImage:
            "radial-gradient(circle at 28% 18%, rgba(255,255,255,0.85) 0%, rgba(255,255,255,0) 46%)",
        }}
      />
      <div
        className="absolute inset-0 grid place-items-center"
        style={{ transform: `rotate(${rotate}deg)` }}
      >
        <Icon size={96} className="h-[46%] w-[46%] text-pine/70" />
      </div>
      {!compact && (
        <span className="absolute bottom-1.5 right-2 font-mono text-[9px] uppercase tracking-[0.14em] text-pine/45">
          placeholder
        </span>
      )}
    </div>
  );
}
