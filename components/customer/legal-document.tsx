import Link from "next/link";
import { BackButton } from "@/components/ui/back-button";
import {
  AlertIcon,
  ArrowRightIcon,
  CheckIcon,
  PhoneIcon,
  ShieldIcon,
} from "@/components/ui/icons";
import {
  LEGAL_LAST_UPDATED,
  type LegalDetailRow,
  type LegalSection,
} from "@/lib/domain/legal";

function DetailValue({ row }: { row: LegalDetailRow }) {
  if (!row.href) return <span>{row.value}</span>;
  if (/^(?:https?:|tel:|mailto:)/i.test(row.href)) {
    return (
      <a
        href={row.href}
        className="break-words font-medium text-accent underline-offset-2 hover:underline"
        rel={row.href.startsWith("http") ? "noreferrer" : undefined}
        target={row.href.startsWith("http") ? "_blank" : undefined}
      >
        {row.value}
      </a>
    );
  }
  return (
    <Link
      href={row.href}
      className="break-words font-medium text-accent underline-offset-2 hover:underline"
    >
      {row.value}
    </Link>
  );
}

function PolicySection({ section }: { section: LegalSection }) {
  return (
    <section
      id={section.id}
      className="scroll-mt-24 overflow-hidden rounded-2xl border border-line/60 bg-surface"
    >
      <h2 className="hidden px-4 pt-3.5 font-display text-sm font-bold tracking-[-0.02em] sm:px-5 sm:text-base lg:block">
        {section.title}
      </h2>
      <details className="group lg:[&:not([open])>div]:block">
        <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-left marker:hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 sm:px-5 lg:hidden [&::-webkit-details-marker]:hidden">
          <span className="font-display text-sm font-bold tracking-[-0.02em] sm:text-base">
            {section.title}
          </span>
          <span
            aria-hidden="true"
            className="grid h-7 w-7 shrink-0 place-items-center rounded-full border border-line bg-surface2 text-muted transition-transform group-open:rotate-180"
          >
            <svg
              viewBox="0 0 12 12"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              className="h-3 w-3"
            >
              <path d="M3 4.5 6 7.5 9 4.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </span>
        </summary>
        <div className="border-t border-line/50 px-4 pb-3.5 pt-2.5 text-[12px] leading-relaxed text-muted sm:px-5 sm:pb-4 sm:text-sm lg:border-t-0 lg:pt-1.5">
          <div className="flex flex-col gap-2">
            {section.paragraphs.map((paragraph) => (
              <p key={paragraph}>{paragraph}</p>
            ))}
          </div>
          {section.bullets && section.bullets.length > 0 ? (
            <ul className="mt-2.5 flex list-disc flex-col gap-2 pl-5">
              {section.bullets.map((bullet) => (
                <li key={bullet}>{bullet}</li>
              ))}
            </ul>
          ) : null}
          {section.links && section.links.length > 0 ? (
            <div className="mt-3 flex flex-wrap gap-2">
              {section.links.map((link) => (
                <Link
                  key={link.href}
                  href={link.href}
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-line bg-surface2 px-3.5 text-[11px] font-semibold text-text transition hover:border-accent/50 active:scale-95 sm:text-xs"
                >
                  {link.label}
                  <ArrowRightIcon size={12} />
                </Link>
              ))}
            </div>
          ) : null}
        </div>
      </details>
    </section>
  );
}

function ContactCard({ details }: { details: LegalDetailRow[] }) {
  return (
    <section
      aria-labelledby="contact-details-title"
      className="overflow-hidden rounded-2xl border border-line/60 bg-surface"
    >
      <div className="bg-pine px-4 py-2.5 text-cream">
        <p className="flex items-center gap-1.5 text-[9px] font-semibold uppercase tracking-[0.16em] text-[#7ee7b0]">
          <PhoneIcon size={11} /> Contact
        </p>
        <h2
          id="contact-details-title"
          className="mt-0.5 font-display text-sm font-bold tracking-[-0.02em]"
        >
          Talk to us
        </h2>
        <p className="mt-0.5 text-[10px] leading-relaxed text-cream/70">
          Real people at the shop, happy to help before you order.
        </p>
      </div>
      {details.length > 0 ? (
        <dl className="flex flex-col gap-3 p-4">
          {details.map((row) => (
            <div key={row.label}>
              <dt className="text-[9px] font-semibold uppercase tracking-[0.14em] text-muted">
                {row.label}
              </dt>
              <dd className="mt-0.5 break-words text-[11px] leading-relaxed text-text sm:text-xs">
                <DetailValue row={row} />
              </dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="p-4 text-[11px] leading-relaxed text-muted sm:text-xs">
          Our contact details are in{" "}
          <Link
            href="/settings/privacy"
            className="font-medium text-accent underline-offset-2 hover:underline"
          >
            Settings and privacy
          </Link>
          .
        </p>
      )}
    </section>
  );
}

/**
 * Server-rendered shell shared by the privacy, terms and no-refund pages.
 *
 * Sections are native details/summary accordions on phones. At the lg
 * breakpoint the summary is hidden, the desktop heading is shown, and the
 * content is forced open with CSS only - no client JavaScript is needed.
 */
export function LegalDocument({
  title,
  lead,
  notice,
  summary,
  sections,
  details,
  hoursLabel,
}: {
  title: string;
  lead: string;
  notice?: string;
  summary: readonly string[];
  sections: LegalSection[];
  details: LegalDetailRow[];
  /** Settings.hoursLabel resolved by the page; falls back to the default window. */
  hoursLabel?: string;
}) {
  return (
    <article className="mx-auto flex w-full max-w-5xl flex-col gap-2.5 pb-4 sm:gap-3">
      <header className="rounded-2xl bg-pine px-4 py-5 text-cream sm:px-6 sm:py-6">
        <div>
          <BackButton
            href="/"
            variant="integrated-dark"
            compact
            className="-mb-0.5 -mt-2.5 self-start"
          />
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[9px] font-semibold uppercase tracking-[0.18em] text-mint sm:text-[10px]">
            <ShieldIcon size={12} /> Shop policies
            <span aria-hidden="true" className="h-1 w-1 rounded-full bg-cream/30" />
            <span className="normal-case tracking-normal text-cream/60">
              Updated {LEGAL_LAST_UPDATED}
            </span>
          </p>
          <h1 className="mt-2 font-display text-[1.9rem] font-bold leading-[1.02] tracking-[-0.04em] text-cream sm:text-4xl">
            {title}
          </h1>
          {notice ? (
            <p
              role="note"
              className="mt-3 flex items-start gap-2 rounded-xl border border-coral/30 bg-coral/10 px-3 py-2.5 font-display text-sm font-bold leading-snug text-cream sm:text-base"
            >
              <AlertIcon size={17} className="mt-0.5 shrink-0 text-coral" />
              <span>{notice}</span>
            </p>
          ) : null}
          <p className="mt-2 max-w-2xl text-xs leading-relaxed text-cream/75 sm:text-sm">
            {lead}
          </p>
          <div className="mt-4 flex flex-wrap gap-1.5">
            {["B1-B4 · G1-G3", hoursLabel?.trim() ? hoursLabel : "8 PM-6 AM IST"].map((chip) => (
              <span
                key={chip}
                className="rounded-full border border-cream/15 bg-cream/5 px-2.5 py-1 text-[10px] font-medium text-cream/75"
              >
                {chip}
              </span>
            ))}
          </div>
        </div>
      </header>

      <section
        aria-labelledby="short-version-title"
        className="rounded-2xl border border-mint/20 bg-mint/5 p-3.5 sm:p-4"
      >
        <div className="flex items-start gap-2.5">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-mint/15 text-mint">
            <CheckIcon size={15} />
          </span>
          <div>
            <h2
              id="short-version-title"
              className="font-display text-sm font-bold tracking-[-0.02em] sm:text-base"
            >
              The short version
            </h2>
            <p className="mt-0.5 text-[11px] leading-relaxed text-muted sm:text-xs">
              If you only read one part, read this.
            </p>
          </div>
        </div>
        <ul className="mt-2.5 grid gap-1.5 sm:grid-cols-2">
          {summary.map((item) => (
            <li
              key={item}
              className="flex items-start gap-2 rounded-lg px-2.5 py-1.5 text-[11px] leading-relaxed text-muted sm:text-xs"
            >
              <CheckIcon size={13} className="mt-0.5 shrink-0 text-mint" />
              <span>{item}</span>
            </li>
          ))}
        </ul>
      </section>

      <div className="grid gap-2.5 lg:grid-cols-[minmax(0,1fr)_300px] lg:items-start lg:gap-3">
        <div className="flex min-w-0 flex-col gap-2.5">
          {sections.map((section) => (
            <PolicySection key={section.id} section={section} />
          ))}
        </div>

        <aside className="flex min-w-0 flex-col gap-3 lg:sticky lg:top-20">
          <ContactCard details={details} />

          <nav
            aria-label="Policies"
            className="rounded-2xl border border-line/60 bg-surface p-2"
          >
            <p className="flex items-center gap-1.5 px-2.5 pb-1 pt-2 text-[9px] font-semibold uppercase tracking-[0.16em] text-muted">
              <ShieldIcon size={11} /> Policies
            </p>
            {[
              { href: "/privacy", label: "Privacy policy" },
              { href: "/terms", label: "Terms of service" },
              { href: "/refund-cancellation", label: "No refund & no cancellation" },
              { href: "/delivery-information", label: "Delivery information" },
              { href: "/prescription", label: "Prescription uploads" },
              { href: "/settings/privacy", label: "Settings & privacy" },
            ].map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="flex min-h-11 items-center justify-between gap-2 rounded-xl px-2.5 text-[11px] font-medium text-muted transition hover:bg-surface2 hover:text-text sm:text-xs"
              >
                {item.label}
                <ArrowRightIcon size={12} />
              </Link>
            ))}
          </nav>

          <p className="px-2 text-[10px] leading-relaxed text-muted">
            Written in plain English for our campus shop. Ask us if anything is unclear.
          </p>
        </aside>
      </div>
    </article>
  );
}
