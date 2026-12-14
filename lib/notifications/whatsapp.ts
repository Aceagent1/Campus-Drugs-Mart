/**
 * WhatsApp new-order notifications (Meta Cloud API).
 *
 * MOCK / UNCONFIGURED behaviour: the notification is recorded with status
 * "skipped" so the admin panel and the staff dashboard can still show that an
 * alert was due. Nothing is sent and nothing is invented.
 *
 * The customer delivery OTP is never included in any WhatsApp payload.
 */
import { getRepositories } from "@/lib/adapters";
import { formatPaise } from "@/lib/money";
import type { Hostel, NotificationLog, Order } from "@/types";

export interface WhatsAppResult {
  configured: boolean;
  status: "sent" | "failed" | "skipped";
  error: string | null;
}

function config() {
  return {
    version: process.env.WHATSAPP_API_VERSION ?? "v21.0",
    phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID ?? "",
    token: process.env.WHATSAPP_ACCESS_TOKEN ?? "",
    template: process.env.WHATSAPP_TEMPLATE_NAME ?? "new_order_alert",
    lang: process.env.WHATSAPP_TEMPLATE_LANG ?? "en",
    employeeNumber: process.env.WHATSAPP_EMPLOYEE_NUMBER ?? "",
  };
}

export function whatsappConfigured(): boolean {
  const c = config();
  return Boolean(c.phoneNumberId && c.token && c.employeeNumber);
}

export function buildOrderAlertText(order: Order, hostel: Hostel | null): string {
  const lines = order.items.map((item) => `${item.qty} × ${item.name}`);
  return [
    `New order ${order.ref}`,
    `Customer: ${order.customerName}`,
    `Hostel: ${hostel?.name ?? order.hostelId}`,
    `Handoff: ${order.handoff === "room" ? `Room ${order.room} (floor ${order.floor})` : "Hostel gate"}`,
    `Items: ${lines.join(", ")}`,
    order.paymentStatus === "paid" ? `Paid online: ${formatPaise(order.total)}` : `Cash to collect: ${formatPaise(order.total)}`,
    "Open the staff dashboard for status and delivery OTP verification.",
  ].join("\n");
}

async function send(
  order: Order,
  hostel: Hostel | null,
  fallbackNumber = "",
): Promise<WhatsAppResult> {
  const c = config();
  // The owner can set the WhatsApp number in Settings. The env var wins for
  // deployments that route alerts to a dedicated staff phone.
  const recipient = c.employeeNumber || fallbackNumber.replace(/\D/g, "");
  if (!c.phoneNumberId || !c.token || !recipient) {
    return {
      configured: false,
      status: "skipped",
      error: "WhatsApp credentials or recipient number not configured - staff dashboard only.",
    };
  }

  const url = `https://graph.facebook.com/${c.version}/${c.phoneNumberId}/messages`;
  const body = {
    messaging_product: "whatsapp",
    to: recipient,
    type: "template",
    template: {
      name: c.template,
      language: { code: c.lang },
      components: [
        {
          type: "body",
          parameters: [
            { type: "text", text: order.ref },
            { type: "text", text: order.customerName },
            { type: "text", text: hostel?.name ?? order.hostelId },
            { type: "text", text: order.handoff === "room" ? `Room ${order.room}` : "Hostel gate" },
            { type: "text", text: String(order.items.reduce((n, i) => n + i.qty, 0)) },
            { type: "text", text: formatPaise(order.total) },
          ],
        },
        {
          type: "button",
          sub_type: "url",
          index: "0",
          parameters: [{ type: "text", text: order.ref }],
        },
      ],
    },
  };

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${c.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      const text = await response.text();
      return { configured: true, status: "failed", error: `${response.status}: ${text.slice(0, 300)}` };
    }
    return { configured: true, status: "sent", error: null };
  } catch (error) {
    return {
      configured: true,
      status: "failed",
      error: error instanceof Error ? error.message.slice(0, 300) : "unknown WhatsApp error",
    };
  }
}

/**
 * Retries failed WhatsApp alerts. Called when the staff dashboard is opened so
 * a temporary Meta outage does not permanently lose an order notification.
 */
export async function retryFailedNotifications(): Promise<number> {
  const repos = getRepositories();
  const [logs, settings] = await Promise.all([repos.listNotificationLogs(), repos.getSettings()]);
  const failed = logs.filter(
    (log) => log.channel === "whatsapp" && log.status === "failed" && log.orderId,
  );
  let retried = 0;
  for (const log of failed) {
    const order = await repos.getOrderById(log.orderId!);
    if (!order) continue;
    const hostels = await repos.listHostels();
    const hostel = hostels.find((item) => item.id === order.hostelId) ?? null;
    if (!hostel) continue;
    const result = await send(order, hostel, settings.whatsapp);
    if (result.status === "sent") {
      await repos.appendNotificationLog({
        orderId: order.id,
        channel: "whatsapp",
        dedupeKey: `whatsapp:retry:${log.id}:${Date.now()}`,
        status: "sent",
        payload: buildOrderAlertText(order, hostel),
        lastError: null,
      });
      retried += 1;
    }
  }
  return retried;
}

/** Records the attempt either way. Never throws: order placement must not depend on it. */
export async function notifyNewOrder(order: Order, hostel: Hostel | null): Promise<NotificationLog> {
  const repos = getRepositories();
  const dedupeKey = `whatsapp:new_order:${order.id}`;

  try {
    const settings = await repos.getSettings();
    const result = await send(order, hostel, settings.whatsapp);
    return await repos.appendNotificationLog({
      orderId: order.id,
      channel: "whatsapp",
      dedupeKey,
      status: result.status,
      payload: buildOrderAlertText(order, hostel),
      lastError: result.error,
    });
  } catch (error) {
    return await repos.appendNotificationLog({
      orderId: order.id,
      channel: "whatsapp",
      dedupeKey,
      status: "failed",
      payload: buildOrderAlertText(order, hostel),
      lastError: error instanceof Error ? error.message : "unknown error",
    });
  }
}
