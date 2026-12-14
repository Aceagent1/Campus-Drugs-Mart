import Image from "next/image";
import Link from "next/link";
import { BackButton } from "@/components/ui/back-button";

export default function NotFound() {
  return (
    <div className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-5 px-6 text-center">
      <Image
        src="/brand/v4/logo-master.png"
        alt="Campus Drugs Mart"
        width={112}
        height={112}
        sizes="112px"
        className="h-28 w-28 rounded-xl object-contain"
      />
      <p className="font-display text-base font-bold tracking-tight">Campus Drugs Mart</p>
      <p className="font-mono text-xs uppercase tracking-[0.22em] text-accent">404</p>
      <h1 className="font-display text-2xl font-bold tracking-tight">This aisle doesn&apos;t exist</h1>
      <p className="text-sm text-muted">
        The page may have moved, or the link is broken. Your cart and saved items are safe on this device.
      </p>
      <div className="flex flex-wrap items-center justify-center gap-2">
        <BackButton href="/" />
        <Link
          href="/shop"
          className="inline-flex h-10 items-center rounded-lg bg-accent px-4 text-xs font-semibold text-accent-text active:scale-95"
        >
          Browse the shop
        </Link>
      </div>
    </div>
  );
}
