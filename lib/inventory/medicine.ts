/**
 * Medicine-module helpers (MEDICINE_MODULE, default OFF).
 *
 * Batches / expiry / FEFO are only active when the operator turns the flag on
 * after a registered pharmacist and a chartered accountant approve the rules.
 * Everything here is pure except `assertMedicineModuleEnabled`, which reads
 * the flag at call time (same contract as lib/inventory/flags.ts).
 */

import { flags } from "./flags";
import { daysToExpiry, planFefo } from "./ledger";
import { InventoryError, type Batch, type Paise } from "./types";

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const MAX_BATCH_QTY = 1_000_000;
const MAX_BATCH_NO_LENGTH = 80;

/** True for a real calendar date written as YYYY-MM-DD (rejects 2026-02-30). */
export function isValidDateOnly(value: string): boolean {
  const match = DATE_PATTERN.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const probe = new Date(Date.UTC(year, month - 1, day));
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  );
}

/** Today as YYYY-MM-DD (UTC; batch dates are calendar dates, not instants). */
export function todayDateOnly(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/**
 * Hard gate: throws unless MEDICINE_MODULE=true. Call this from every code
 * path that dispenses or registers medicine, in addition to the route flag
 * check, so a flag flip mid-request still fails closed.
 */
export function assertMedicineModuleEnabled(): void {
  if (!flags.medicineModule) {
    throw new InventoryError(
      "VALIDATION_ERROR",
      404,
      "Medicine module is disabled. Set MEDICINE_MODULE=true only after pharmacist and CA approval."
    );
  }
}

/* ----------------------------- Batch validation ----------------------------- */

export interface BatchInput {
  batchNo: string;
  /** YYYY-MM-DD */
  expiryDate: string;
  quantity: number;
  costPaise?: number;
}

export interface BatchValidationOptions {
  /** YYYY-MM-DD to compare expiry against. Default: today (UTC). */
  today?: string;
  /** Explicit override for receiving already-expired stock (quarantine/damage intake). */
  allowExpired?: boolean;
}

export interface ValidatedBatchInput {
  batchNo: string;
  expiryDate: string;
  quantity: number;
  costPaise: number | null;
}

/**
 * Validates a batch at the receiving boundary. Expiry must be a real
 * YYYY-MM-DD date and not in the past unless `allowExpired` is explicit;
 * batch number is required and quantity must be a positive integer.
 */
export function validateBatchInput(
  input: BatchInput,
  options: BatchValidationOptions = {}
): ValidatedBatchInput {
  const batchNo = typeof input.batchNo === "string" ? input.batchNo.trim() : "";
  if (!batchNo) {
    throw new InventoryError("VALIDATION_ERROR", 400, "Batch number is required.");
  }
  if (batchNo.length > MAX_BATCH_NO_LENGTH) {
    throw new InventoryError(
      "VALIDATION_ERROR",
      400,
      `Batch number must be at most ${MAX_BATCH_NO_LENGTH} characters.`
    );
  }

  if (typeof input.expiryDate !== "string" || !isValidDateOnly(input.expiryDate)) {
    throw new InventoryError(
      "VALIDATION_ERROR",
      400,
      "Expiry date must be a real date in YYYY-MM-DD format."
    );
  }
  const today = options.today ?? todayDateOnly();
  if (!isValidDateOnly(today)) {
    throw new RangeError(`Invalid reference date "${today}"`);
  }
  if (!options.allowExpired && input.expiryDate < today) {
    throw new InventoryError(
      "VALIDATION_ERROR",
      400,
      `Batch expiry ${input.expiryDate} is in the past. Receiving expired stock needs an explicit override.`
    );
  }

  if (!Number.isInteger(input.quantity) || input.quantity <= 0) {
    throw new InventoryError("INVALID_QUANTITY", 400, "Batch quantity must be a positive integer.");
  }
  if (input.quantity > MAX_BATCH_QTY) {
    throw new InventoryError(
      "INVALID_QUANTITY",
      400,
      `Batch quantity must be at most ${MAX_BATCH_QTY}.`
    );
  }

  let costPaise: number | null = null;
  if (input.costPaise !== undefined) {
    if (!Number.isSafeInteger(input.costPaise) || input.costPaise < 0) {
      throw new InventoryError(
        "INVALID_PRICE",
        400,
        "Batch cost must be a non-negative integer number of paise."
      );
    }
    costPaise = input.costPaise;
  }

  return { batchNo, expiryDate: input.expiryDate, quantity: input.quantity, costPaise };
}

/* -------------------------- Near-expiry classification -------------------------- */

export type ExpiryStatus = "expired" | "expiring" | "ok";

export interface ExpiryClassificationOptions {
  /** YYYY-MM-DD reference date. Default: today (UTC). */
  asOf?: string;
  /** "Expiring soon" horizon in days, inclusive. Default 90. */
  withinDays?: number;
  /** Include batches with no remaining stock. Default false. */
  includeEmpty?: boolean;
  /** Optional item id → name lookup for display rows. */
  itemNames?: ReadonlyMap<string, string>;
}

export interface BatchExpiryRow {
  batchId: string;
  itemId: string;
  itemName: string | null;
  batchNo: string;
  expiryDate: string;
  remainingQty: number;
  costPaise: Paise;
  /** Negative when expired, 0 when expiring today, positive otherwise. */
  daysToExpiry: number;
  status: ExpiryStatus;
}

export interface ExpiryClassification {
  asOf: string;
  withinDays: number;
  expired: BatchExpiryRow[];
  expiringSoon: BatchExpiryRow[];
  ok: BatchExpiryRow[];
  counts: {
    expired: number;
    expiringSoon: number;
    ok: number;
    total: number;
  };
}

/**
 * Splits batches into expired / expiring within N days / ok. A batch expiring
 * today counts as "expiring", not "expired". Sorted by days-to-expiry so the
 * nearest-expiry batch is first in each group.
 */
export function classifyBatchesByExpiry(
  batches: readonly Batch[],
  options: ExpiryClassificationOptions = {}
): ExpiryClassification {
  const asOf = options.asOf ?? todayDateOnly();
  if (!isValidDateOnly(asOf)) {
    throw new RangeError(`Expected asOf as YYYY-MM-DD, got "${asOf}"`);
  }
  const withinDays = options.withinDays ?? 90;
  if (!Number.isInteger(withinDays) || withinDays < 0) {
    throw new RangeError(`withinDays must be a non-negative integer, got ${withinDays}`);
  }

  const rows = batches
    .filter((batch) => options.includeEmpty === true || batch.remainingQty > 0)
    .map((batch): BatchExpiryRow => {
      const days = daysToExpiry(batch.expiryDate, asOf);
      const status: ExpiryStatus = days < 0 ? "expired" : days <= withinDays ? "expiring" : "ok";
      return {
        batchId: batch.id,
        itemId: batch.itemId,
        itemName: options.itemNames?.get(batch.itemId) ?? null,
        batchNo: batch.batchNo,
        expiryDate: batch.expiryDate,
        remainingQty: batch.remainingQty,
        costPaise: batch.costPaise,
        daysToExpiry: days,
        status,
      };
    })
    .sort(
      (a, b) =>
        a.daysToExpiry - b.daysToExpiry ||
        a.batchNo.localeCompare(b.batchNo) ||
        a.itemId.localeCompare(b.itemId)
    );

  const expired = rows.filter((row) => row.status === "expired");
  const expiringSoon = rows.filter((row) => row.status === "expiring");
  const ok = rows.filter((row) => row.status === "ok");
  return {
    asOf,
    withinDays,
    expired,
    expiringSoon,
    ok,
    counts: {
      expired: expired.length,
      expiringSoon: expiringSoon.length,
      ok: ok.length,
      total: rows.length,
    },
  };
}

/* -------------------------------- FEFO preview -------------------------------- */

export interface FefoPreviewRow {
  batchId: string;
  batchNo: string;
  expiryDate: string;
  quantity: number;
}

/**
 * First-expiry-first-out allocation preview for a quantity: which batch (and
 * how many units) would be billed. Expired batches are never picked. Throws
 * when unexpired batch stock cannot cover the quantity.
 */
export function previewFefo(
  batches: readonly Batch[],
  itemId: string,
  quantity: number,
  options: { today?: string } = {}
): FefoPreviewRow[] {
  const today = options.today ?? todayDateOnly();
  const plan = planFefo(batches, itemId, quantity, today);
  return plan.map((part) => {
    const batch = batches.find((candidate) => candidate.id === part.batchId);
    return {
      batchId: part.batchId,
      batchNo: batch?.batchNo ?? "",
      expiryDate: batch?.expiryDate ?? "",
      quantity: part.quantity,
    };
  });
}
