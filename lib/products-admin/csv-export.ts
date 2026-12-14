/**
 * CSV export for the products admin screen.
 *
 * Money columns (`price`, `mrp`) are written as rupees with two decimals
 * (e.g. 1250 paise -> "12.50") so the file opens cleanly in a spreadsheet;
 * internally every amount stays integer paise (1 rupee = 100 paise) and a
 * non-integer paise value throws instead of being silently rounded.
 *
 * Counter `Item` (lib/inventory/types.ts) has no separate selling-price
 * field - the counter charges MRP by default (lib/inventory/bridge.ts:
 * "Prices are NEVER bridged") - so when a row carries no explicit
 * `pricePaise` (storefront selling price, integer paise, types/index.ts
 * `Product.price`), `price` falls back to the MRP. Nothing is invented:
 * the fallback is the counter's actual charge.
 *
 * Escaping / formula-injection neutralisation is reused from
 * lib/reports/csv.ts (RFC-4180 quoting + apostrophe-prefixing string cells
 * that start with =, +, -, @, tab or CR).
 */

import type { Item, StockLevel } from "@/lib/inventory/types";
import { buildCsv, type CsvCell } from "@/lib/reports/csv";

export const PRODUCT_CSV_HEADERS = [
  "id",
  "sourceProductId",
  "name",
  "category",
  "price",
  "mrp",
  "stock",
  "barcodes",
  "image",
] as const;

export type ProductCsvHeader = (typeof PRODUCT_CSV_HEADERS)[number];

/** One export row. Money fields are integer paise. */
export interface ProductCsvRow {
  id: string;
  /** Storefront product id when the counter item is catalog-linked (sidecar / migration 202). */
  sourceProductId?: string | null;
  name: string;
  /** Display category name when known; falls back to categoryId. */
  category?: string | null;
  categoryId?: string | null;
  /** Selling price in paise. Defaults to mrpPaise for counter items (see header). */
  pricePaise?: number | null;
  /** Printed MRP in paise (integer). */
  mrpPaise: number;
  /** Available units (onHand - reserved). Null/undefined exports blank, never an invented 0. */
  stockAvailable?: number | null;
  barcodes?: readonly (string | { code: string })[];
  /** Local image path/URL from the catalog sidecar when known. */
  imagePath?: string | null;
}

function paiseToRupeesText(paise: number, field: string): string {
  if (!Number.isSafeInteger(paise) || paise < 0) {
    throw new RangeError(`${field} must be a non-negative integer number of paise, got ${paise}`);
  }
  return (paise / 100).toFixed(2);
}

function barcodeText(barcodes: ProductCsvRow["barcodes"]): string {
  if (!barcodes) return "";
  return barcodes
    .map((entry) => (typeof entry === "string" ? entry : entry.code))
    .map((code) => code.trim())
    .filter(Boolean)
    .join("; ");
}

/** Map one row to CSV cells in PRODUCT_CSV_HEADERS order. */
export function productToCsvRow(row: ProductCsvRow): CsvCell[] {
  const pricePaise = row.pricePaise ?? row.mrpPaise;
  return [
    row.id,
    row.sourceProductId ?? "",
    row.name,
    row.category?.trim() ? row.category : (row.categoryId ?? ""),
    paiseToRupeesText(pricePaise, "price"),
    paiseToRupeesText(row.mrpPaise, "mrp"),
    row.stockAvailable ?? "",
    barcodeText(row.barcodes),
    row.imagePath ?? "",
  ];
}

/** Build the full CSV document (header + rows, CRLF records). */
export function buildProductsCsv(rows: readonly ProductCsvRow[]): string {
  return buildCsv([
    [...PRODUCT_CSV_HEADERS],
    ...rows.map((row) => productToCsvRow(row)),
  ]);
}

/**
 * File name for a download, UTC-based: products-20261213-103045.csv.
 * `date` is injectable for tests.
 */
export function productsCsvFileName(date: Date = new Date()): string {
  const pad = (value: number, length = 2) => String(value).padStart(length, "0");
  const day = `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}`;
  const time = `${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}`;
  return `products-${day}-${time}.csv`;
}

/**
 * Counter items may carry catalog-sidecar extras at runtime (migration 202
 * added source_product_id; the frozen Item type does not declare them).
 * Read them structurally so the export stays honest when a repository
 * starts returning them, without widening the frozen type here.
 */
interface ItemCatalogExtras {
  sourceProductId?: string | null;
  imagePath?: string | null;
  imageUrl?: string | null;
}

export function csvRowFromItem(
  item: Item,
  stock?: Pick<StockLevel, "available"> | null,
  extras: { category?: string | null; pricePaise?: number | null } = {}
): ProductCsvRow {
  const runtime = item as Item & ItemCatalogExtras;
  return {
    id: item.id,
    sourceProductId: runtime.sourceProductId ?? null,
    name: item.name,
    category: extras.category ?? null,
    categoryId: item.categoryId,
    pricePaise: extras.pricePaise ?? null,
    mrpPaise: item.mrpPaise,
    stockAvailable: stock ? stock.available : null,
    barcodes: item.barcodes,
    imagePath: runtime.imagePath ?? runtime.imageUrl ?? null,
  };
}
