/**
 * Expiry report from `InventoryRepository.listBatches()`.
 *
 * Dates are calendar dates (`YYYY-MM-DD`) compared in UTC, so the result does
 * not depend on the machine timezone. Only batches with remaining stock are
 * included. A batch expiring today has `daysUntilExpiry = 0` and counts as
 * "expiring soon" (not yet expired). `expired` is every batch before `asOf`.
 */

import type { Batch, Paise } from "@/lib/inventory/types";

export interface ExpiryRow {
  batchId: string;
  itemId: string;
  batchNo: string;
  expiryDate: string;
  remainingQty: number;
  costPaise: Paise;
  /** remainingQty × costPaise (ex-tax). */
  valuePaise: Paise;
  /** Negative when expired, 0 when expiring today, positive otherwise. */
  daysUntilExpiry: number;
}

export interface ExpiryReport {
  asOf: string;
  withinDays: number;
  expired: ExpiryRow[];
  expiringSoon: ExpiryRow[];
}

export interface ExpiryOptions {
  /** IST calendar date to compare against (`YYYY-MM-DD`). */
  asOf: string;
  /** "Expiring soon" horizon in days, inclusive. Default 30. */
  withinDays?: number;
}

const DAY_MS = 86_400_000;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

function toUtcDay(date: string): number {
  const match = DATE_PATTERN.exec(date);
  if (!match) throw new RangeError(`Expected YYYY-MM-DD, got "${date}"`);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const ms = Date.UTC(year, month - 1, day);
  const probe = new Date(ms);
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) {
    throw new RangeError(`Invalid date "${date}"`);
  }
  return ms;
}

/** Batch rows grouped into expired / expiring within N days. */
export function expiryReport(
  batches: readonly Batch[],
  options: ExpiryOptions
): ExpiryReport {
  const withinDays = options.withinDays ?? 30;
  if (!Number.isInteger(withinDays) || withinDays < 0) {
    throw new RangeError(`withinDays must be a non-negative integer, got ${withinDays}`);
  }
  const asOfMs = toUtcDay(options.asOf);
  const rows = batches
    .filter((batch) => batch.remainingQty > 0)
    .map((batch): ExpiryRow => {
      const daysUntilExpiry = Math.round((toUtcDay(batch.expiryDate) - asOfMs) / DAY_MS);
      return {
        batchId: batch.id,
        itemId: batch.itemId,
        batchNo: batch.batchNo,
        expiryDate: batch.expiryDate,
        remainingQty: batch.remainingQty,
        costPaise: batch.costPaise,
        valuePaise: batch.remainingQty * batch.costPaise,
        daysUntilExpiry,
      };
    })
    .sort((a, b) => a.daysUntilExpiry - b.daysUntilExpiry || a.batchNo.localeCompare(b.batchNo));
  return {
    asOf: options.asOf,
    withinDays,
    expired: rows.filter((row) => row.daysUntilExpiry < 0),
    expiringSoon: rows.filter(
      (row) => row.daysUntilExpiry >= 0 && row.daysUntilExpiry <= withinDays
    ),
  };
}
