/**
 * Email template builders for automation mail.
 *
 * - dailyClosingEmail: plain-text (plus a simple escaped HTML version) totals
 *   for one IST business day, from lib/reports' SalesSummary.
 * - purchaseListEmail: reuses the supplier message builder
 *   (lib/suppliers/messages) so the email, WhatsApp text and copied text for a
 *   purchase order can never drift apart.
 *
 * Money is integer paise formatted with lib/billing/money.formatPaise.
 */

import { formatPaise } from "@/lib/billing/money";
import type { PurchaseOrder, Supplier } from "@/lib/inventory/types";
import type { SalesSummary } from "@/lib/reports/sales-summary";
import { istDayStartUtcMs } from "@/lib/reports/ist";
import { buildSupplierMessage } from "@/lib/suppliers/messages";

export interface EmailTemplate {
  subject: string;
  text: string;
  html: string;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function toHtml(text: string): string {
  return `<pre style="font-family:ui-monospace,monospace;white-space:pre-wrap">${escapeHtml(text)}</pre>`;
}

export interface DailyClosingOptions {
  storeName?: string;
}

/** Validate an IST day string the same way lib/reports does. Throws RangeError. */
export function assertIstDay(day: string): string {
  istDayStartUtcMs(day);
  return day;
}

export function dailyClosingEmail(summary: SalesSummary, day: string, options: DailyClosingOptions = {}): EmailTemplate {
  assertIstDay(day);
  const storeName = options.storeName?.trim() || "Campus Drugs Mart";
  const subject = `Daily closing ${day} - ${storeName}`;
  const text = [
    `${storeName} - daily closing`,
    `Day (Asia/Kolkata): ${day}`,
    "",
    `Bills: ${summary.billCount}`,
    `Gross sales: ${formatPaise(summary.grossSalesPaise)}`,
    `Returns (credit notes): ${formatPaise(summary.returnsPaise)}`,
    `Net sales: ${formatPaise(summary.netSalesPaise)}`,
    `Cash sales: ${formatPaise(summary.cashSalesPaise)}`,
    `UPI sales: ${formatPaise(summary.upiSalesPaise)}`,
    `Average bill: ${formatPaise(summary.averageBillPaise)}`,
    `Discounts: ${formatPaise(summary.discountPaise)} (lines ${formatPaise(summary.lineDiscountPaise)}, bill ${formatPaise(summary.billDiscountPaise)})`,
    `Taxable: ${formatPaise(summary.taxablePaise)}`,
    `CGST: ${formatPaise(summary.cgstPaise)}`,
    `SGST: ${formatPaise(summary.sgstPaise)}`,
    `Round-off: ${formatPaise(summary.roundOffPaise)}`,
    "",
    "Figures cover finalized counter bills for this business day only (voided bills excluded).",
    "Please reconcile with the cash drawer and reports before relying on these totals.",
  ].join("\n");
  return { subject, text, html: toHtml(text) };
}

export interface PurchaseListEmail extends EmailTemplate {
  /** Supplier email address, or null when the supplier has none on file. */
  to: string | null;
}

export function purchaseListEmail(
  purchaseOrder: PurchaseOrder,
  supplier: Supplier,
  options: { storeName?: string; storePhone?: string | null } = {}
): PurchaseListEmail {
  const message = buildSupplierMessage(purchaseOrder, supplier, options);
  const text = `${message.emailBody}\n\nPrepared by Campus Drugs Mart - please confirm quantities before dispatch.`;
  return {
    subject: message.emailSubject,
    text,
    html: toHtml(text),
    to: supplier.email?.trim() ? supplier.email.trim() : null,
  };
}

export function testEmailMessage(): EmailTemplate {
  const subject = "Campus Drugs Mart - automation test email";
  const text = [
    "Campus Drugs Mart - automation test email",
    "",
    `Sent at ${new Date().toISOString()} (UTC).`,
    "If you are reading this in your inbox, live email delivery is working.",
    "If it only appears in the server log / mock outbox, Gmail credentials are not configured yet (mock mode).",
    "No action needed - this is only a delivery test.",
  ].join("\n");
  return { subject, text, html: toHtml(text) };
}
