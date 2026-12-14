/**
 * Real Web Push delivery via VAPID.
 *
 * Nothing here can break an order: every send is logged and swallowed. If VAPID
 * keys are missing the feature is reported as "skipped" instead of failing.
 * The delivery OTP is NEVER included in a push payload.
 */
import * as webpush from "web-push";
import { getRepositories } from "@/lib/adapters";
import type { Order, PushSubscriptionRecord } from "@/types";

export interface PushPayload {
  title: string;
  body: string;
  url?: string;
  tag?: string;
}

export interface PushOutcome {
  attempted: number;
  sent: number;
  failed: number;
  skipped: boolean;
  error: string | null;
}

function config() {
  return {
    publicKey: process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? "",
    privateKey: process.env.VAPID_PRIVATE_KEY ?? "",
    subject: process.env.VAPID_SUBJECT ?? "mailto:owner@campusdrugsmart.local",
  };
}

export function pushConfigured(): boolean {
  const c = config();
  return Boolean(c.publicKey && c.privateKey);
}

let setupDone = false;

function setup(): boolean {
  if (!pushConfigured()) return false;
  if (setupDone) return true;
  try {
    const c = config();
    webpush.setVapidDetails(c.subject, c.publicKey, c.privateKey);
    setupDone = true;
    return true;
  } catch (error) {
    console.error("[push] invalid VAPID configuration", error);
    return false;
  }
}

async function deliver(
  records: PushSubscriptionRecord[],
  payload: PushPayload,
  dedupeKey: string,
  orderId: string | null,
): Promise<PushOutcome> {
  const repos = getRepositories();
  if (records.length === 0 || !setup()) {
    const reason = records.length === 0 ? "No subscribers for this alert." : "Web Push is not configured.";
    await repos.appendNotificationLog({
      orderId,
      channel: "web_push",
      dedupeKey,
      status: "skipped",
      payload: JSON.stringify(payload),
      lastError: reason,
    });
    return { attempted: 0, sent: 0, failed: 0, skipped: true, error: reason };
  }

  let sent = 0;
  let failed = 0;
  let firstError: string | null = null;
  const message = JSON.stringify({
    ...payload,
    icon: "/brand/v4/notification-icon.png",
    badge: "/brand/v4/notification-badge.png",
  });

  for (const record of records) {
    try {
      await webpush.sendNotification(
        { endpoint: record.endpoint, keys: record.keys },
        message,
        { TTL: 120, urgency: "high" },
      );
      sent += 1;
      await repos.markPushResult(record.id, true);
    } catch (error) {
      failed += 1;
      firstError ??= error instanceof Error ? error.message.slice(0, 240) : "push failed";
      const status = typeof error === "object" && error !== null && "statusCode" in error
        ? Number((error as { statusCode: unknown }).statusCode)
        : 0;
      if (status === 404 || status === 410) {
        await repos.removePushSubscription(record.endpoint);
      } else {
        await repos.markPushResult(record.id, false);
      }
    }
  }

  const status = sent > 0 ? "sent" : failed > 0 ? "failed" : "skipped";
  await repos.appendNotificationLog({
    orderId,
    channel: "web_push",
    dedupeKey,
    status,
    payload: message,
    lastError: firstError,
  });
  return { attempted: records.length, sent, failed, skipped: false, error: firstError };
}

const ORDER_MESSAGES: Record<string, { title: string; body: string }> = {
  placed: { title: "Order placed", body: "We have your order and will confirm shortly." },
  accepted: { title: "Order accepted", body: "The shop accepted your order. Packing starts now." },
  packing: { title: "Packing your order", body: "Your items are being packed." },
  out_for_delivery: { title: "On the way", body: "Your order has left the shop." },
  arrived: { title: "At your hostel", body: "Your order has arrived. Keep your 4-digit code ready." },
  delivered: { title: "Delivered", body: "Enjoy your order. Thanks for shopping with us!" },
  cancelled: { title: "Order cancelled", body: "Your order was cancelled. Call the shop if you need help." },
  rejected: { title: "Order update", body: "Your order could not be accepted. Call the shop for help." },
  prescription_review: { title: "Prescription received", body: "Our pharmacist is reviewing your prescription." },
};

/** Order-status alerts. Never includes the delivery OTP. */
export async function notifyOrderStatus(order: Order): Promise<PushOutcome> {
  const message = ORDER_MESSAGES[order.status];
  if (!message) {
    return { attempted: 0, sent: 0, failed: 0, skipped: true, error: "No message for this status." };
  }
  const subs = await getRepositories().listPushSubscriptions();
  const targeted = subs.filter((item) => item.orderIds.includes(order.id));
  return deliver(
    targeted,
    { ...message, url: "/orders", tag: `order-${order.id}` },
    `web_push:order:${order.id}:${order.status}`,
    order.id,
  );
}

/** Admin flash deal. Sent to every device that opted into deal alerts. */
export async function sendDealPush(input: {
  title: string;
  body: string;
  url?: string;
}): Promise<PushOutcome> {
  const subs = await getRepositories().listPushSubscriptions();
  const targeted = subs.filter((item) => item.topics.includes("deals"));
  return deliver(
    targeted,
    { title: input.title, body: input.body, url: input.url ?? "/shop", tag: "flash-deal" },
    `web_push:deal:${Date.now()}`,
    null,
  );
}

/**
 * Only devices that explicitly opted into admin alerts. Customer order/deal
 * subscriptions are never included, even when they are the only devices.
 */
export function adminPushRecipients(
  subscriptions: readonly PushSubscriptionRecord[],
): PushSubscriptionRecord[] {
  return subscriptions.filter((item) => item.topics.includes("admin"));
}

/**
 * Operational alert for the owner/admin. Scoped to the `admin` topic; when no
 * device opted in, the attempt is logged as skipped and nothing is delivered.
 */
export async function sendAdminPush(input: {
  title: string;
  body: string;
  url?: string;
  tag?: string;
  dedupeKey: string;
  orderId?: string | null;
}): Promise<PushOutcome> {
  const subs = await getRepositories().listPushSubscriptions();
  return deliver(
    adminPushRecipients(subs),
    { title: input.title, body: input.body, url: input.url, tag: input.tag },
    input.dedupeKey,
    input.orderId ?? null,
  );
}

/**
 * The one-time late-order alert. `alertLateOrders` claims the per-order marker
 * before calling this, so it must never run twice for the same order.
 */
export async function notifyLateOrder(order: Order, minutesLate: number): Promise<PushOutcome> {
  return sendAdminPush({
    title: "Late order needs attention",
    body: `${order.ref} · ${order.hostelId} · ${minutesLate} min late`,
    url: "/hub/admin",
    tag: `late-${order.id}`,
    dedupeKey: `web_push:late:${order.id}`,
    orderId: order.id,
  });
}
