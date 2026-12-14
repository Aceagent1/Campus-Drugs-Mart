/**
 * A4 tax invoice (fallback when the thermal printer is unavailable).
 * A CA must approve the final format before go-live (BUILD/MANUAL_TESTS.md C1).
 */

import type { Sale } from "@/lib/inventory/types";
import { amountInWords, escapeHtml, formatKolkata, type PrintShopInfo } from "./shared";

function money(paise: number): string {
  return (paise / 100).toFixed(2);
}

export function buildA4InvoiceHtml(sale: Sale, shop: PrintShopInfo): string {
  const rows = sale.lines
    .map(
      (line, index) => `
      <tr>
        <td class="c">${index + 1}</td>
        <td>${escapeHtml(line.nameSnapshot)}</td>
        <td class="c">${escapeHtml(line.hsnSnapshot)}</td>
        <td class="c">${line.quantity}</td>
        <td class="r">${money(line.unitPricePaise)}</td>
        <td class="r">${money(line.taxablePaise)}</td>
        <td class="r">${money(line.cgstPaise)}</td>
        <td class="r">${money(line.sgstPaise)}</td>
        <td class="r">${money(line.lineTotalPaise)}</td>
      </tr>`
    )
    .join("");

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>Tax Invoice ${escapeHtml(sale.invoiceNumber)}</title>
<style>
  @page { size: A4; margin: 12mm; }
  body { font-family: Arial, Helvetica, sans-serif; font-size: 12px; color: #111; }
  h1 { text-align: center; font-size: 18px; margin: 0 0 8px; letter-spacing: 2px; }
  .head { display: flex; justify-content: space-between; gap: 24px; margin-bottom: 10px; }
  .muted { color: #555; font-size: 11px; }
  table { width: 100%; border-collapse: collapse; }
  th, td { border: 1px solid #444; padding: 4px 6px; }
  th { background: #f0f0f0; font-size: 11px; }
  td.r { text-align: right; }
  td.c { text-align: center; }
  .totals { width: 45%; margin-left: auto; margin-top: 8px; }
  .totals td { border: none; padding: 2px 6px; }
  .totals .grand { font-weight: bold; border-top: 1px solid #444; font-size: 14px; }
  .words { margin-top: 10px; font-style: italic; }
  .sign { margin-top: 40px; display: flex; justify-content: space-between; }
  .note { margin-top: 16px; font-size: 10px; color: #555; }
</style>
</head>
<body>
  <div class="head">
    <div>
      <strong style="font-size:16px">${escapeHtml(shop.name)}</strong><br />
      ${shop.addressLines.map((l) => escapeHtml(l)).join("<br />")}<br />
      ${shop.phone ? `Phone: ${escapeHtml(shop.phone)}<br />` : ""}
      ${shop.gstin ? `GSTIN: ${escapeHtml(shop.gstin)}` : ""}
    </div>
    <div style="text-align:right">
      <h1>TAX INVOICE</h1>
      <div class="muted">Invoice: <strong>${escapeHtml(sale.invoiceNumber)}</strong></div>
      <div class="muted">Date: ${escapeHtml(formatKolkata(sale.createdAt))}</div>
      <div class="muted">Payment: ${sale.paymentMode === "cash" ? "Cash" : "UPI (manual)"}</div>
    </div>
  </div>

  <table style="margin-bottom:10px; border:none">
    <tr>
      <td style="border:none; padding:0; width:55%">
        <strong>Billed to</strong><br />
        ${escapeHtml(sale.customerName ?? "Walk-in customer")}<br />
        ${sale.customerPhone ? escapeHtml(sale.customerPhone) : ""}
      </td>
      <td style="border:none; padding:0">
        <strong>Place of supply:</strong> Maharashtra (27)<br />
        <strong>Reverse charge:</strong> No
      </td>
    </tr>
  </table>

  <table>
    <thead>
      <tr>
        <th>#</th><th>Description</th><th>HSN</th><th>Qty</th>
        <th>Rate</th><th>Taxable</th><th>CGST</th><th>SGST</th><th>Amount</th>
      </tr>
    </thead>
    <tbody>${rows}</tbody>
  </table>

  <table class="totals">
    <tr><td>Taxable value</td><td class="r">${money(sale.taxablePaise)}</td></tr>
    <tr><td>CGST</td><td class="r">${money(sale.cgstPaise)}</td></tr>
    <tr><td>SGST</td><td class="r">${money(sale.sgstPaise)}</td></tr>
    ${sale.roundOffPaise !== 0 ? `<tr><td>Round off</td><td class="r">${money(sale.roundOffPaise)}</td></tr>` : ""}
    <tr class="grand"><td>Total</td><td class="r">₹${money(sale.totalPaise)}</td></tr>
  </table>

  <div class="words">Amount in words: <strong>${escapeHtml(amountInWords(sale.totalPaise))}</strong></div>

  <div class="sign">
    <div>Customer signature</div>
    <div>For ${escapeHtml(shop.name)}<br /><br />Authorised signatory</div>
  </div>

  <div class="note">
    Goods once sold are returnable per store policy with the original invoice.
    This is a computer-generated invoice. Medicine dispensing is subject to pharmacist verification.
  </div>
</body>
</html>`;
}
