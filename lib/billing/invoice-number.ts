/**
 * Invoice numbering: continuous per financial year (April–March) and per
 * counter device prefix.
 *
 * Format: `<PREFIX>/<FY>/<SEQ padded to 4>` e.g. `C1/2026-27/0042`.
 * Sequence numbers are handed out in server-reserved blocks so an offline
 * counter can keep billing without ever reusing a number:
 *   - device asks the server for a block (allocate_invoice_block SQL / repo),
 *   - device consumes the block locally while offline,
 *   - when the block is exhausted (or 80% used) it reserves the next one.
 * Gaps are acceptable (a reserved number that was never used stays a gap);
 * duplicates are not. A finalized invoice is never renumbered or edited.
 */

export interface FinancialYear {
  /** e.g. "2026-27" */
  label: string;
  startDate: string; // YYYY-04-01
  endDate: string; // YYYY+1-03-31
}

/** Financial year containing the given date (local calendar date, Asia/Kolkata business rule). */
export function financialYearFor(date: Date): FinancialYear {
  const year = date.getFullYear();
  const month = date.getMonth(); // 0-based; April = 3
  const startYear = month >= 3 ? year : year - 1;
  const endYear = startYear + 1;
  return {
    label: `${startYear}-${String(endYear).slice(-2)}`,
    startDate: `${startYear}-04-01`,
    endDate: `${endYear}-03-31`,
  };
}

export function formatInvoiceNumber(prefix: string, fyLabel: string, seq: number): string {
  if (!/^[A-Z0-9]{1,8}$/.test(prefix)) {
    throw new RangeError(`Invoice prefix must be 1-8 uppercase alphanumerics, got "${prefix}"`);
  }
  if (!/^\d{4}-\d{2}$/.test(fyLabel)) {
    throw new RangeError(`Invalid financial year label "${fyLabel}"`);
  }
  if (!Number.isInteger(seq) || seq < 1 || seq > 9_999_999) {
    throw new RangeError(`Invalid invoice sequence ${seq}`);
  }
  return `${prefix}/${fyLabel}/${String(seq).padStart(4, "0")}`;
}

export function parseInvoiceNumber(value: string): { prefix: string; fyLabel: string; seq: number } {
  const match = /^([A-Z0-9]{1,8})\/(\d{4}-\d{2})\/(\d{4,7})$/.exec(value);
  if (!match) throw new RangeError(`Invalid invoice number "${value}"`);
  const [, prefix, fyLabel, seq] = match;
  if (!prefix || !fyLabel || !seq) throw new RangeError(`Invalid invoice number "${value}"`);
  return { prefix, fyLabel, seq: Number(seq) };
}

export interface InvoiceBlock {
  prefix: string;
  fyLabel: string;
  startSeq: number;
  endSeq: number;
  nextSeq: number;
}

/** Smallest block size that keeps an offline device billing for a day. */
export const DEFAULT_BLOCK_SIZE = 100;

/** Reserve the next sequence from a block, throwing when exhausted. */
export function takeNextSequence(block: InvoiceBlock): { seq: number; block: InvoiceBlock } {
  if (block.nextSeq > block.endSeq) {
    throw new RangeError(`Invoice block ${block.prefix}/${block.fyLabel} exhausted`);
  }
  return {
    seq: block.nextSeq,
    block: { ...block, nextSeq: block.nextSeq + 1 },
  };
}

/** True when the block is exhausted or low enough to reserve another. */
export function needsNewBlock(block: InvoiceBlock, thresholdRatio = 0.8): boolean {
  const size = block.endSeq - block.startSeq + 1;
  const used = block.nextSeq - block.startSeq;
  return block.nextSeq > block.endSeq || used / size >= thresholdRatio;
}
