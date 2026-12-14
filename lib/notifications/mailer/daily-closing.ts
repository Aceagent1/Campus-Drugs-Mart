/**
 * Daily closing data for the automation mailer: today's (or a given day's)
 * IST sales summary from the inventory repository, via lib/reports.
 *
 * Pure apart from the repository reads it is handed; tests pass a seeded
 * MemoryInventoryRepository, the API route passes the counter services repo.
 */

import type { InventoryRepository } from "@/lib/inventory/repository";
import { summarizeSales, type SalesSummary } from "@/lib/reports/sales-summary";
import { istDayKey } from "@/lib/reports/ist";
import { dailyClosingEmail, assertIstDay, type EmailTemplate } from "./templates";

export interface DailyClosing {
  /** IST business day, YYYY-MM-DD. */
  day: string;
  summary: SalesSummary;
  email: EmailTemplate;
}

export function todayIstDay(now: Date = new Date()): string {
  return istDayKey(now.toISOString());
}

export async function buildDailyClosing(
  repo: Pick<InventoryRepository, "listSales" | "listCreditNotes">,
  day: string = todayIstDay()
): Promise<DailyClosing> {
  assertIstDay(day);
  const [sales, creditNotes] = await Promise.all([repo.listSales(), repo.listCreditNotes()]);
  const summary = summarizeSales(sales, creditNotes, { from: day, to: day });
  return { day, summary, email: dailyClosingEmail(summary, day) };
}
