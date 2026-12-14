"use client";

/**
 * Help screen for /help (owner: A14 DEMO+HELP).
 *
 * Role tabs (Owner / Cashier / Rider) over the pure data in content.ts.
 * Plain buttons, big tap targets, theme tokens only — the same visual
 * language as the demo and hub screens, so it reads the same in every theme.
 *
 * Tokens must match app/globals.css `@theme inline` (bg-surface, bg-accent,
 * text-muted, border-line, text-accent-text). Invented tokens such as
 * `bg-text` / `text-surface-elevated` generate no CSS: in dark themes
 * --text is near-white, so those buttons rendered as blank white blocks
 * with white-on-white text.
 */

import Link from "next/link";
import { useState } from "react";
import { HELP_ROLES, type HelpRoleId } from "./content";

export function HelpScreen() {
  const [activeId, setActiveId] = useState<HelpRoleId>("owner");
  const active = HELP_ROLES.find((role) => role.id === activeId) ?? HELP_ROLES[0]!;

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-6">
      <header>
        <h1 className="font-display text-2xl font-extrabold text-text">Help</h1>
        <p className="mt-1 text-sm leading-relaxed text-muted">
          Pick your job. Each card is one task, in short steps, with a button to the real screen.
        </p>
      </header>

      <div role="tablist" aria-label="Help by role" className="flex flex-wrap gap-2">
        {HELP_ROLES.map((role) => {
          const selected = role.id === activeId;
          return (
            <button
              key={role.id}
              type="button"
              role="tab"
              aria-selected={selected}
              data-help-role={role.id}
              onClick={() => setActiveId(role.id)}
              className={
                selected
                  ? "h-12 rounded-xl bg-accent px-5 text-base font-semibold text-accent-text"
                  : "h-12 rounded-xl border border-line bg-surface px-5 text-base font-semibold text-text"
              }
            >
              {role.label}
            </button>
          );
        })}
      </div>

      <p className="text-sm leading-relaxed text-muted" role="tabpanel">
        {active.intro}
      </p>

      <div className="flex flex-col gap-4">
        {active.sections.map((section) => (
          <section
            key={section.id}
            aria-label={section.title}
            className="rounded-2xl border border-line bg-surface p-4"
          >
            <h2 className="font-display text-lg font-bold text-text">{section.title}</h2>
            <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm leading-relaxed text-muted">
              {section.steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
            <Link
              href={section.href}
              className="mt-4 inline-flex h-12 items-center rounded-xl bg-accent px-5 text-sm font-semibold text-accent-text"
            >
              {section.linkLabel}
            </Link>
          </section>
        ))}
      </div>

      <footer className="rounded-2xl border border-line bg-surface p-4 text-sm leading-relaxed text-muted">
        <p>
          New here? Practise first on the{" "}
          <Link href="/demo" className="font-semibold text-text underline">
            demo tour
          </Link>{" "}
          with fictional data. It never touches the real shop.
        </p>
      </footer>
    </main>
  );
}
