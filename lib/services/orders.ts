import { getRepositories } from "@/lib/adapters";
import { TERMS_VERSION } from "@/lib/domain/consent";
import {
  deliveryWindowLabel,
  deliveryWindowStatus,
  resolveDeliveryWindow,
} from "@/lib/domain/delivery-window";
import { isLate, isTerminal } from "@/lib/domain/order-state";
import { priceCart } from "@/lib/domain/pricing";
import { normalisePhone } from "@/lib/domain/referrals";
import { notifyNewOrder } from "@/lib/notifications/whatsapp";
import { notifyLateOrder, pushConfigured } from "@/lib/notifications/web-push";
import { deliveryOtpSms, sendOtpSms } from "@/lib/notifications/sms";
import { ensureReferralForPhone, planReferralPricing } from "@/lib/services/referrals";
import { confirmOrderIfNeeded } from "@/lib/services/order-confirmation";
import { reserveForStorefrontOrder } from "@/lib/inventory/bridge";
import { assessOrderForFraud, toGuardHistoryEntry } from "@/lib/orders-guard/fraud";
import {
  hashOtp,
  maskPhone,
  newOtp,
  newTrackingToken,
  sealOtp,
  sealTrackingToken,
  sha256Hex,
  unsealOtp,
  unsealTrackingToken,
} from "@/lib/security/crypto";
import { signReferralToken } from "@/lib/security/app-tokens";
import { createOrderSchema, fieldErrorsFromZod, requestFingerprint } from "@/lib/validation/schemas";
import type {
  ApiErr,
  ApiResult,
  Hostel,
  Order,
  OrderStatus,
  PublicOrder,
} from "@/types";

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,64}$/;

/** A customer may keep this many unfinished orders before checkout is paused. */
export const MAX_OPEN_ORDERS_PER_PHONE = 5;

/** An unaccepted order older than this is cancelled automatically. */
export const STALE_ORDER_AFTER_MS = 30 * 60 * 1000;

export const STALE_ORDER_CANCEL_REASON =
  "Not accepted within 30 minutes, so the order was cancelled automatically and its reserved stock was returned.";

/** Statuses that are still waiting for somebody to accept the order. */
const STALE_ORDER_STATUSES: OrderStatus[] = ["payment_pending", "prescription_review", "placed"];

const OPEN_ORDER_STATUSES: OrderStatus[] = [
  "payment_pending",
  "prescription_review",
  "placed",
  "accepted",
  "packing",
  "out_for_delivery",
  "arrived",
];

/** Pure, cheap check so the limit can be unit-tested without a database. */
export function hasTooManyOpenOrders(
  orders: ReadonlyArray<Pick<Order, "customerPhone" | "status">>,
  phone: string,
  limit = MAX_OPEN_ORDERS_PER_PHONE,
): boolean {
  const target = normalisePhone(phone);
  if (target.length !== 10) return false;
  let open = 0;
  for (const order of orders) {
    if (isTerminal(order.status)) continue;
    if (normalisePhone(order.customerPhone) !== target) continue;
    open += 1;
    if (open >= limit) return true;
  }
  return false;
}

/** Pure age check so the 30-minute rule can be unit-tested without a database. */
export function isStaleUnacceptedOrder(
  order: Pick<Order, "status" | "createdAt">,
  now: Date = new Date(),
  maxAgeMs = STALE_ORDER_AFTER_MS,
): boolean {
  if (!STALE_ORDER_STATUSES.includes(order.status)) return false;
  const createdAt = Date.parse(order.createdAt);
  if (!Number.isFinite(createdAt)) return false;
  return now.getTime() - createdAt >= maxAgeMs;
}

/**
 * Cancels orders nobody accepted within 30 minutes. Going through
 * `transitionOrder` keeps the existing guarantees: the status is re-checked
 * inside the write lock, and stock is restored exactly once
 * (`stockRestoredAt`). Cancelled orders are terminal, so they stop counting
 * toward the per-phone open-order limit.
 *
 * Called from `placeOrder`, and best-effort from the staff dashboard and
 * admin overview loads (both already poll) so a quiet shop still retires
 * stale orders and frees their stock without anyone checking out.
 */
export async function cleanupStaleOrders(
  now: Date = new Date(),
): Promise<{ checked: number; cancelled: number }> {
  const repos = getRepositories();
  const candidates = await repos.listOrders({ status: STALE_ORDER_STATUSES });
  const stale = candidates.filter((order) => isStaleUnacceptedOrder(order, now));
  let cancelled = 0;
  for (const order of stale) {
    const outcome = await repos.transitionOrder({
      orderId: order.id,
      from: order.status,
      to: "cancelled",
      actor: "system",
      actorId: null,
      note: "Auto-cancelled: not accepted within 30 minutes",
      patch: { cancelReason: STALE_ORDER_CANCEL_REASON },
    });
    if (outcome.ok) cancelled += 1;
  }
  return { checked: stale.length, cancelled };
}

/** Whole minutes an order is past its ETA (0 when there is no usable ETA). */
export function minutesLate(order: Pick<Order, "etaDueAt">, now: Date = new Date()): number {
  if (!order.etaDueAt) return 0;
  const due = Date.parse(order.etaDueAt);
  if (!Number.isFinite(due)) return 0;
  return Math.max(0, Math.ceil((now.getTime() - due) / 60_000));
}

export interface LateOrderSummary {
  id: string;
  ref: string;
  hostelId: string;
  status: OrderStatus;
  etaDueAt: string;
  minutesLate: number;
}

/**
 * Orders an admin must look at: ETA passed and not delivered/cancelled/
 * rejected (the shared `isLate` predicate), oldest ETA first. The overview
 * shows these rows, not just a count.
 */
export function lateOrderSummaries(
  orders: readonly Order[],
  now: Date = new Date(),
): LateOrderSummary[] {
  return orders
    .filter((order): order is Order & { etaDueAt: string } => isLate(order, now))
    .sort((a, b) => Date.parse(a.etaDueAt) - Date.parse(b.etaDueAt))
    .map((order) => ({
      id: order.id,
      ref: order.ref,
      hostelId: order.hostelId,
      status: order.status,
      etaDueAt: order.etaDueAt,
      minutesLate: minutesLate(order, now),
    }));
}

export interface LateOrderAlertResult {
  /** orders scanned */
  checked: number;
  /** late orders that still had no alert */
  late: number;
  /** orders this run claimed */
  claimed: number;
  /** alerts that reached at least one admin device */
  sent: number;
  /** claimed orders with no admin-scoped subscriber */
  skippedNoRecipients: number;
}

/**
 * Sends the one-time admin push for orders that just became late.
 *
 * Safe to call from any admin/staff page load: the per-order marker is claimed
 * atomically before sending, so an order alerts at most once even when two
 * dashboards load together. It is a no-op when Web Push is not configured, and
 * exported so a future cron can call it without new infrastructure.
 */
export async function alertLateOrders(now: Date = new Date()): Promise<LateOrderAlertResult> {
  const result: LateOrderAlertResult = {
    checked: 0,
    late: 0,
    claimed: 0,
    sent: 0,
    skippedNoRecipients: 0,
  };
  if (!pushConfigured()) return result;
  const repos = getRepositories();
  const orders = await repos.listOrders({ limit: 500 });
  const candidates = orders.filter((order) => isLate(order, now) && !order.lateAlertSentAt);
  result.checked = orders.length;
  result.late = candidates.length;
  for (const order of candidates) {
    if (!(await repos.claimLateAlert(order.id, now))) continue;
    result.claimed += 1;
    const outcome = await notifyLateOrder(order, minutesLate(order, now));
    if (outcome.attempted === 0) result.skippedNoRecipients += 1;
    else result.sent += outcome.sent;
  }
  return result;
}

function fail(code: string, message: string, fields?: Record<string, string>): ApiErr {
  return { ok: false, error: { code, message, fields } };
}

export async function toPublicOrder(order: Order, hostel: Hostel | null): Promise<PublicOrder> {
  const repos = getRepositories();
  const [events, prescription, referral, settings] = await Promise.all([
    repos.listOrderEvents(order.id),
    order.prescriptionId ? repos.getPrescription(order.prescriptionId) : Promise.resolve(null),
    repos.getReferralByPhone(order.customerPhone),
    repos.getSettings(),
  ]);

  return {
    ref: order.ref,
    customerName: order.customerName,
    customerPhoneMasked: maskPhone(order.customerPhone),
    hostelId: order.hostelId,
    hostelName: hostel?.name ?? order.hostelId,
    handoff: order.handoff,
    floor: order.floor,
    room: order.room,
    status: order.status,
    items: order.items,
    subtotal: order.subtotal,
    deliveryFee: order.deliveryFee,
    total: order.total,
    paymentMode: order.paymentMode,
    paymentStatus: order.paymentStatus,
    paymentProvider: order.paymentProvider,
    paidAt: order.paidAt,
    referralShareCode: referral?.code ?? null,
    referralCreditPaise: referral?.creditPaise ?? 0,
    referralUses: referral?.uses ?? 0,
    referralDiscount: order.referralDiscount ?? 0,
    referralCreditUsed: order.referralCreditUsed ?? 0,
    etaMinutes: order.etaMinutes,
    etaSetAt: order.etaSetAt,
    etaDueAt: order.etaDueAt,
    isLate: isLate(order),
    // The delivery code is only needed at handoff. Never expose it through the
    // bearer tracking link while the order is still being prepared.
    otp:
      settings.requireDeliveryOtp &&
      (order.status === "out_for_delivery" || order.status === "arrived")
        ? unsealOtp(order.otpSealed)
        : null,
    prescriptionStatus: prescription?.status ?? null,
    createdAt: order.createdAt,
    placedAt: order.placedAt,
    acceptedAt: order.acceptedAt,
    packingAt: order.packingAt,
    outForDeliveryAt: order.outForDeliveryAt,
    arrivedAt: order.arrivedAt,
    deliveredAt: order.deliveredAt,
    cancelledAt: order.cancelledAt,
    cancelReason: order.cancelReason,
    liveLocation: order.liveLocation ?? null,
    timeline: events.map((event) => ({ status: event.toStatus, at: event.createdAt })),
  };
}

export interface PlaceOrderResult {
  orderId: string;
  order: PublicOrder;
  trackingToken: string;
  /** Short proof for the guest referral wallet; never trust a bare phone. */
  referralToken: string;
  duplicate: boolean;
}

export async function placeOrder(
  rawBody: unknown,
  options: { idempotencyKey: string | null },
): Promise<ApiResult<PlaceOrderResult>> {
  // Cash on delivery is the only payment path. Reject an old client that
  // still sends "online" with a specific code instead of a generic validation
  // error, before touching the database.
  if ((rawBody as { paymentMode?: unknown } | null)?.paymentMode === "online") {
    return fail(
      "online_payment_unavailable",
      "Online payment is not available. Please choose cash on delivery.",
      { paymentMode: "Choose cash on delivery." },
    );
  }

  const repos = getRepositories();

  const parsed = createOrderSchema.safeParse(rawBody);
  if (!parsed.success) {
    return fail(
      "invalid_input",
      "Please check the highlighted fields and try again.",
      fieldErrorsFromZod(parsed.error),
    );
  }
  const input = parsed.data;

  const idempotencyKey = options.idempotencyKey?.trim() ?? "";
  if (idempotencyKey.length < 8 || idempotencyKey.length > 100) {
    return fail("missing_idempotency_key", "Missing checkout idempotency key. Please reload and retry.");
  }

  const customerName = input.customerName.trim();
  const customerPhone = input.customerPhone.trim();

  const settings = await repos.getSettings();
  if (settings.maintenanceMode) {
    return fail(
      "maintenance",
      `${settings.shopName} is under maintenance. Please try again in a little while.`,
    );
  }
  if (!settings.orderingOpen) {
    return fail("shop_closed", "Ordering is paused right now. Please try again shortly.");
  }

  const deliveryWindow = resolveDeliveryWindow(settings);
  const windowStatus = deliveryWindowStatus(new Date(), deliveryWindow);
  if (!windowStatus.open && process.env.ALLOW_OUTSIDE_DELIVERY_WINDOW !== "1") {
    return fail(
      "delivery_window_closed",
      `Delivery runs only between ${deliveryWindowLabel(deliveryWindow)} IST. It is ${windowStatus.nowLabel} now. Your cart is saved — ordering reopens ${windowStatus.nextOpenLabel ?? "at 8:00 PM"}.`,
    );
  }

  const hostels = await repos.listHostels();
  const hostel = hostels.find((h) => h.id === input.hostelId) ?? null;
  if (!hostel) {
    return fail("hostel_invalid", "Choose one of the campus hostels.", {
      hostelId: "Unknown hostel.",
    });
  }

  let floor: number | null = null;
  let room: string | null = null;
  if (input.handoff === "room") {
    if (!hostel.roomDeliveryEnabled) {
      return fail(
        "room_not_allowed",
        `Room delivery is not available in ${hostel.id}. Please choose hostel gate.`,
        { handoff: "Room delivery is disabled for this hostel." },
      );
    }
    floor = input.floor ?? null;
    room = input.room ?? null;
    if (floor === null || floor < 0 || floor >= hostel.floors) {
      return fail("floor_invalid", `Choose a floor between 0 and ${hostel.floors - 1}.`, {
        floor: "Invalid floor.",
      });
    }
    const roomNumber = Number(room);
    if (!Number.isInteger(roomNumber) || roomNumber < hostel.roomMin || roomNumber > hostel.roomMax) {
      return fail(
        "room_invalid",
        `Room number must be between ${hostel.roomMin} and ${hostel.roomMax} in ${hostel.id}.`,
        { room: "Invalid room number." },
      );
    }
  }

  if (await repos.isPhoneBlocked(customerPhone)) {
    return fail(
      "phone_blocked",
      "This mobile number cannot place orders. Please call the shop on the number shown below.",
      { customerPhone: "This number is blocked." },
    );
  }

  // Orders nobody accepted in time must not keep counting toward the limit.
  // Cleanup runs before the check, and is a no-op when nothing is stale.
  await cleanupStaleOrders();

  // Stop one number from flooding the shop with parallel orders. Only this
  // customer's open orders are read, and only enough rows to decide the check.
  const openOrders = await repos.listOrders({
    customerPhone: normalisePhone(customerPhone),
    status: OPEN_ORDER_STATUSES,
    limit: MAX_OPEN_ORDERS_PER_PHONE,
  });
  if (hasTooManyOpenOrders(openOrders, customerPhone)) {
    // A retry of an already-placed order must get that order back, not a new
    // error, even when the retry itself would cross the limit.
    const previous = await repos.getIdempotency("order", idempotencyKey);
    const isDuplicateRetry = previous?.requestHash === requestFingerprint(input);
    if (!isDuplicateRetry) {
      return fail(
        "too_many_open_orders",
        "You already have several open orders. Wait for one to be delivered or call the shop.",
      );
    }
  }

  const [products, categories] = await Promise.all([
    repos.getProducts(input.items.map((line) => line.productId)),
    repos.listCategories(),
  ]);
  const activeCategories = new Set(categories.map((category) => category.id));
  const sellable = products.filter((product) => activeCategories.has(product.categoryId));
  const priced = priceCart(input.items, sellable, settings);
  if (priced.issues.length > 0) {
    const first = priced.issues[0];
    return fail(
      "cart_invalid",
      first?.message ?? "Some items in your cart are no longer available.",
      { items: first?.message ?? "Cart is invalid." },
    );
  }

  const referralPlan = await planReferralPricing(
    customerPhone,
    input.referralCode ?? null,
    priced.total,
  );

  const finalTotal = Math.max(
    0,
    priced.total - referralPlan.discountPaise - referralPlan.creditUsedPaise,
  );

  const paymentMode = "cod" as const;
  if (!settings.codEnabled) {
    return fail(
      "cod_unavailable",
      "Cash on delivery is temporarily unavailable. Please call the shop to place this order.",
      { paymentMode: "Call the shop." },
    );
  }

  const needsPrescription = priced.lines.some((line) => line.rxRequired);
  let prescriptionId: string | null = null;
  let status: OrderStatus = "placed";

  if (needsPrescription) {
    if (!input.prescriptionId) {
      return fail(
        "prescription_required",
        "This order contains a prescription medicine. Upload your prescription to continue.",
        { prescriptionId: "Prescription required." },
      );
    }
    const prescription = await repos.getPrescription(input.prescriptionId);
    if (!prescription) {
      return fail("prescription_invalid", "We could not find that prescription upload.", {
        prescriptionId: "Upload not found.",
      });
    }
    if (prescription.orderId) {
      return fail("prescription_used", "That prescription is already attached to another order.", {
        prescriptionId: "Already used.",
      });
    }
    if (prescription.status !== "pending") {
      return fail("prescription_invalid", "That prescription is no longer valid for a new order.", {
        prescriptionId: "Not pending.",
      });
    }
    // New uploads are issued a short-lived signed token tied to the checkout
    // attempt key. Refuse a prescription copied from a different checkout.
    if (prescription.uploadKey && prescription.uploadKey !== idempotencyKey) {
      return fail("prescription_invalid", "Upload the prescription again for this checkout.", {
        prescriptionId: "Upload again.",
      });
    }
    prescriptionId = prescription.id;
    status = "prescription_review";
  }

  // Consent is recorded server-side, at the moment the order is created. The
  // client sends only the boolean flag; it can never supply the version or
  // timestamp that end up on the order.
  const termsAcceptedAt = new Date().toISOString();

  // Delivery codes are opt-in. When disabled no code is generated, stored,
  // texted or shown to either the customer or the delivery employee.
  const otp = settings.requireDeliveryOtp ? newOtp() : null;
  let trackingToken = newTrackingToken();
  const outcome = await repos.createOrder(
    {
      customerName,
      customerPhone,
      hostelId: hostel.id,
      handoff: input.handoff,
      floor,
      room,
      status,
      trackingTokenHash: sha256Hex(trackingToken),
      items: priced.lines,
      subtotal: priced.subtotal,
      deliveryFee: priced.deliveryFee,
      total: finalTotal,
      paymentMode,
      paymentStatus: "cod_due",
      paymentProvider: null,
      paymentRef: null,
      referralCodeUsed: referralPlan.codeUsed,
      referralDiscount: referralPlan.discountPaise,
      referralCreditUsed: referralPlan.creditUsedPaise,
      otpHash: otp ? hashOtp(otp) : "",
      otpSealed: otp ? sealOtp(otp) : "",
      prescriptionId,
      idempotencyKey,
      termsVersion: TERMS_VERSION,
      termsAcceptedAt,
      actor: "customer",
      actorId: null,
      note: input.notes?.trim() ? input.notes.trim() : null,
    },
    {
      key: idempotencyKey,
      requestHash: requestFingerprint(input),
      trackingTokenSealed: sealTrackingToken(trackingToken),
    },
  );

  if (outcome.kind === "conflict") {
    return fail(
      "idempotency_conflict",
      "This checkout was already used for a different order. Please refresh and try again.",
    );
  }
  if (outcome.kind === "unavailable") {
    return fail("cart_invalid", outcome.message);
  }

  if (outcome.kind === "duplicate") {
    // A retry must return the ORIGINAL link. The fresh token generated above
    // was never stored (only its hash would have been), so unseal the copy
    // saved with the idempotency record instead.
    const record = await repos.getIdempotency("order", idempotencyKey);
    const original = unsealTrackingToken(record?.trackingTokenSealed ?? "");
    if (original) {
      trackingToken = original;
    } else {
      // Records written before sealed tracking tokens existed cannot be
      // recovered: the raw token was never stored. Keep the old behaviour
      // rather than failing the retry outright.
      console.warn(
        "[orders] idempotent retry has no sealed tracking token (legacy record); the original link cannot be recovered",
      );
    }
  }

  let order = outcome.order;

  if (outcome.kind === "created") {
    await ensureReferralForPhone(customerPhone, customerName);
  }

  // Cash orders skip the payment step, so confirm them here when the owner
  // does not require a delivery partner to accept first.
  if (outcome.kind === "created" && order.status === "placed") {
    order = (await confirmOrderIfNeeded(order.id)) ?? order;
  }

  const fresh = (await repos.getOrderById(order.id)) ?? order;

  // Counter bridge (lib/inventory/bridge.ts): reserve counter stock for the
  // mapped lines of a newly created order. Flag-gated, unmapped lines are
  // simply not reserved, and a bridge error only logs — it never fails the
  // customer order. Release/convert hook into the adapter's transitionOrder.
  if (outcome.kind === "created") {
    await reserveForStorefrontOrder(fresh, { products });
    // Fake-order guard (advisory only): record flags for owner review.
    // Never rejects, holds the response, or auto-approves; failures here must
    // never fail checkout, so everything is caught.
    try {
      const history = await repos
        .listOrders({ customerPhone: normalisePhone(fresh.customerPhone), limit: 200 })
        .catch(() => [] as Order[]);
      const assessment = assessOrderForFraud(toGuardHistoryEntry(fresh), history.map(toGuardHistoryEntry), {
        now: new Date(),
      });
      if (assessment.holdForReview) {
        await repos
          .appendAudit({
            actorId: "system",
            actorRole: "system",
            action: "order_fraud_hold_review",
            targetType: "order",
            targetId: fresh.id,
            detail: assessment.flags.map((flag) => `${flag.code}: ${flag.detail}`).join(" | "),
          })
          .catch(() => undefined);
      }
    } catch {
      // Advisory only: swallow everything.
    }
  }

  const publicOrder = await toPublicOrder(fresh, hostel);

  if (outcome.kind === "created") {
    void notifyNewOrder(fresh, hostel).catch((error) => {
      console.error("[orders] notification failed", error);
    });
    if (otp) {
      void sendOtpSms({
        phone: input.customerPhone,
        message: deliveryOtpSms(otp),
        purpose: "delivery_otp",
        orderId: fresh.id,
      }).catch((error) => console.error("[orders] delivery OTP SMS failed", error));
    }
  }

  return {
    ok: true,
    data: {
      orderId: fresh.id,
      order: publicOrder,
      trackingToken,
      referralToken: signReferralToken(fresh.customerPhone),
      duplicate: outcome.kind === "duplicate",
    },
  };
}

export async function getOrderByToken(token: string): Promise<ApiResult<PublicOrder>> {
  if (!TOKEN_PATTERN.test(token)) {
    return fail("invalid_token", "This tracking link is not valid.");
  }
  const repos = getRepositories();
  const order = await repos.findOrderByTrackingHash(sha256Hex(token));
  if (!order) {
    return fail("not_found", "We could not find this order. Check the link or call the shop.");
  }
  const hostels = await repos.listHostels();
  const hostel = hostels.find((h) => h.id === order.hostelId) ?? null;
  return { ok: true, data: await toPublicOrder(order, hostel) };
}

export async function getHostel(hostelId: string): Promise<Hostel | null> {
  const hostels = await getRepositories().listHostels();
  return hostels.find((h) => h.id === hostelId) ?? null;
}
