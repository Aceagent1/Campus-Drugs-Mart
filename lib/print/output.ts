/**
 * Single popup writer for every printed document (80 mm receipt, A4 tax
 * invoice, shelf labels). The pure builders in ./receipt, ./a4-invoice and
 * ./label stay untouched; this module only decides *which* builder runs and
 * *how* the resulting HTML reaches the printer.
 *
 * Today `components/counter/CounterScreen.tsx` (`printLastSale`) opens the
 * receipt popup inline. New callers should use `printSale` / `printLabels`
 * here instead of duplicating that code. The window/document writes are
 * injected (`opener`, `schedule`) so the flow is unit-testable in Node with
 * a fake window; in the browser the defaults use the real `window.open`.
 *
 * Honest limits: this is still browser HTML printing. It cannot send raw
 * ESC/POS bytes, kick a cash drawer by itself, or choose a printer — the
 * driver/dialog does that (see ./drawer and docs/counter/HARDWARE.md).
 */

import type { Sale } from "@/lib/inventory/types";
import { buildA4InvoiceHtml } from "./a4-invoice";
import { buildShelfLabelHtml, type ShelfLabelInput } from "./label";
import { buildReceiptHtml } from "./receipt";
import type { PrintShopInfo } from "./shared";

export interface PrintDocumentLike {
  open?: () => void;
  write: (html: string) => void;
  close?: () => void;
  title?: string;
}

export interface PrintWindowLike {
  document: PrintDocumentLike;
  focus?: () => void;
  print?: () => void;
}

export interface PrintWindowOpener {
  open: (url: string, target: string, features: string) => PrintWindowLike | null;
}

export type PrintScheduler = (fn: () => void, delayMs: number) => unknown;

export interface OpenPrintDocumentOptions {
  /** Window provider; defaults to the browser `window` when present. */
  opener?: PrintWindowOpener;
  /** `window.open` features. Callers (thermal/A4/labels) set sensible defaults. */
  features?: string;
  /** Call `print()` after writing. Default true. */
  autoPrint?: boolean;
  /** Delay before `print()` so the popup document is parsed. Default 350 ms. */
  printDelayMs?: number;
  /** Timer injection for tests; defaults to `setTimeout`. */
  schedule?: PrintScheduler;
}

export interface OpenPrintDocumentResult {
  /** True when a popup window was obtained (even if writing then failed). */
  opened: boolean;
  window: PrintWindowLike | null;
  html: string;
  title: string;
  error: string | null;
}

function defaultOpener(): PrintWindowOpener | null {
  const win = (globalThis as { window?: unknown }).window as PrintWindowOpener | undefined;
  return win && typeof win.open === "function" ? win : null;
}

function extractTitle(html: string): string {
  const match = /<title[^>]*>([^<]*)<\/title>/i.exec(html);
  return match?.[1]?.trim() ?? "";
}

/**
 * Open one popup, write `html`, close it, focus it and (by default) print.
 * Returns `opened: false` instead of throwing when popups are blocked, no
 * window is available (Node/tests without an injected opener), or the
 * opener itself throws.
 */
export function openPrintDocument(
  html: string,
  title?: string,
  options: OpenPrintDocumentOptions = {}
): OpenPrintDocumentResult {
  if (typeof html !== "string") {
    throw new TypeError("openPrintDocument: html must be a string");
  }
  const resolvedTitle = title?.trim() ? title : extractTitle(html);
  const opener = options.opener ?? defaultOpener();
  if (!opener) {
    return {
      opened: false,
      window: null,
      html,
      title: resolvedTitle,
      error: "No window opener available (non-browser environment); pass an opener in tests.",
    };
  }

  let win: PrintWindowLike | null;
  try {
    win = opener.open("", "_blank", options.features ?? "width=840,height=1000");
  } catch (err) {
    return {
      opened: false,
      window: null,
      html,
      title: resolvedTitle,
      error: err instanceof Error ? err.message : "Print popup could not be opened.",
    };
  }
  if (!win) {
    return {
      opened: false,
      window: null,
      html,
      title: resolvedTitle,
      error: "Print popup was blocked by the browser; allow popups for this site.",
    };
  }

  try {
    win.document.open?.();
    if (resolvedTitle) win.document.title = resolvedTitle;
    win.document.write(html);
    win.document.close?.();
    win.focus?.();
  } catch (err) {
    return {
      opened: true,
      window: win,
      html,
      title: resolvedTitle,
      error: err instanceof Error ? err.message : "Writing the print document failed.",
    };
  }

  if (options.autoPrint !== false && typeof win.print === "function") {
    const schedule: PrintScheduler =
      options.schedule ??
      ((fn, ms) => {
        if (typeof setTimeout === "function") return setTimeout(fn, ms);
        fn();
        return undefined;
      });
    const printFn = win.print;
    schedule(() => printFn.call(win), options.printDelayMs ?? 350);
  }

  return { opened: true, window: win, html, title: resolvedTitle, error: null };
}

/* ------------------------------- Sale output ------------------------------- */

export type SalePrintFormat = "thermal" | "a4";

export interface PrintSaleOptions extends OpenPrintDocumentOptions {
  format: SalePrintFormat;
}

export interface PrintSaleResult extends OpenPrintDocumentResult {
  format: SalePrintFormat;
}

const THERMAL_FEATURES = "width=420,height=640";
const A4_FEATURES = "width=900,height=1100";

/** Pure builder selection, exported so tests/callers can inspect the HTML. */
export function buildSalePrintHtml(sale: Sale, shop: PrintShopInfo, format: SalePrintFormat): string {
  if (format === "thermal") return buildReceiptHtml(sale, shop);
  if (format === "a4") return buildA4InvoiceHtml(sale, shop);
  throw new RangeError(`Unknown sale print format: ${String(format)}`);
}

/**
 * Print a sale: `"thermal"` → 80 mm receipt (`buildReceiptHtml`),
 * `"a4"` → A4 tax invoice (`buildA4InvoiceHtml`). Which physical printer
 * receives it is decided in the browser print dialog/driver, not here.
 */
export function printSale(sale: Sale, shop: PrintShopInfo, options: PrintSaleOptions): PrintSaleResult {
  const format = options.format;
  const html = buildSalePrintHtml(sale, shop, format);
  const title = format === "a4" ? `Tax Invoice ${sale.invoiceNumber}` : `Receipt ${sale.invoiceNumber}`;
  const result = openPrintDocument(html, title, {
    ...options,
    features: options.features ?? (format === "a4" ? A4_FEATURES : THERMAL_FEATURES),
  });
  return { ...result, format };
}

/* --------------------------------- Labels --------------------------------- */

export interface PrintLabelsResult extends OpenPrintDocumentResult {
  labelCount: number;
}

function extractBody(html: string): string {
  const match = /<body[^>]*>([\s\S]*?)<\/body>/i.exec(html);
  return match?.[1] ?? html;
}

function combineLabelDocuments(htmls: string[]): string {
  const first = htmls[0];
  if (htmls.length === 1 || first === undefined) return first ?? "";
  const extra = htmls.slice(1).map(extractBody).join("\n");
  if (/<\/body>/i.test(first)) {
    return first.replace(/<\/body>/i, `${extra}\n</body>`);
  }
  return `${first}\n${extra}`;
}

/**
 * Pure label HTML: one document combining every label via
 * `buildShelfLabelHtml` (later labels contribute their body grids; the
 * stylesheet is identical for every label). Empty input yields `""`.
 */
export function buildLabelsHtml(labels: ShelfLabelInput[], shop: PrintShopInfo): string {
  if (!Array.isArray(labels) || labels.length === 0) return "";
  return combineLabelDocuments(labels.map((label) => buildShelfLabelHtml(label, shop)));
}

/** Print shelf labels in a single A4 popup (`buildShelfLabelHtml` markup). */
export function printLabels(
  labels: ShelfLabelInput[],
  shop: PrintShopInfo,
  options: OpenPrintDocumentOptions = {}
): PrintLabelsResult {
  const html = buildLabelsHtml(labels, shop);
  if (!html) {
    return {
      opened: false,
      window: null,
      html,
      title: "",
      error: "No labels to print.",
      labelCount: 0,
    };
  }
  const result = openPrintDocument(html, "Shelf labels", {
    ...options,
    features: options.features ?? A4_FEATURES,
  });
  return { ...result, labelCount: labels.length };
}
