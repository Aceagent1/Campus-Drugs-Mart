import Image from "next/image";

/**
 * Shared branded splash used by every route's loading.tsx.
 * All colours come from theme tokens (CSS variables), so it adapts to any
 * theme selected in the admin panel.
 */
export function BootScreen() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Campus Drugs Mart is loading"
      className="flex min-h-dvh flex-col items-center justify-center bg-bg px-6 py-16 text-text"
    >
      <div className="relative grid place-items-center">
        <span
          aria-hidden="true"
          className="absolute -inset-2 animate-spin rounded-[28px] bg-gradient-to-br from-accent via-sky to-violet opacity-70"
        />
        <span
          aria-hidden="true"
          className="absolute -inset-1 animate-pulse rounded-3xl border border-line bg-surface"
        />
        <Image
          src="/brand/v4/logo-master.png"
          alt="Campus Drugs Mart"
          width={72}
          height={72}
          sizes="72px"
          className="relative h-[72px] w-[72px] rounded-lg object-contain shadow-[var(--shadow)]"
        />
      </div>

      <div className="mt-7 flex flex-col items-center gap-1.5 text-center">
        <p className="font-display text-xl font-bold tracking-tight text-accent">Campus Drugs Mart</p>
        <p className="text-xs text-muted">Campus Drugs Mart · Sandip University</p>
      </div>

      <div className="mt-7 flex w-full max-w-[220px] flex-col items-center gap-2" aria-hidden="true">
        <span className="h-2 w-3/4 animate-pulse rounded-full bg-surface2" />
        <span className="h-2 w-1/2 animate-pulse rounded-full bg-surface2" />
        <span className="h-2 w-2/3 animate-pulse rounded-full bg-surface2" />
      </div>
    </div>
  );
}
