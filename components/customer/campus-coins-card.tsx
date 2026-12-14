"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  ArrowRightIcon,
  CheckIcon,
  ShareIcon,
  SparkIcon,
  StarIcon,
} from "@/components/ui/icons";
import { cn } from "@/lib/cn";
import { fetchReferralOverview } from "@/lib/client/referral-proof";
import { formatPaise } from "@/lib/money";
import { STREAK_REQUIRED_WEEKS } from "@/lib/domain/referrals";

interface ReferralOverview {
  code: string | null;
  creditPaise: number;
  uses: number;
  streakWeeks: number;
  awardedWeeks: string[];
}

// Flat by design: the parent Rewards section card owns the surface, padding
// and border. The wallet renders as plain themed content inside it.
const WALLET_SHELL = "relative flex min-w-0 flex-col";

/**
 * Campus Coins panel for the account dashboard. It is guest-only: the browser
 * presents the referral token from a past order (or that order's tracking
 * token), not just a typed phone number, and no customer account is created.
 */
export function CampusCoinsCard({ phone, className }: { phone: string; className?: string }) {
  const digits = phone.replace(/\D/g, "").slice(-10);
  const [lookup, setLookup] = useState<{
    digits: string;
    overview: ReferralOverview | null;
  } | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  // Treat a number as loading until its own lookup lands, so switching numbers
  // never flashes the previous wallet or the “first order” empty state.
  const loading = digits.length === 10 && lookup?.digits !== digits;
  const overview = loading ? null : lookup?.overview ?? null;

  useEffect(() => {
    if (digits.length !== 10) return;

    let cancelled = false;
    const controller = new AbortController();
    void fetchReferralOverview<ReferralOverview>(digits, controller.signal).then((result) => {
      if (!cancelled) setLookup({ digits, overview: result.data });
    });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [digits]);

  const flash = (message: string) => {
    setStatus(message);
    window.setTimeout(() => setStatus((current) => (current === message ? null : current)), 2200);
  };

  const copyInvite = async () => {
    if (!overview?.code) return;
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/?ref=${overview.code}`);
      flash("Invite link copied.");
    } catch {
      flash("Could not copy. Open Refer & earn to share.");
    }
  };

  if (loading) {
    return (
      <section
        aria-busy="true"
        aria-label="Loading Campus Coins"
        className={cn(WALLET_SHELL, className)}
      >
        <h2 className="sr-only">Campus Coins</h2>
        <div className="relative flex items-center justify-between gap-3">
          <div className="h-2.5 w-24 animate-pulse rounded-full bg-surface2 sm:w-28" />
          <div className="h-4 w-16 animate-pulse rounded-full bg-surface2 sm:h-5 sm:w-20" />
        </div>
        <div className="relative mt-3 h-9 w-28 animate-pulse rounded-lg bg-surface2 sm:h-10 sm:w-36" />
        <div className="relative mt-3 h-16 animate-pulse rounded-lg bg-surface2 sm:h-20 sm:rounded-xl" />
        <div className="relative mt-3 h-9 animate-pulse rounded-lg bg-surface2" />
      </section>
    );
  }

  if (digits.length !== 10) {
    return (
      <section className={cn(WALLET_SHELL, className)}>
        <WalletHeader tag="No account needed" />
        <div className="relative mt-3 flex flex-col gap-3 sm:flex-row sm:gap-4">
          <div className="min-w-0 flex-1">
            <h3 className="max-w-sm font-display text-base font-semibold leading-snug tracking-tight">
              Rewards, without an account.
            </h3>
            <p className="mt-1 max-w-sm text-xs leading-relaxed text-muted">
              Add your mobile number once and your coin balance, weekly streak and invite link appear
              here automatically.
            </p>
          </div>
          <ul className="grid content-start gap-1.5 sm:w-52 sm:shrink-0">
            <CoinPerk>₹20 for every friend&apos;s first order</CoinPerk>
            <CoinPerk>Weekly streak bonus, tracked for you</CoinPerk>
            <CoinPerk>Applied automatically at checkout</CoinPerk>
          </ul>
        </div>
        <a
          href="#profile-editor"
          className="relative mt-3 inline-flex h-9 w-fit items-center gap-1.5 rounded-full bg-accent px-3.5 text-[11px] font-semibold text-accent-text transition hover:brightness-105 active:scale-95"
        >
          Add your number <ArrowRightIcon size={13} />
        </a>
      </section>
    );
  }

  if (!overview?.code) {
    return (
      <section className={cn(WALLET_SHELL, className)}>
        <WalletHeader tag="Starts with one order" />
        <div className="relative mt-3 flex flex-col gap-3 sm:flex-row sm:gap-4">
          <div className="min-w-0 flex-1">
            <h3 className="max-w-sm font-display text-base font-semibold leading-snug tracking-tight">
              Your first order starts the streak.
            </h3>
            <p className="mt-1 max-w-sm text-xs leading-relaxed text-muted">
              Place an order and we create a personal invite link for this number. Every friend who
              orders through it adds ₹20 in coins to your balance.
            </p>
          </div>
          <ul className="grid content-start gap-1.5 sm:w-52 sm:shrink-0">
            <CoinPerk>Your invite link is created automatically</CoinPerk>
            <CoinPerk>₹20 lands when a friend&apos;s order is placed</CoinPerk>
            <CoinPerk>Use coins at checkout with no redeem step</CoinPerk>
          </ul>
        </div>
        <div className="relative mt-3 flex flex-wrap items-center gap-2">
          <Link
            href="/shop"
            className="inline-flex h-9 items-center gap-1.5 rounded-full bg-accent px-3.5 text-[11px] font-semibold text-accent-text transition hover:brightness-105 active:scale-95"
          >
            Start shopping <ArrowRightIcon size={13} />
          </Link>
          <Link
            href="/refer"
            className="inline-flex h-9 items-center rounded-full border border-line bg-surface2 px-3.5 text-[11px] font-semibold text-text transition hover:border-accent/50 active:scale-95"
          >
            How coins work
          </Link>
        </div>
      </section>
    );
  }

  const streak = Math.min(overview.streakWeeks, STREAK_REQUIRED_WEEKS);

  return (
    <section aria-label="Campus Coins wallet" className={cn(WALLET_SHELL, className)}>
      <WalletHeader tag={`${overview.uses} ${overview.uses === 1 ? "friend" : "friends"}`} />

      <div className="relative mt-3 grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(10rem,12rem)] sm:items-stretch">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">
            Coins balance
          </p>
          <p className="mt-1 font-mono text-3xl font-semibold leading-none tracking-[-0.04em]">
            {formatPaise(overview.creditPaise)}
          </p>
          <p className="mt-1 text-xs text-muted">
            available at checkout
          </p>
        </div>

        <div className="rounded-xl border border-line bg-surface2 p-2.5">
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="flex items-center gap-1 font-medium text-text">
              <SparkIcon size={11} className="text-accent" /> Weekly streak
            </span>
            <span className="font-mono text-muted">
              {streak}/{STREAK_REQUIRED_WEEKS}
            </span>
          </div>
          <div className="mt-2 flex gap-1" aria-hidden="true">
            {Array.from({ length: STREAK_REQUIRED_WEEKS }).map((_, index) => (
              <span
                key={index}
                className={cn(
                  "h-1.5 flex-1 rounded-full",
                  index < streak ? "bg-accent" : "bg-line",
                )}
              />
            ))}
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-muted">
            Order in {STREAK_REQUIRED_WEEKS} weeks in a row to unlock an extra ₹20 credit.
          </p>
        </div>
      </div>

      <div className="relative mt-3 grid grid-cols-2 gap-2 sm:flex sm:flex-row">
        <Link
          href="/refer"
          className="inline-flex h-9 items-center justify-center gap-1.5 rounded-full bg-accent px-3 text-[11px] font-semibold text-accent-text transition hover:brightness-105 active:scale-[0.98] sm:flex-1"
        >
          <ShareIcon size={13} /> Share &amp; earn
        </Link>
        <button
          type="button"
          onClick={() => void copyInvite()}
          className="inline-flex h-9 items-center justify-center gap-1.5 rounded-full border border-line bg-surface2 px-3 text-[11px] font-semibold text-text transition hover:border-accent/50 active:scale-[0.98] sm:flex-1"
        >
          Copy invite link
        </button>
      </div>

      <div className="relative mt-2 flex items-center gap-2 rounded-lg border border-dashed border-line px-2.5 py-1.5 text-[11px]">
        <span className="shrink-0 text-[10px] font-semibold uppercase tracking-[0.12em] text-muted">
          Code
        </span>
        <span className="min-w-0 truncate font-mono font-semibold text-text">{overview.code}</span>
        <span className="ml-auto hidden shrink-0 text-[10px] text-muted sm:inline">
          Auto-applied
        </span>
      </div>

      {status ? (
        <p
          role="status"
          className="relative mt-2 inline-flex items-center gap-1.5 text-[11px] text-mint"
        >
          <CheckIcon size={12} className="text-mint" /> {status}
        </p>
      ) : null}
    </section>
  );
}

function WalletHeader({ tag }: { tag: string }) {
  return (
    <div className="relative flex items-center justify-between gap-2">
      <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">
        <StarIcon size={12} className="text-accent" /> Campus Coins
      </p>
      <span className="rounded-full border border-line bg-surface2 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-muted">
        {tag}
      </span>
    </div>
  );
}

function CoinPerk({ children }: { children: React.ReactNode }) {
  return (
    <li className="flex items-center gap-1.5 text-[11px] text-muted">
      <span className="grid h-4 w-4 shrink-0 place-items-center rounded bg-surface2 text-accent">
        <CheckIcon size={10} />
      </span>
      {children}
    </li>
  );
}
