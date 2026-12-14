/**
 * 80 mm thermal receipt: plain-text (for ESC/POS-style printers driven as
 * text) and an HTML variant for browser print. 32 columns fits most 80 mm
 * printers at the default font.
 */

import type { Sale } from "@/lib/inventory/types";
import { escapeHtml, formatKolkata, type PrintShopInfo } from "./shared";

const WIDTH = 32;

function padLine(left: string, right: string, width = WIDTH): string {
  const space = Math.max(1, width - left.length - right.length);
  return left + " ".repeat(space) + right;
}

function rule(char = "-"): string {
  return char.repeat(WIDTH);
}

/** Hard-wrap every line to the printer width (word boundaries when possible). */
function wrapLines(lines: string[], width = WIDTH): string[] {
  const out: string[] = [];
  for (const line of lines) {
    if (line.length <= width) {
      out.push(line);
      continue;
    }
    let rest = line;
    while (rest.length > width) {
      let cut = rest.lastIndexOf(" ", width);
      if (cut <= 0) cut = width;
      out.push(rest.slice(0, cut));
      rest = rest.slice(cut).trimStart();
    }
    if (rest) out.push(rest);
  }
  return out;
}

function money(paise: number): string {
  return `Rs.${(paise / 100).toFixed(2)}`;
}

export function buildReceiptText(sale: Sale, shop: PrintShopInfo): string {
  const lines: string[] = [];
  lines.push(shop.name.toUpperCase());
  for (const line of shop.addressLines) lines.push(line);
  if (shop.phone) lines.push(`Ph: ${shop.phone}`);
  if (shop.gstin) lines.push(`GSTIN: ${shop.gstin}`);
  lines.push(rule("="));
  lines.push(`Invoice: ${sale.invoiceNumber}`);
  lines.push(`Date: ${formatKolkata(sale.createdAt)}`);
  if (sale.customerName) lines.push(`Customer: ${sale.customerName}`);
  if (sale.customerPhone) lines.push(`Mobile: ${sale.customerPhone}`);
  lines.push(rule());
  for (const line of sale.lines) {
    lines.push(line.nameSnapshot.slice(0, WIDTH));
    lines.push(
      padLine(
        `  ${line.quantity} x ${(line.unitPricePaise / 100).toFixed(2)}`,
        money(line.lineTotalPaise)
      )
    );
    if (line.discountPaise > 0) {
      lines.push(padLine("  Discount", `-${money(line.discountPaise)}`));
    }
  }
  lines.push(rule());
  lines.push(padLine("Subtotal", money(sale.subtotalPaise)));
  if (sale.billDiscountPaise > 0) {
    lines.push(padLine("Bill discount", `-${money(sale.billDiscountPaise)}`));
  }
  lines.push(padLine("Taxable", money(sale.taxablePaise)));
  lines.push(padLine("CGST", money(sale.cgstPaise)));
  lines.push(padLine("SGST", money(sale.sgstPaise)));
  if (sale.roundOffPaise !== 0) {
    lines.push(padLine("Round off", money(sale.roundOffPaise)));
  }
  lines.push(rule("="));
  lines.push(padLine("TOTAL", money(sale.totalPaise)));
  lines.push(padLine(sale.paymentMode === "cash" ? "Cash" : "UPI (manual)", money(sale.cashReceivedPaise ?? sale.totalPaise)));
  if (sale.changePaise !== null && sale.changePaise > 0) {
    lines.push(padLine("Change", money(sale.changePaise)));
  }
  lines.push(rule());
  lines.push("Thank you! Get well soon.");
  lines.push("Campus Drugs Mart - Sandip University");
  return wrapLines(lines).join("\n");
}

export function buildReceiptHtml(sale: Sale, shop: PrintShopInfo): string {
  const rows = sale.lines
    .map(
      (line) => `
      <tr>
        <td>${escapeHtml(line.nameSnapshot)}</td>
        <td class="num">${line.quantity}</td>
        <td class="num">${(line.lineTotalPaise / 100).toFixed(2)}</td>
      </tr>`
    )
    .join("");

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>Receipt ${escapeHtml(sale.invoiceNumber)}</title>
<style>
  @page { size: 80mm auto; margin: 3mm; }
  body { font-family: "Courier New", monospace; font-size: 11px; width: 74mm; color: #000; }
  h1 { font-size: 14px; text-align: center; margin: 0 0 2px; }
  .center { text-align: center; margin: 0; }
  table { width: 100%; border-collapse: collapse; }
  td { padding: 1px 0; vertical-align: top; }
  td.num { text-align: right; white-space: nowrap; }
  .rule { border-top: 1px dashed #000; margin: 4px 0; }
  .total { font-weight: bold; font-size: 13px; }
</style>
</head>
<body>
  <h1>${escapeHtml(shop.name)}</h1>
  ${shop.addressLines.map((l) => `<p class="center">${escapeHtml(l)}</p>`).join("")}
  ${shop.phone ? `<p class="center">Ph: ${escapeHtml(shop.phone)}</p>` : ""}
  ${shop.gstin ? `<p class="center">GSTIN: ${escapeHtml(shop.gstin)}</p>` : ""}
  <div class="rule"></div>
  <p>Invoice: ${escapeHtml(sale.invoiceNumber)}</p>
  <p>Date: ${escapeHtml(formatKolkata(sale.createdAt))}</p>
  ${sale.customerName ? `<p>Customer: ${escapeHtml(sale.customerName)}</p>` : ""}
  <div class="rule"></div>
  <table>
    <thead><tr><td>Item</td><td class="num">Qty</td><td class="num">Amount</td></tr></thead>
    <tbody>${rows}</tbody>
  </table>
  <div class="rule"></div>
  <table>
    <tr><td>Subtotal</td><td class="num">${(sale.subtotalPaise / 100).toFixed(2)}</td></tr>
    <tr><td>CGST</td><td class="num">${(sale.cgstPaise / 100).toFixed(2)}</td></tr>
    <tr><td>SGST</td><td class="num">${(sale.sgstPaise / 100).toFixed(2)}</td></tr>
    ${sale.roundOffPaise !== 0 ? `<tr><td>Round off</td><td class="num">${(sale.roundOffPaise / 100).toFixed(2)}</td></tr>` : ""}
    <tr class="total"><td>TOTAL</td><td class="num">${(sale.totalPaise / 100).toFixed(2)}</td></tr>
    <tr><td>${sale.paymentMode === "cash" ? "Cash" : "UPI (manual)"}</td><td class="num">${((sale.cashReceivedPaise ?? sale.totalPaise) / 100).toFixed(2)}</td></tr>
    ${sale.changePaise !== null && sale.changePaise > 0 ? `<tr><td>Change</td><td class="num">${(sale.changePaise / 100).toFixed(2)}</td></tr>` : ""}
  </table>
  <div class="rule"></div>
  <p class="center">Thank you! Get well soon.</p>
</body>
</html>`;
}
