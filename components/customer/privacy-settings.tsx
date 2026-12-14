"use client";

import Link from "next/link";
import { AppSettings } from "@/components/customer/app-settings";
import { DeviceDataNote } from "@/components/customer/device-data-note";
import { PushToggle } from "@/components/pwa/push-toggle";
import { ArrowRightIcon, BellIcon, ShieldIcon } from "@/components/ui/icons";

const POLICY_LINKS = [
  { href: "/privacy", label: "Privacy policy", hint: "What we collect and why" },
  { href: "/terms", label: "Terms of service", hint: "Delivery and prescriptions" },
  {
    href: "/refund-cancellation",
    label: "No refund & no cancellation",
    hint: "Check at the door, then pay",
  },
] as const;

export function PrivacySettings({
  shopPhone,
  shopWhatsapp,
}: {
  shopPhone?: string;
  shopWhatsapp?: string;
} = {}) {
  return (
    <div className="flex flex-col gap-2.5 sm:gap-3">
      <section
        id="order-alerts"
        className="scroll-mt-24 rounded-2xl border border-line/60 bg-surface p-3.5 sm:p-4"
      >
        <div className="flex items-start gap-2.5 sm:gap-3">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-accent/10 text-accent">
            <BellIcon size={15} />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="font-display text-sm font-bold tracking-[-0.02em] sm:text-base">
              Order alerts
            </h2>
            <p className="mt-0.5 text-[11px] leading-relaxed text-muted sm:text-xs">
              Get browser notifications about your orders. We only send the alerts you choose, and
              you can turn them off anytime. Turning them off does not affect order updates in the
              app.
            </p>
            <div className="mt-2.5">
              <PushToggle topics={["order"]} label="Turn on order alerts" reason="" />
            </div>
          </div>
        </div>
      </section>

      <div id="device-data" className="scroll-mt-24">
        <DeviceDataNote />
      </div>

      <section className="rounded-2xl border border-line/60 bg-surface p-2">
        <p className="flex items-center gap-1.5 px-2.5 pb-1 pt-2 text-[9px] font-semibold uppercase tracking-[0.16em] text-muted">
          <ShieldIcon size={11} /> Policies
        </p>
        <div className="divide-y divide-line/50">
          {POLICY_LINKS.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="group flex min-h-11 items-center justify-between gap-3 px-2.5 py-2 transition hover:bg-surface2 active:scale-[0.99]"
            >
              <span className="min-w-0">
                <span className="block font-display text-[13px] font-semibold tracking-[-0.01em] text-text sm:text-sm">
                  {item.label}
                </span>
                <span className="mt-0.5 block truncate text-[10px] text-muted sm:text-[11px]">
                  {item.hint}
                </span>
              </span>
              <ArrowRightIcon
                size={13}
                className="shrink-0 text-muted transition group-hover:translate-x-0.5 group-hover:text-accent"
              />
            </Link>
          ))}
        </div>
      </section>

      <AppSettings shopPhone={shopPhone} shopWhatsapp={shopWhatsapp} />
    </div>
  );
}
