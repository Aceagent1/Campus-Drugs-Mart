"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { CheckIcon, FlameIcon, ShareIcon } from "@/components/ui/icons";
import { cn } from "@/lib/cn";
import { fetchReferralOverview } from "@/lib/client/referral-proof";
import { formatPaise } from "@/lib/money";

interface ReferralState {
  code: string | null;
  creditPaise: number;
  uses: number;
  streakWeeks?: number;
  awardedWeeks?: string[];
}

const SHARE_TITLE = "Campus Drugs Mart";

function shareMessage(code: string): string {
  return `Order snacks and medicines from Campus Drugs Mart. Open my link, place your first order and save ₹20 — I earn ₹20 in Campus Coins too: ${window.location.origin}/?ref=${code}`;
}

/** Campus Coins balance plus one-tap sharing for WhatsApp, Telegram, Instagram and copy. */
export function ReferralCard({
  code,
  creditPaise = 0,
  uses = 0,
  streakWeeks,
  phone,
  hideWhenEmpty = false,
  hasOrders = false,
  className,
}: {
  code?: string | null;
  creditPaise?: number;
  uses?: number;
  streakWeeks?: number;
  phone?: string;
  hideWhenEmpty?: boolean;
  hasOrders?: boolean;
  className?: string;
}) {
  const [state, setState] = useState<ReferralState>({
    code: code ?? null,
    creditPaise,
    uses,
    streakWeeks,
  });
  const [loading, setLoading] = useState(Boolean(!code && phone));
  const [status, setStatus] = useState<string | null>(null);
  const [origin, setOrigin] = useState("");

  useEffect(() => setOrigin(window.location.origin), []);

  useEffect(() => {
    if (code) {
      setState({ code, creditPaise, uses, streakWeeks });
      return;
    }
    if (!phone || phone.replace(/\D/g, "").length !== 10) return;
    let cancelled = false;
    const controller = new AbortController();
    setLoading(true);
    void fetchReferralOverview<ReferralState>(phone, controller.signal).then((result) => {
      if (cancelled) return;
      if (result.ok && result.data?.code) setState(result.data);
      setLoading(false);
    });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [code, creditPaise, uses, streakWeeks, phone]);

  if (loading) {
    return <div className={cn("h-40 animate-pulse rounded-2xl border border-line bg-surface", className)} />;
  }

  if (!state.code) {
    if (hideWhenEmpty) return null;
    return (
      <div className={cn("rounded-3xl border border-dashed border-line bg-surface/60 p-4 sm:p-5", className)}>
        <div className="flex items-center gap-3.5">
          <span
            aria-hidden="true"
            className="grid h-12 w-12 shrink-0 place-items-center rounded-full border-2 border-accent/40 bg-surface2 font-display text-sm font-bold text-accent"
          >
            ₹20
          </span>
          <div className="min-w-0">
            <p className="font-display text-base font-semibold leading-snug">
              Your coins appear after your first order
            </p>
            <p className="mt-1 text-xs leading-relaxed text-muted">
              Place one order and you get a personal link. Every friend who orders through it adds
              ₹20 in Campus Coins to your balance.
            </p>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <Link
            href="/shop"
            className="inline-flex h-11 items-center justify-center rounded-xl bg-accent px-4 text-sm font-semibold text-accent-text transition hover:brightness-105 active:scale-[0.98]"
          >
            Start shopping
          </Link>
          {hasOrders ? (
            <Link
              href="/orders"
              className="inline-flex h-11 items-center justify-center rounded-xl border border-line bg-surface2 px-4 text-sm font-semibold text-text transition hover:border-accent/60 active:scale-[0.98]"
            >
              See your orders
            </Link>
          ) : null}
        </div>
      </div>
    );
  }

  const codeValue = state.code;

  const flash = (text: string) => {
    setStatus(text);
    window.setTimeout(() => setStatus((current) => (current === text ? null : current)), 2200);
  };

  const copyText = async (text: string, done: string) => {
    try {
      await navigator.clipboard.writeText(text);
      flash(done);
    } catch {
      flash("Could not copy. Press and hold the link to copy it.");
    }
  };

  const open = (url: string) => {
    window.open(url, "_blank", "noopener,noreferrer");
  };

  const shareWhatsApp = () => open(`https://wa.me/?text=${encodeURIComponent(shareMessage(codeValue))}`);
  const shareTelegram = () =>
    open(
      `https://t.me/share/url?url=${encodeURIComponent(`${window.location.origin}/?ref=${codeValue}`)}&text=${encodeURIComponent(
        "Order from Campus Drugs Mart and save ₹20 on your first order.",
      )}`,
    );
  const shareInstagram = async () => {
    await copyText(shareMessage(codeValue), "Message copied. Paste it in your Instagram story or DM.");
    open("https://www.instagram.com/");
  };
  const shareNative = async () => {
    if (typeof navigator !== "undefined" && "share" in navigator) {
      try {
        await navigator.share({
          title: SHARE_TITLE,
          text: shareMessage(codeValue),
          url: `${window.location.origin}/?ref=${codeValue}`,
        });
        return;
      } catch {
        /* user cancelled — fall through to copy */
      }
    }
    await copyText(`${window.location.origin}/?ref=${codeValue}`, "Link copied.");
  };

  const primaryButton =
    "inline-flex h-12 min-h-11 items-center justify-center gap-1.5 rounded-xl px-3 text-sm font-semibold transition active:scale-[0.98]";
  const streak = state.streakWeeks;

  return (
    <section
      className={cn(
        "relative overflow-hidden rounded-3xl border border-accent/30 bg-surface p-4 sm:p-5",
        className,
      )}
    >
      <div className="relative flex items-center gap-4">
        <span
          aria-hidden="true"
          className="grid h-16 w-16 shrink-0 place-items-center rounded-full bg-accent text-accent-text shadow-[var(--shadow)] sm:h-20 sm:w-20"
        >
          <span className="grid h-[78%] w-[78%] place-items-center rounded-full border-2 border-accent-text/60 font-display text-lg font-bold sm:text-xl">
            ₹20
          </span>
        </span>
        <div className="min-w-0">
          <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-muted">Campus Coins</p>
          <p className="mt-1 font-display text-3xl font-bold leading-none tracking-tight sm:text-4xl">
            {formatPaise(state.creditPaise)}
          </p>
          <p className="mt-1.5 text-xs text-muted">
            {state.uses === 1 ? "1 friend joined" : `${state.uses} friends joined`} · Applied
            automatically at checkout
          </p>
        </div>
      </div>

      {typeof streak === "number" ? (
        <p className="relative mt-3.5 flex items-center gap-1.5 rounded-xl bg-surface2 px-3 py-2 text-xs leading-relaxed text-muted">
          <FlameIcon size={14} className="shrink-0 text-accent" />
          <span>
            <span className="font-medium text-text">
              {streak} {streak === 1 ? "week" : "weeks"} in a row.
            </span>{" "}
            A delivery in 3 weeks in a row earns ₹20 more coins.
          </span>
        </p>
      ) : null}

      <div className="relative mt-4 rounded-xl border border-line bg-bg px-3 py-2.5">
        <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted">Your link</p>
        <p className="mt-1 truncate font-mono text-sm text-text">
          {origin}/?ref={codeValue}
        </p>
      </div>

      <div className="relative mt-3 flex gap-2">
        <button
          type="button"
          onClick={shareWhatsApp}
          aria-label="Share on WhatsApp"
          className={cn(primaryButton, "flex-1 border border-accent bg-accent text-accent-text")}
        >
          <ShareIcon size={15} /> WhatsApp
        </button>
        <button
          type="button"
          onClick={() => void copyText(`${window.location.origin}/?ref=${codeValue}`, "Link copied.")}
          aria-label="Copy referral link"
          className={cn(primaryButton, "border border-line bg-surface2 text-text hover:border-accent/60")}
        >
          Copy link
        </button>
        <button
          type="button"
          onClick={() => void shareNative()}
          aria-label="More sharing options"
          className={cn(primaryButton, "border border-line bg-surface2 text-text hover:border-accent/60")}
        >
          More
        </button>
      </div>

      <div className="relative mt-1 flex items-center gap-1 text-xs">
        <span className="text-muted">Also on</span>
        <button
          type="button"
          onClick={shareTelegram}
          aria-label="Share on Telegram"
          className="inline-flex min-h-11 items-center px-1.5 font-medium text-accent underline-offset-2 hover:underline"
        >
          Telegram
        </button>
        <span aria-hidden="true" className="text-muted">
          ·
        </span>
        <button
          type="button"
          onClick={() => void shareInstagram()}
          aria-label="Share on Instagram"
          className="inline-flex min-h-11 items-center px-1.5 font-medium text-accent underline-offset-2 hover:underline"
        >
          Instagram
        </button>
      </div>

      {status ? (
        <p role="status" className="relative mt-1 inline-flex items-center gap-1.5 text-xs font-medium text-mint">
          <CheckIcon size={13} /> {status}
        </p>
      ) : null}
    </section>
  );
}
