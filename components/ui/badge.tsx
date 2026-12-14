import { cn } from "@/lib/cn";

type Tone = "mint" | "coral" | "neutral" | "pine";

const TONES: Record<Tone, string> = {
  mint: "bg-mint/25 text-pine dark:text-mint",
  coral: "bg-coral/15 text-coral",
  neutral: "bg-surface2 text-muted",
  pine: "bg-pine text-cream",
};

export function Badge({
  children,
  tone = "neutral",
  className,
}: {
  children: React.ReactNode;
  tone?: Tone;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium uppercase tracking-wide",
        TONES[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}
