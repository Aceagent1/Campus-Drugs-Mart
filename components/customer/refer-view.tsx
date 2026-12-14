"use client";

import { useEffect, useState } from "react";
import { BackButton } from "@/components/ui/back-button";
import { ReferralCard } from "./referral-card";
import { useShop } from "./store";

export function ReferView() {
  const { customer, hydrated, orders } = useShop();
  const [phone, setPhone] = useState("");

  useEffect(() => {
    if (hydrated && customer?.phone) setPhone(customer.phone);
  }, [customer, hydrated]);

  return (
    <div className="flex flex-col gap-3.5 sm:gap-4">
      <header className="flex flex-col gap-1">
        <BackButton href="/" className="-mb-1 self-start" />
        <h1 className="font-display text-xl font-bold tracking-tight sm:text-2xl">Refer &amp; earn</h1>
        <p className="text-xs leading-relaxed text-muted sm:text-sm">
          Share your link. Your friend saves ₹20 on their first order, and you earn ₹20 in Campus
          Coins.
        </p>
      </header>

      <ReferralCard phone={phone} hasOrders={orders.length > 0} />

      <label className="flex flex-col gap-1.5 text-[11px] font-medium text-muted sm:text-xs">
        Mobile number used for your orders
        <input
          value={phone}
          onChange={(event) => setPhone(event.target.value.replace(/\D/g, "").slice(0, 10))}
          inputMode="numeric"
          autoComplete="tel-national"
          placeholder="10-digit mobile number"
          className="h-11 w-full rounded-xl border border-line bg-surface2 px-3.5 text-sm text-text outline-none transition placeholder:text-muted/60 focus:border-accent focus:ring-2 focus:ring-accent/20"
        />
        <span className="text-[10px] font-normal text-muted sm:text-[11px]">
          We only use this to find your coins. No login, no password.
        </span>
      </label>

      <section className="rounded-2xl border border-line bg-surface p-4">
        <h2 className="font-display text-sm font-semibold sm:text-base">How it works</h2>
        <ol className="mt-3 flex flex-col gap-2.5 text-sm leading-relaxed">
          <li className="flex items-center gap-3">
            <span
              aria-hidden="true"
              className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-surface2 font-mono text-[11px] font-semibold text-accent"
            >
              1
            </span>
            <span>Share your link.</span>
          </li>
          <li className="flex items-center gap-3">
            <span
              aria-hidden="true"
              className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-surface2 font-mono text-[11px] font-semibold text-accent"
            >
              2
            </span>
            <span>Your friend places their first order — they save ₹20.</span>
          </li>
          <li className="flex items-center gap-3">
            <span
              aria-hidden="true"
              className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-surface2 font-mono text-[11px] font-semibold text-accent"
            >
              3
            </span>
            <span>You get ₹20 in Campus Coins, applied automatically at checkout.</span>
          </li>
        </ol>
        <p className="mt-3.5 border-t border-line pt-3 text-[11px] leading-relaxed text-muted sm:text-xs">
          One referral per friend. If that first order is cancelled, the ₹20 coins are removed from
          your balance and your friend can use a referral again.
        </p>
      </section>
    </div>
  );
}
