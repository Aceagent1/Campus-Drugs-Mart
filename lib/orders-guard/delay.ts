/**
 * Delayed-order detection (A6 orders guard).
 *
 * Pure helpers over order timestamps. Detection only: nothing here cancels,
 * alerts or reassigns an order. In particular the unaccepted-order delay
 * below is an early warning at 15 minutes; the existing auto-cancel in
 * lib/services/orders.ts (STALE_ORDER_AFTER_MS, 30 minutes) is unchanged
 * and remains the only automatic action.
 *
 * Boundary semantics: an order is delayed only when the wait is STRICTLY
 * greater than the threshold ("more than N minutes"), so an order exactly
 * at the threshold is not yet delayed. Orders missing the timestamp that
 * starts their stage are never reported delayed (no false positives on
 * legacy data).
 */

export const UNACCEPTED_DELAY_MS = 15 * 60 * 1000;
export const ACCEPTED_NOT_OUT_DELAY_MS = 20 * 60 * 1000;

export const DELAY_THRESHOLDS = {
  unacceptedMs: UNACCEPTED_DELAY_MS,
  acceptedNotOutMs: ACCEPTED_NOT_OUT_DELAY_MS,
} as const;

/** Order shape the delay checks need. The real `Order` satisfies it. */
export interface DelayOrderLike {
  status: string;
  createdAt?: string | null;
  placedAt?: string | null;
  acceptedAt?: string | null;
  outForDeliveryAt?: string | null;
}

export type DelayKind = "awaiting_acceptance" | "awaiting_out_for_delivery";

export interface DelayAssessment {
  delayed: boolean;
  kind: DelayKind | null;
  /** ISO timestamp that started the current waiting stage, when known. */
  stageStartedAt: string | null;
  /** Milliseconds spent in the current waiting stage; negative if the
   *  recorded stage time is in the future (clock/data skew). */
  waitedMs: number | null;
  thresholdMs: number | null;
}

export interface DelayOptions {
  unacceptedMs?: number;
  acceptedNotOutMs?: number;
}

/** Pre-acceptance statuses (same set the stale-order cleanup watches). */
const UNACCEPTED_STATUSES = new Set(["placed", "payment_pending", "prescription_review"]);

/** Accepted/packing but not yet marked out for delivery. */
const ACCEPTED_NOT_OUT_STATUSES = new Set(["accepted", "packing"]);

function parseTimeMs(value: string | null | undefined): number | null {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

function toNowMs(now: Date | string | number): number {
  if (now instanceof Date) return now.getTime();
  if (typeof now === "number" && Number.isFinite(now)) return now;
  if (typeof now === "string") {
    const ms = Date.parse(now);
    if (Number.isFinite(ms)) return ms;
  }
  return Date.now();
}

const NOT_DELAYED: DelayAssessment = {
  delayed: false,
  kind: null,
  stageStartedAt: null,
  waitedMs: null,
  thresholdMs: null,
};

/**
 * Classify one order's waiting stage and whether it has waited too long.
 * Exactly one stage can apply: a pre-acceptance order is awaiting
 * acceptance; an accepted/packing order with no out-for-delivery time is
 * awaiting departure. Every other status is not delayed here.
 */
export function delayAssessment(
  order: DelayOrderLike,
  now: Date | string | number = new Date(),
  options: DelayOptions = {},
): DelayAssessment {
  const nowMs = toNowMs(now);

  if (UNACCEPTED_STATUSES.has(order.status) && !order.acceptedAt) {
    const thresholdMs = options.unacceptedMs ?? UNACCEPTED_DELAY_MS;
    const stageStartedAt = order.placedAt ?? order.createdAt ?? null;
    const startedMs = parseTimeMs(stageStartedAt);
    if (startedMs === null) return { ...NOT_DELAYED, thresholdMs };
    const waitedMs = nowMs - startedMs;
    return {
      delayed: waitedMs > thresholdMs,
      kind: "awaiting_acceptance",
      stageStartedAt,
      waitedMs,
      thresholdMs,
    };
  }

  if (ACCEPTED_NOT_OUT_STATUSES.has(order.status) && !order.outForDeliveryAt) {
    const thresholdMs = options.acceptedNotOutMs ?? ACCEPTED_NOT_OUT_DELAY_MS;
    const stageStartedAt = order.acceptedAt ?? null;
    const startedMs = parseTimeMs(stageStartedAt);
    // No acceptedAt means we cannot tell how long this stage has run.
    if (startedMs === null) return { ...NOT_DELAYED, thresholdMs };
    const waitedMs = nowMs - startedMs;
    return {
      delayed: waitedMs > thresholdMs,
      kind: "awaiting_out_for_delivery",
      stageStartedAt,
      waitedMs,
      thresholdMs,
    };
  }

  return NOT_DELAYED;
}

/** Placed (or still pre-acceptance) for more than the unaccepted threshold. */
export function isDelayedUnaccepted(
  order: DelayOrderLike,
  now: Date | string | number = new Date(),
  options: DelayOptions = {},
): boolean {
  const assessment = delayAssessment(order, now, options);
  return assessment.delayed && assessment.kind === "awaiting_acceptance";
}

/** Accepted/packing for more than the threshold without leaving the shop. */
export function isDelayedAcceptedNotOut(
  order: DelayOrderLike,
  now: Date | string | number = new Date(),
  options: DelayOptions = {},
): boolean {
  const assessment = delayAssessment(order, now, options);
  return assessment.delayed && assessment.kind === "awaiting_out_for_delivery";
}

export interface DelayedOrder<T extends DelayOrderLike = DelayOrderLike> {
  order: T;
  assessment: DelayAssessment;
}

/** Delayed orders only, longest current wait first. */
export function listDelayedOrders<T extends DelayOrderLike>(
  orders: readonly T[],
  now: Date | string | number = new Date(),
  options: DelayOptions = {},
): DelayedOrder<T>[] {
  return orders
    .map((order) => ({ order, assessment: delayAssessment(order, now, options) }))
    .filter((entry) => entry.assessment.delayed)
    .sort((a, b) => (b.assessment.waitedMs ?? 0) - (a.assessment.waitedMs ?? 0));
}
