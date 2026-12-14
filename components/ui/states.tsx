import { cn } from "@/lib/cn";
import { AlertIcon, BasketIcon } from "./icons";
import { Button } from "./button";

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn("animate-pulse rounded-lg bg-surface2", className)} aria-hidden="true" />;
}

export function EmptyState({
  title,
  body,
  action,
  icon,
}: {
  title: string;
  body: string;
  action?: React.ReactNode;
  icon?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-3.5 rounded-3xl bg-surface px-6 py-12 text-center shadow-[0_20px_45px_-32px_rgba(0,0,0,0.6)] sm:py-14">
      <div className="grid h-16 w-16 place-items-center rounded-2xl bg-surface2/80 text-accent shadow-[inset_0_1px_2px_rgba(0,0,0,0.22)]">
        {icon ?? <BasketIcon size={26} />}
      </div>
      <h3 className="font-display text-base font-semibold">{title}</h3>
      <p className="max-w-sm text-sm text-muted">{body}</p>
      {action}
    </div>
  );
}

export function ErrorState({
  title = "Something went wrong",
  body,
  onRetry,
}: {
  title?: string;
  body: string;
  onRetry?: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex flex-col items-start gap-3 rounded-2xl border border-coral/40 bg-coral/10 px-5 py-4"
    >
      <div className="flex items-center gap-2 text-coral">
        <AlertIcon size={18} />
        <h3 className="font-display text-sm font-semibold">{title}</h3>
      </div>
      <p className="text-sm text-text/80">{body}</p>
      {onRetry ? (
        <Button variant="outline" size="sm" onClick={onRetry} type="button">
          Try again
        </Button>
      ) : null}
    </div>
  );
}
