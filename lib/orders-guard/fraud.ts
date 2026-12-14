/**
 * Fake-order heuristics (A6 orders guard).
 *
 * Pure functions over plain order-history data. The guard NEVER auto-rejects
 * and NEVER auto-approves a medicine order: its only output is a set of
 * flags plus `holdForReview`, so the owner can look first. There is no
 * reject/decision field by design — a caller cannot accidentally turn a
 * flag into an automatic refusal without writing new code (and a new test).
 *
 * Thresholds are exported constants so the owner/lead can tune them in one
 * place. All windows are rolling windows ending at `now` (or at the
 * candidate's own `createdAt` for the per-day rule, so a back-dated test
 * fixture behaves the same as a live order).
 *
 * Money is integer paise throughout, matching the rest of the project.
 */

import { normalisePhone } from "@/lib/domain/referrals";

/** Hard policy: flags hold an order for owner review, nothing more. */
export const FRAUD_GUARD_POLICY = "hold_for_review_only" as const;

/** >= this many cancelled/rejected orders for one phone inside the window. */
export const REPEAT_CANCELLATION_THRESHOLD = 3;
/** Rolling window for the repeat-cancellation rule: 30 days. */
export const REPEAT_CANCELLATION_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

/** A single cart line at or over this quantity is unusual for a hostel order. */
export const LARGE_SINGLE_ITEM_QTY_THRESHOLD = 20;

/**
 * Order-value spike: candidate total strictly greater than this multiple of
 * the median total of the phone's previous (non-cancelled) orders. Requires
 * at least ORDER_VALUE_SPIKE_MIN_HISTORY previous orders so a first order
 * can never spike against an empty/short history.
 */
export const ORDER_VALUE_SPIKE_MULTIPLIER = 5;
export const ORDER_VALUE_SPIKE_MIN_HISTORY = 3;

/**
 * Repeated orders per rolling 24h, candidate included: e.g. 4 previous
 * orders in the last day for the same phone + this candidate = 5 -> flag.
 * (Separately, checkout already caps open orders per phone; this rule is
 * about total placement volume, delivered or not.)
 */
export const REPEATED_ORDERS_PER_WINDOW_THRESHOLD = 5;
export const REPEATED_ORDERS_WINDOW_MS = 24 * 60 * 60 * 1000;

export type FraudFlagCode =
  | "repeat_cancellations"
  | "large_single_item_quantity"
  | "order_value_spike"
  | "repeated_orders_per_day";

export interface FraudFlag {
  code: FraudFlagCode;
  detail: string;
}

/**
 * The only result shape. Deliberately has no `rejected`/`decision` member:
 * `holdForReview` is the strongest thing this module can say.
 */
export interface FraudAssessment {
  flags: FraudFlag[];
  holdForReview: boolean;
}

export interface GuardOrderItemLike {
  productId?: string;
  name?: string;
  qty: number;
  /** line total in paise, when the caller has it */
  lineTotal?: number;
}

/** Minimal order shape the heuristics need. The real `Order` satisfies it. */
export interface GuardOrderLike {
  id?: string;
  customerPhone: string;
  /** OrderStatus values ("placed", "cancelled", ...); kept a string here. */
  status: string;
  createdAt: string;
  cancelledAt?: string | null;
  /** order total in paise */
  total?: number;
  items?: readonly GuardOrderItemLike[];
}

export interface FraudAssessmentOptions {
  now?: Date | string | number;
  repeatCancellationThreshold?: number;
  repeatCancellationWindowMs?: number;
  largeSingleItemQtyThreshold?: number;
  orderValueSpikeMultiplier?: number;
  orderValueSpikeMinHistory?: number;
  repeatedOrdersPerWindowThreshold?: number;
  repeatedOrdersWindowMs?: number;
}

/** Digits-only 10-digit phone key, or "" when the number is not usable. */
export function guardPhoneKey(phone: string): string {
  if (typeof phone !== "string") return "";
  const normalised = normalisePhone(phone);
  return normalised.length === 10 ? normalised : "";
}

function parseTimeMs(value: string | null | undefined): number | null {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

function toNowMs(now: Date | string | number | undefined): number {
  if (now instanceof Date) return now.getTime();
  if (typeof now === "string" || typeof now === "number") {
    const ms = typeof now === "string" ? Date.parse(now) : now;
    if (Number.isFinite(ms)) return ms;
  }
  return Date.now();
}

/**
 * Cancelled orders are the headline case; `rejected` orders carry a
 * `cancelledAt` timestamp in the real flow (see timestampFieldFor in
 * lib/domain/order-state.ts), so both count as repeat cancellations.
 */
function isCancelledLike(status: string): boolean {
  return status === "cancelled" || status === "rejected";
}

function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid] ?? null;
  const lower = sorted[mid - 1];
  const upper = sorted[mid];
  if (lower === undefined || upper === undefined) return null;
  return (lower + upper) / 2;
}

/**
 * Map a real storefront `Order` (or any object with those fields) onto the
 * guard input shape. Exists so the lead's wiring in lib/services/orders.ts
 * does not need to hand-build history entries.
 */
export function toGuardHistoryEntry(order: {
  id: string;
  customerPhone: string;
  status: string;
  createdAt: string;
  cancelledAt?: string | null;
  total: number;
  items: readonly { productId: string; name: string; qty: number; lineTotal: number }[];
}): GuardOrderLike {
  return {
    id: order.id,
    customerPhone: order.customerPhone,
    status: order.status,
    createdAt: order.createdAt,
    cancelledAt: order.cancelledAt ?? null,
    total: order.total,
    items: order.items.map((item) => ({
      productId: item.productId,
      name: item.name,
      qty: item.qty,
      lineTotal: item.lineTotal,
    })),
  };
}

/**
 * Assess one candidate order against the same phone's history.
 *
 * `history` is the phone's previous orders (any order list works: entries
 * for other phones, and an entry with the candidate's own id, are ignored).
 * The candidate itself is counted by the repeated-orders rule.
 *
 * Flags are advisory: callers must not reject or auto-approve on them.
 */
export function assessOrderForFraud(
  candidate: GuardOrderLike,
  history: readonly GuardOrderLike[],
  options: FraudAssessmentOptions = {},
): FraudAssessment {
  const flags: FraudFlag[] = [];
  const nowMs = toNowMs(options.now);
  const repeatThreshold = options.repeatCancellationThreshold ?? REPEAT_CANCELLATION_THRESHOLD;
  const repeatWindowMs = options.repeatCancellationWindowMs ?? REPEAT_CANCELLATION_WINDOW_MS;
  const qtyThreshold = options.largeSingleItemQtyThreshold ?? LARGE_SINGLE_ITEM_QTY_THRESHOLD;
  const spikeMultiplier = options.orderValueSpikeMultiplier ?? ORDER_VALUE_SPIKE_MULTIPLIER;
  const spikeMinHistory = options.orderValueSpikeMinHistory ?? ORDER_VALUE_SPIKE_MIN_HISTORY;
  const repeatedThreshold =
    options.repeatedOrdersPerWindowThreshold ?? REPEATED_ORDERS_PER_WINDOW_THRESHOLD;
  const repeatedWindowMs = options.repeatedOrdersWindowMs ?? REPEATED_ORDERS_WINDOW_MS;

  // Unusual quantities: a property of the candidate cart alone, so it does
  // not need a usable phone number.
  for (const item of candidate.items ?? []) {
    if (Number.isFinite(item.qty) && item.qty >= qtyThreshold) {
      const label = item.name?.trim() || item.productId?.trim() || "An item";
      flags.push({
        code: "large_single_item_quantity",
        detail: `${label} quantity ${item.qty} is at or over the ${qtyThreshold} single-item review threshold.`,
      });
    }
  }

  const candidatePhone = guardPhoneKey(candidate.customerPhone);
  if (candidatePhone) {
    const prior = history.filter(
      (entry) => !candidate.id || entry.id !== candidate.id,
    );
    const samePhone = prior.filter(
      (entry) => guardPhoneKey(entry.customerPhone) === candidatePhone,
    );

    // Repeat cancellations: >= threshold cancelled/rejected orders for this
    // phone whose cancellation time falls in [now - window, now].
    const cancelWindowStart = nowMs - repeatWindowMs;
    let cancellations = 0;
    for (const entry of samePhone) {
      if (!isCancelledLike(entry.status)) continue;
      const at = parseTimeMs(entry.cancelledAt) ?? parseTimeMs(entry.createdAt);
      if (at === null) continue;
      if (at >= cancelWindowStart && at <= nowMs) cancellations += 1;
    }
    if (cancellations >= repeatThreshold) {
      const days = Math.max(1, Math.round(repeatWindowMs / (24 * 60 * 60 * 1000)));
      flags.push({
        code: "repeat_cancellations",
        detail: `${cancellations} cancelled/rejected orders in the last ${days} days for this number (review threshold ${repeatThreshold}).`,
      });
    }

    // Repeated orders per rolling window: previous orders in
    // [candidateCreatedAt - window, candidateCreatedAt] plus the candidate.
    const candidateCreatedMs = parseTimeMs(candidate.createdAt) ?? nowMs;
    const repeatedWindowStart = candidateCreatedMs - repeatedWindowMs;
    let priorInWindow = 0;
    for (const entry of samePhone) {
      const at = parseTimeMs(entry.createdAt);
      if (at === null) continue;
      if (at >= repeatedWindowStart && at <= candidateCreatedMs) priorInWindow += 1;
    }
    const inWindow = priorInWindow + 1;
    if (inWindow >= repeatedThreshold) {
      flags.push({
        code: "repeated_orders_per_day",
        detail: `${inWindow} orders in 24 hours for this number including this one (review threshold ${repeatedThreshold}).`,
      });
    }

    // Order-value spike vs this phone's own previous spend (median of
    // non-cancelled orders with a positive total).
    const candidateTotal = candidate.total;
    if (typeof candidateTotal === "number" && Number.isFinite(candidateTotal) && candidateTotal > 0) {
      const priorTotals = samePhone
        .filter((entry) => !isCancelledLike(entry.status))
        .map((entry) => entry.total)
        .filter(
          (total): total is number =>
            typeof total === "number" && Number.isFinite(total) && total > 0,
        );
      if (priorTotals.length >= spikeMinHistory) {
        const baseline = median(priorTotals);
        if (baseline !== null && baseline > 0 && candidateTotal > spikeMultiplier * baseline) {
          flags.push({
            code: "order_value_spike",
            detail: `Order total ${candidateTotal} paise is more than ${spikeMultiplier}x the ${baseline} paise median of ${priorTotals.length} previous orders for this number.`,
          });
        }
      }
    }
  }

  return { flags, holdForReview: flags.length > 0 };
}
