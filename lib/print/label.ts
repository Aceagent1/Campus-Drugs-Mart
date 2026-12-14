/**
 * Barcode shelf-label template. The barcode itself is rendered in the browser
 * with JsBarcode (or the printer's native barcode); this builder returns the
 * label markup with a placeholder <svg data-barcode> the UI fills in.
 */

import { escapeHtml, type PrintShopInfo } from "./shared";

export interface ShelfLabelInput {
  itemName: string;
  barcode: string;
  mrpPaise: number;
  hsn: string;
  gstRateBps: number;
  copies?: number;
}

export function buildShelfLabelHtml(label: ShelfLabelInput, shop: PrintShopInfo): string {
  const copies = Math.min(50, Math.max(1, Math.floor(label.copies ?? 1)));
  const cells = Array.from({ length: copies })
    .map(
      () => `
      <div class="label">
        <div class="shop">${escapeHtml(shop.name)}</div>
        <div class="name">${escapeHtml(label.itemName)}</div>
        <svg data-barcode="${escapeHtml(label.barcode)}" class="bc"></svg>
        <div class="code">${escapeHtml(label.barcode)}</div>
        <div class="row">
          <span>MRP ₹${(label.mrpPaise / 100).toFixed(2)}</span>
          <span>GST ${(label.gstRateBps / 100).toFixed(label.gstRateBps % 100 === 0 ? 0 : 2)}%</span>
        </div>
        <div class="hsn">HSN ${escapeHtml(label.hsn)}</div>
      </div>`
    )
    .join("");

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>Shelf labels</title>
<style>
  @page { size: A4; margin: 8mm; }
  body { font-family: Arial, sans-serif; margin: 0; }
  .grid { display: flex; flex-wrap: wrap; gap: 4mm; }
  .label { width: 50mm; height: 30mm; border: 1px dashed #999; padding: 2mm; box-sizing: border-box; overflow: hidden; }
  .shop { font-size: 7px; color: #666; text-transform: uppercase; letter-spacing: 0.5px; }
  .name { font-size: 9px; font-weight: bold; height: 20px; overflow: hidden; }
  .bc { width: 100%; height: 9mm; }
  .code { font-family: monospace; font-size: 8px; text-align: center; }
  .row { display: flex; justify-content: space-between; font-size: 9px; font-weight: bold; }
  .hsn { font-size: 7px; color: #666; }
</style>
</head>
<body>
  <div class="grid">${cells}</div>
</body>
</html>`;
}
