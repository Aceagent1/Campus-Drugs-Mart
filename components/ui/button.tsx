import Link from "next/link";
import { cn } from "@/lib/cn";

type Variant = "accent" | "pine" | "ghost" | "outline";
type Size = "sm" | "md" | "lg";

const VARIANTS: Record<Variant, string> = {
  accent:
    "bg-accent text-accent-text hover:brightness-105 active:brightness-95 shadow-[0_10px_24px_-14px_var(--accent)]",
  pine: "bg-pine text-cream hover:bg-pine/90",
  ghost: "bg-transparent text-text hover:bg-surface2",
  outline: "border border-line bg-surface text-text hover:border-accent/60",
};

const SIZES: Record<Size, string> = {
  sm: "min-h-11 h-11 px-3 text-sm rounded-lg",
  md: "h-11 px-5 text-sm rounded-xl",
  lg: "h-13 px-6 text-base rounded-xl",
};

export function buttonClass(variant: Variant = "accent", size: Size = "md", extra?: string) {
  return cn(
    "inline-flex items-center justify-center gap-2 font-medium transition-[background,color,border,transform] duration-150 disabled:cursor-not-allowed disabled:opacity-50",
    VARIANTS[variant],
    SIZES[size],
    extra,
  );
}

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
}

export function Button({ variant = "accent", size = "md", className, ...props }: ButtonProps) {
  return <button {...props} className={buttonClass(variant, size, className)} />;
}

interface ButtonLinkProps {
  href: string;
  variant?: Variant;
  size?: Size;
  className?: string;
  children: React.ReactNode;
  prefetch?: boolean;
  onClick?: () => void;
}

export function ButtonLink({ href, variant = "accent", size = "md", className, children, prefetch, onClick }: ButtonLinkProps) {
  return (
    <Link href={href} prefetch={prefetch} onClick={onClick} className={buttonClass(variant, size, className)}>
      {children}
    </Link>
  );
}
