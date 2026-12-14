"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect } from "react";

export default function ShopError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="mx-auto flex min-h-[60vh] max-w-md flex-col items-center justify-center gap-5 px-6 text-center">
      <Image
        src="/brand/v4/logo-master.png"
        alt="Campus Drugs Mart"
        width={96}
        height={96}
        sizes="96px"
        className="h-24 w-24 rounded-xl object-contain"
      />
      <p className="font-display text-base font-bold tracking-tight">Campus Drugs Mart</p>
      <p className="font-mono text-xs uppercase tracking-[0.22em] text-coral">Something broke</p>
      <h1 className="font-display text-2xl font-bold tracking-tight">We hit a snag.</h1>
      <p className="text-sm text-muted">
        Your cart and saved items are safe on this device. Try again, or head back to the shop.
      </p>
      <div className="flex flex-wrap items-center justify-center gap-2">
        <button
          type="button"
          onClick={reset}
          className="inline-flex h-11 items-center rounded-xl bg-accent px-5 text-sm font-semibold text-accent-text active:scale-95"
        >
          Try again
        </button>
        <Link
          href="/shop"
          className="inline-flex h-11 items-center rounded-xl border border-line px-5 text-sm font-semibold text-text active:scale-95"
        >
          Browse the shop
        </Link>
      </div>
      {error.digest ? (
        <p className="font-mono text-[10px] text-muted">ref: {error.digest}</p>
      ) : null}
    </div>
  );
}
