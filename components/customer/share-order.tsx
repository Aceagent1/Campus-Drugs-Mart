"use client";

import { useState } from "react";
import { ShareIcon } from "@/components/ui/icons";

export function ShareOrder({ url, title }: { url?: string; title: string }) {
  const [copied, setCopied] = useState(false);

  const share = async () => {
    try {
      const target = url ?? window.location.href;
      if (navigator.share) {
        await navigator.share({ title, url: target });
        return;
      }
      await navigator.clipboard.writeText(target);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      /* user cancelled */
    }
  };

  return (
    <button
      type="button"
      onClick={() => void share()}
      className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-xs font-semibold text-muted transition hover:text-text active:scale-95"
      aria-label="Share this tracking link"
    >
      <ShareIcon size={14} />
      {copied ? "Copied" : "Share"}
    </button>
  );
}
