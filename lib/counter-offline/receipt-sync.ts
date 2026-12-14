/**
 * Receipt for a sale that was queued offline and later synced.
 *
 * Why this needs the server Sale: a queued payload is a `SaleInput`
 * (`lib/counter-offline/queue.ts`, `QueuedSale.payload`, filled by
 * `CounterScreen.completeSale`) — item ids, quantities, discount, payment
 * mode and cash received only. It has no item-name/HSN snapshots, no
 * per-line taxable/CGST/SGST breakdown, no invoice number and no totals.
 * A truthful GST receipt therefore cannot be rebuilt from the queue alone;
 * it must be built from the `Sale` the server returns at sync
 * (`POST /api/counter/sales` responds `{ sale }`).
 *
 * This module implements exactly that, reusing the pure builders in
 * `lib/print/receipt` through the {@link SyncedSaleReceiptAdapter} interface
 * (no app/component imports). If a future queue payload ever stores a full
 * Sale, `extractSaleFromQueuePayload` picks it up and the same builder runs
 * from the queue entry (`source: "queue-payload"`).
 *
 * Wiring note (cross-owner): `CounterScreen.syncQueue` currently keeps only
 * `{ saleId }` from the sync response and discards the full `Sale`. Printing
 * the offline receipt in the UI needs that full sale passed here — see
 * BUILD/mailbox/A5.md. Until then this is the tested library path, not a
 * claim that the screen auto-prints after sync.
 */

import type { Sale } from "@/lib/inventory/types";
import { buildReceiptHtml, buildReceiptText } from "@/lib/print/receipt";
import type { PrintShopInfo } from "@/lib/print/shared";
import {
  openPrintDocument,
  type OpenPrintDocumentOptions,
  type OpenPrintDocumentResult,
} from "@/lib/print/output";
import type { QueuedSale } from "./queue";

/** Adapter over the receipt builders so callers/tests can substitute them. */
export interface SyncedSaleReceiptAdapter {
  buildHtml(sale: Sale, shop: PrintShopInfo): string;
  buildText(sale: Sale, shop: PrintShopInfo): string;
}

export const receiptBuilderAdapter: SyncedSaleReceiptAdapter = {
  buildHtml: buildReceiptHtml,
  buildText: buildReceiptText,
};

export type OfflineReceiptSource = "server-sale" | "queue-payload";

export interface OfflineReceipt {
  html: string;
  text: string;
  sale: Sale;
  source: OfflineReceiptSource;
  queuedClientUuid: string;
  saleClientUuid: string;
  /** False when the server sale's clientUuid differs from the queued sale. */
  matchesQueue: boolean;
  invoiceNumber: string;
  saleId: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isSaleLike(value: unknown): value is Sale {
  if (!isRecord(value)) return false;
  if (typeof value.invoiceNumber !== "string" || value.invoiceNumber === "") return false;
  if (typeof value.clientUuid !== "string" || value.clientUuid === "") return false;
  if (!Array.isArray(value.lines)) return false;
  for (const line of value.lines) {
    if (!isRecord(line)) return false;
    if (typeof line.nameSnapshot !== "string") return false;
    if (typeof line.quantity !== "number" || typeof line.lineTotalPaise !== "number") return false;
  }
  const numeric = ["subtotalPaise", "taxablePaise", "cgstPaise", "sgstPaise", "totalPaise"];
  return numeric.every((key) => typeof value[key] === "number");
}

/**
 * The `Sale` stored inside a queue payload, when present. For the current
 * queue contract (payload = `SaleInput`) this returns `null`: the payload
 * lacks snapshots, GST breakdown, totals and the invoice number.
 */
export function extractSaleFromQueuePayload(queued: QueuedSale): Sale | null {
  return isSaleLike(queued.payload) ? queued.payload : null;
}

export function canBuildOfflineReceiptFromQueueAlone(queued: QueuedSale): boolean {
  return extractSaleFromQueuePayload(queued) !== null;
}

/**
 * Build receipt HTML + text for a synced offline sale.
 *
 * `serverSale` (the Sale returned at sync) is authoritative when given.
 * Without it, only a queue payload that already is a full Sale can be used;
 * otherwise this throws, rather than printing a guessed receipt.
 * A clientUuid mismatch is reported via `matchesQueue: false` instead of
 * throwing, so the caller can decide whether to print the server receipt.
 */
export function buildOfflineReceipt(
  queued: QueuedSale,
  serverSale: Sale | null,
  shop: PrintShopInfo,
  adapter: SyncedSaleReceiptAdapter = receiptBuilderAdapter
): OfflineReceipt {
  let sale: Sale;
  let source: OfflineReceiptSource;
  if (serverSale) {
    sale = serverSale;
    source = "server-sale";
  } else {
    const fromQueue = extractSaleFromQueuePayload(queued);
    if (!fromQueue) {
      throw new Error(
        "Offline receipt needs the server Sale returned at sync: the queue payload " +
          "(SaleInput) has no price/GST snapshots, totals or invoice number."
      );
    }
    sale = fromQueue;
    source = "queue-payload";
  }
  return {
    html: adapter.buildHtml(sale, shop),
    text: adapter.buildText(sale, shop),
    sale,
    source,
    queuedClientUuid: queued.clientUuid,
    saleClientUuid: sale.clientUuid,
    matchesQueue: sale.clientUuid === queued.clientUuid,
    invoiceNumber: sale.invoiceNumber,
    saleId: sale.id,
  };
}

export interface PrintOfflineReceiptResult extends OpenPrintDocumentResult {
  receipt: OfflineReceipt;
}

/**
 * Build the synced-sale receipt and open it in the thermal print popup
 * (via `openPrintDocument`). Drawer kicking is not implied — see
 * `lib/print/drawer.ts` for what browser printing can and cannot do.
 */
export function printOfflineReceipt(
  queued: QueuedSale,
  serverSale: Sale | null,
  shop: PrintShopInfo,
  options: OpenPrintDocumentOptions & { adapter?: SyncedSaleReceiptAdapter } = {}
): PrintOfflineReceiptResult {
  const { adapter, ...documentOptions } = options;
  const receipt = buildOfflineReceipt(queued, serverSale, shop, adapter);
  const result = openPrintDocument(receipt.html, `Receipt ${receipt.invoiceNumber}`, {
    ...documentOptions,
    features: documentOptions.features ?? "width=420,height=640",
  });
  return { ...result, receipt };
}
