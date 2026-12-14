/**
 * Missing-tax-data quality report: items that cannot be billed/filed
 * confidently because their tax master data is absent or still a placeholder.
 *
 * NEVER-INVENT RULE: this report only *detects and lists* gaps. It never
 * guesses a GST rate, HSN or cost, and it never mutates its input. A missing
 * rate must be filled in by the owner/CA in the item master.
 *
 * DETECTION RULES (an item is listed once if ANY rule fires; every fired
 * issue is listed on its row):
 * 1. `needs_tax_review` — the catalogue sidecar flags the item
 *    (`CatalogSidecarEntry.needsTaxReview`, lib/inventory/catalog-sync.ts),
 *    or the item object itself carries a runtime `needsTaxReview: true`.
 *    This is the authoritative "imported, not yet reviewed" signal.
 * 2. `missing_hsn` — `hsn` is null/undefined at runtime, not a string, or
 *    empty/whitespace-only. Catalogue-imported items carry `hsn: ""`.
 * 3. `missing_gst_rate` — `gstRateBps` is null/undefined at runtime. The
 *    frozen `Item` type is non-nullable, so this only fires for unvalidated
 *    runtime data (Postgres rows, sidecar/catalogue shapes), never for a
 *    well-typed `Item`.
 * 4. `missing_cost` — `costPaise` is null/undefined at runtime (same caveat
 *    as rule 3).
 * 5. `zero_tax_and_cost_placeholder` — `gstRateBps === 0 AND costPaise === 0`.
 *    Catalogue sync stores exactly these placeholders in the repository
 *    because the frozen fields are non-nullable (D-011). A genuine exempt
 *    (0%) item WITH a recorded cost and HSN is NOT flagged by this rule; a
 *    0%/zero-cost item is flagged for review precisely because a real 0%
 *    rate and a never-filled placeholder look identical in the frozen type.
 */

import type { Item, Paise } from "@/lib/inventory/types";
import { buildCsv, type CsvCell } from "./csv";

export type TaxDataIssue =
  | "needs_tax_review"
  | "missing_hsn"
  | "missing_gst_rate"
  | "missing_cost"
  | "zero_tax_and_cost_placeholder";

export interface MissingTaxDataRow {
  itemId: string;
  name: string;
  /** Empty string when the HSN is missing (never invented). */
  hsn: string;
  /** Null when the runtime value is absent (see rule 3). */
  gstRateBps: number | null;
  /** Null when the runtime value is absent (see rule 4). */
  costPaise: Paise | null;
  mrpPaise: Paise;
  isActive: boolean;
  /** Every detection rule that fired for this item. */
  issues: TaxDataIssue[];
  /** True when rule 1 (sidecar / item flag) fired. */
  needsTaxReview: boolean;
}

export interface TaxDataQualityReport {
  title: string;
  items: MissingTaxDataRow[];
  totalItems: number;
  flaggedCount: number;
  /** Items considered minus flagged. */
  completeCount: number;
  byIssue: Record<TaxDataIssue, number>;
}

/**
 * Catalogue sidecar shapes accepted for rule 1:
 * - `CatalogSidecar` (Record<sourceProductId, CatalogSidecarEntry>) — the
 *   persisted sync state; matched by the entry's `itemId`.
 * - A Map or Record keyed by itemId: `itemId -> boolean` or
 *   `itemId -> { needsTaxReview }`.
 * - An array of `{ itemId, needsTaxReview }` entries.
 */
export type TaxSidecarInput =
  | ReadonlyMap<string, boolean | { needsTaxReview?: boolean }>
  | Readonly<
      Record<
        string,
        boolean | { itemId?: string; needsTaxReview?: boolean; [key: string]: unknown }
      >
    >
  | readonly { itemId: string; needsTaxReview?: boolean }[];

export interface TaxDataQualityOptions {
  sidecar?: TaxSidecarInput;
  /** Default false: inactive items are audited too (they may be reactivated). */
  activeOnly?: boolean;
}

export const TAX_DATA_QUALITY_TITLE = "Missing tax data — for accountant review";

function sidecarFlags(sidecar: TaxSidecarInput | undefined): Map<string, boolean> {
  const flags = new Map<string, boolean>();
  if (!sidecar) return flags;
  const put = (itemId: string | undefined, needs: boolean | undefined): void => {
    if (itemId && needs === true) flags.set(itemId, true);
  };
  if (Array.isArray(sidecar)) {
    for (const entry of sidecar) put(entry.itemId, entry.needsTaxReview);
    return flags;
  }
  if (sidecar instanceof Map) {
    for (const [itemId, value] of sidecar) {
      put(itemId, typeof value === "boolean" ? value : value?.needsTaxReview);
    }
    return flags;
  }
  for (const [key, value] of Object.entries(sidecar)) {
    if (typeof value === "boolean") put(key, value);
    else put(value?.itemId ?? key, value?.needsTaxReview);
  }
  return flags;
}

const EMPTY_BY_ISSUE: Record<TaxDataIssue, number> = {
  needs_tax_review: 0,
  missing_hsn: 0,
  missing_gst_rate: 0,
  missing_cost: 0,
  zero_tax_and_cost_placeholder: 0,
};

/** List items whose tax master data is missing or still a placeholder. Pure; never mutates. */
export function itemsMissingTaxData(
  items: readonly Item[],
  options: TaxDataQualityOptions = {}
): TaxDataQualityReport {
  const flagged = sidecarFlags(options.sidecar);
  const considered = options.activeOnly ? items.filter((item) => item.isActive) : [...items];
  const rows: MissingTaxDataRow[] = [];

  for (const item of considered) {
    // Runtime reads: the frozen type promises numbers/strings, but rows that
    // arrive from Postgres/sidecar shapes may carry nulls. Read as unknown so
    // the checks do not lie about what is actually there.
    const hsnRaw: unknown = item.hsn;
    const gstRaw: unknown = item.gstRateBps;
    const costRaw: unknown = item.costPaise;
    const itemFlagged = (item as Item & { needsTaxReview?: unknown }).needsTaxReview === true;
    const sidecarFlagged = flagged.get(item.id) === true;

    const issues: TaxDataIssue[] = [];
    if (sidecarFlagged || itemFlagged) issues.push("needs_tax_review");
    if (typeof hsnRaw !== "string" || hsnRaw.trim() === "") issues.push("missing_hsn");
    if (gstRaw === null || gstRaw === undefined) issues.push("missing_gst_rate");
    if (costRaw === null || costRaw === undefined) issues.push("missing_cost");
    if (gstRaw === 0 && costRaw === 0) issues.push("zero_tax_and_cost_placeholder");
    if (issues.length === 0) continue;

    rows.push({
      itemId: item.id,
      name: item.name,
      hsn: typeof hsnRaw === "string" ? hsnRaw : "",
      gstRateBps: typeof gstRaw === "number" ? gstRaw : null,
      costPaise: typeof costRaw === "number" ? costRaw : null,
      mrpPaise: item.mrpPaise,
      isActive: item.isActive,
      issues,
      needsTaxReview: sidecarFlagged || itemFlagged,
    });
  }

  rows.sort((a, b) => a.name.localeCompare(b.name) || a.itemId.localeCompare(b.itemId));
  const byIssue: Record<TaxDataIssue, number> = { ...EMPTY_BY_ISSUE };
  for (const row of rows) {
    for (const issue of row.issues) byIssue[issue] += 1;
  }
  return {
    title: TAX_DATA_QUALITY_TITLE,
    items: rows,
    totalItems: considered.length,
    flaggedCount: rows.length,
    completeCount: considered.length - rows.length,
    byIssue,
  };
}

/** Integer paise to a plain rupee decimal string without floating point. */
function paiseToRupees(paise: Paise): string {
  if (!Number.isSafeInteger(paise)) throw new RangeError(`Not integer paise: ${paise}`);
  const sign = paise < 0 ? "-" : "";
  const abs = Math.abs(paise);
  return `${sign}${Math.trunc(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

function gstPercentLabel(rateBps: number): string {
  const percent = rateBps / 100;
  return Number.isInteger(percent) ? String(percent) : percent.toFixed(2).replace(/0+$/, "");
}

const ISSUE_LABELS: Record<TaxDataIssue, string> = {
  needs_tax_review: "needs tax review (catalogue sidecar)",
  missing_hsn: "missing HSN",
  missing_gst_rate: "missing GST rate",
  missing_cost: "missing cost",
  zero_tax_and_cost_placeholder: "0% GST + zero cost placeholder",
};

/**
 * RFC-4180 CSV of the flagged items (CRLF, rupee amounts), following the
 * header-first convention of `gstSummaryCsv`. The "for accountant review"
 * label travels in `report.title`, not in a comment row.
 */
export function missingTaxDataCsv(report: TaxDataQualityReport): string {
  const rows: CsvCell[][] = [
    ["Item", "Item id", "HSN", "GST rate %", "Cost (INR)", "MRP (INR)", "Active", "Issues"],
  ];
  for (const row of report.items) {
    rows.push([
      row.name,
      row.itemId,
      row.hsn,
      row.gstRateBps === null ? "" : gstPercentLabel(row.gstRateBps),
      row.costPaise === null ? "" : paiseToRupees(row.costPaise),
      paiseToRupees(row.mrpPaise),
      row.isActive ? "yes" : "no",
      row.issues.map((issue) => ISSUE_LABELS[issue]).join("; "),
    ]);
  }
  return buildCsv(rows);
}
