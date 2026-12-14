/**
 * Supplier item-list import (CSV).
 *
 * Expected header (case-insensitive, order free):
 *   barcode,name,mrp,gst,hsn
 * Extra columns are ignored. Accepted value shapes:
 *   mrp: "12.50", "₹12.50", "1,234.5"
 *   gst: "5", "5%", "12.0" (Indian slabs 0 / 0.25 / 3 / 5 / 12 / 18 / 28 only)
 *   hsn: 4-8 digits
 *
 * Parsing is pure: it returns a preview with per-line errors and never writes.
 * Applying is explicit (`applyImport`) and only creates/updates items; it never
 * deletes anything.
 */

import { rupeesToPaise } from "@/lib/billing/money";
import type { InventoryRepository } from "./repository";
import type { Item } from "./types";

export interface ImportRow {
  line: number;
  barcode: string;
  name: string;
  mrpPaise: number;
  gstRateBps: number;
  hsn: string;
}

export interface ImportIssue {
  line: number;
  field: string;
  message: string;
  raw?: string;
}

export interface ImportPreview {
  rows: ImportRow[];
  issues: ImportIssue[];
  header: string[];
  totalDataLines: number;
}

const ALLOWED_GST_BPS = new Set([0, 25, 300, 500, 1200, 1800, 2800]);
const COLUMN_ALIASES: Record<string, string> = {
  barcode: "barcode",
  "bar code": "barcode",
  ean: "barcode",
  name: "name",
  "item name": "name",
  product: "name",
  mrp: "mrp",
  price: "mrp",
  gst: "gst",
  "gst rate": "gst",
  "gst%": "gst",
  hsn: "hsn",
  "hsn code": "hsn",
};

/** Minimal RFC-4180 CSV parser (quotes, escaped quotes, CRLF/LF, BOM). */
export function parseCsv(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && clean[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      if (row.some((cell) => cell.trim() !== "")) rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  row.push(field);
  if (row.some((cell) => cell.trim() !== "")) rows.push(row);
  return rows;
}

function parseMrp(raw: string): number | null {
  const cleaned = raw.replace(/[₹,\s]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const paise = rupeesToPaise(Number(cleaned));
  if (!Number.isSafeInteger(paise) || paise <= 0 || paise > 10_000_000) return null;
  return paise;
}

function parseGst(raw: string): number | null {
  const cleaned = raw.replace(/[%\s]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const bps = Math.round(Number(cleaned) * 100);
  return ALLOWED_GST_BPS.has(bps) ? bps : null;
}

export function parseItemCsv(text: string): ImportPreview {
  const table = parseCsv(text);
  const issues: ImportIssue[] = [];
  if (table.length === 0) {
    return { rows: [], issues: [{ line: 0, field: "file", message: "File is empty." }], header: [], totalDataLines: 0 };
  }

  const header = (table[0] ?? []).map((h) => h.trim().toLowerCase());
  const index: Partial<Record<"barcode" | "name" | "mrp" | "gst" | "hsn", number>> = {};
  header.forEach((h, i) => {
    const mapped = COLUMN_ALIASES[h];
    if (mapped && index[mapped as keyof typeof index] === undefined) {
      index[mapped as keyof typeof index] = i;
    }
  });
  for (const required of ["barcode", "name", "mrp", "gst", "hsn"] as const) {
    if (index[required] === undefined) {
      issues.push({ line: 1, field: required, message: `Missing required column "${required}".` });
    }
  }
  if (issues.length > 0) return { rows: [], issues, header, totalDataLines: table.length - 1 };

  const rows: ImportRow[] = [];
  const seenBarcodes = new Map<string, number>();

  for (let r = 1; r < table.length; r++) {
    const cells = table[r] ?? [];
    const line = r + 1; // 1-based file line (header is line 1)
    const get = (key: keyof typeof index) => (cells[index[key]!] ?? "").trim();

    const barcode = get("barcode").replace(/[\s-]/g, "");
    const name = get("name").replace(/\s+/g, " ");
    const mrpRaw = get("mrp");
    const gstRaw = get("gst");
    const hsn = get("hsn").replace(/\s/g, "");

    let rowOk = true;
    if (!/^[0-9A-Za-z]{4,40}$/.test(barcode)) {
      issues.push({ line, field: "barcode", message: "Barcode must be 4-40 letters/digits.", raw: barcode });
      rowOk = false;
    } else if (seenBarcodes.has(barcode)) {
      issues.push({
        line,
        field: "barcode",
        message: `Duplicate barcode (already on line ${seenBarcodes.get(barcode)}).`,
        raw: barcode,
      });
      rowOk = false;
    }
    if (!name || name.length > 120) {
      issues.push({ line, field: "name", message: "Name is required (max 120 chars).", raw: name });
      rowOk = false;
    }
    const mrpPaise = parseMrp(mrpRaw);
    if (mrpPaise === null) {
      issues.push({
        line,
        field: "mrp",
        message: "MRP must be a positive amount ≤ ₹1,00,000 with up to 2 decimals.",
        raw: mrpRaw,
      });
      rowOk = false;
    }
    const gstRateBps = parseGst(gstRaw);
    if (gstRateBps === null) {
      issues.push({
        line,
        field: "gst",
        message: "GST must be one of 0, 0.25, 3, 5, 12, 18, 28.",
        raw: gstRaw,
      });
      rowOk = false;
    }
    if (!/^\d{4,8}$/.test(hsn)) {
      issues.push({ line, field: "hsn", message: "HSN must be 4-8 digits.", raw: hsn });
      rowOk = false;
    }

    if (rowOk && mrpPaise !== null && gstRateBps !== null) {
      seenBarcodes.set(barcode, line);
      rows.push({ line, barcode, name, mrpPaise, gstRateBps, hsn });
    }
  }

  return { rows, issues, header, totalDataLines: table.length - 1 };
}

export interface ImportDiff {
  toCreate: ImportRow[];
  toUpdate: Array<ImportRow & { existing: Item }>;
  unchanged: ImportRow[];
}

/** Compare a preview with the items already in the repository (read-only). */
export function diffImport(preview: ImportPreview, existing: Item[]): ImportDiff {
  const byBarcode = new Map<string, Item>();
  for (const item of existing) {
    for (const b of item.barcodes) byBarcode.set(b.code.toUpperCase(), item);
  }
  const diff: ImportDiff = { toCreate: [], toUpdate: [], unchanged: [] };
  for (const row of preview.rows) {
    const match = byBarcode.get(row.barcode);
    if (!match) {
      diff.toCreate.push(row);
    } else if (
      match.name !== row.name ||
      match.mrpPaise !== row.mrpPaise ||
      match.gstRateBps !== row.gstRateBps ||
      match.hsn !== row.hsn
    ) {
      diff.toUpdate.push({ ...row, existing: match });
    } else {
      diff.unchanged.push(row);
    }
  }
  return diff;
}

export interface ImportApplyResult {
  created: number;
  updated: number;
  unchanged: number;
  issues: ImportIssue[];
}

/**
 * Apply a preview. Creates new items (stock 0, cost 0, reorder level default)
 * and updates only name/MRP/GST/HSN on existing ones. Stock, prices of the
 * ledger and barcodes of existing items are never touched.
 */
export async function applyImport(
  repo: InventoryRepository,
  preview: ImportPreview,
  options: { defaultReorderLevel?: number } = {}
): Promise<ImportApplyResult> {
  if (preview.issues.length > 0) {
    throw new Error(
      `Refusing to import with ${preview.issues.length} issue(s). Fix the file and run the dry-run again.`
    );
  }
  const diff = diffImport(preview, await repo.listItems());
  let created = 0;
  let updated = 0;

  for (const row of diff.toCreate) {
    await repo.saveItem({
      name: row.name,
      categoryId: null,
      hsn: row.hsn,
      gstRateBps: row.gstRateBps,
      mrpPaise: row.mrpPaise,
      costPaise: 0, // CSV has no cost column: 0 = not recorded (flagged by tax-quality)
      supplierId: null,
      reorderLevel: options.defaultReorderLevel ?? 0, // never invented unless caller passes one
      shelfLifeDays: null,
      isActive: true,
      isPrescriptionRequired: false,
      barcodes: [{ code: row.barcode }],
    });
    created++;
  }

  for (const row of diff.toUpdate) {
    const existing = row.existing;
    await repo.saveItem({
      ...existing,
      name: row.name,
      mrpPaise: row.mrpPaise,
      gstRateBps: row.gstRateBps,
      hsn: row.hsn,
    });
    updated++;
  }

  return { created, updated, unchanged: diff.unchanged.length, issues: preview.issues };
}
