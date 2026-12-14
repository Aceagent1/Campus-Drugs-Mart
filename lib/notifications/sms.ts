/**
 * Outbound SMS for delivery OTPs.
 *
 * MOCK / UNCONFIGURED behaviour: the message is recorded as "skipped" and the
 * OTP stays visible on the customer tracking page. With a provider configured,
 * the same OTP is actually delivered to the phone. Admin sign-in uses an
 * authenticator app instead and never sends SMS.
 * Notification logs NEVER contain the OTP itself.
 */
import { getRepositories } from "@/lib/adapters";
import type { NotificationLog } from "@/types";

export type SmsPurpose = "delivery_otp";

export interface SmsResult {
  configured: boolean;
  status: "sent" | "failed" | "skipped";
  error: string | null;
}

function config() {
  return {
    provider: (process.env.SMS_PROVIDER ?? "").trim().toLowerCase(),
    apiKey: process.env.SMS_API_KEY ?? "",
    senderId: process.env.SMS_SENDER_ID ?? "CDMART",
    webhookUrl: process.env.SMS_WEBHOOK_URL ?? "",
    msg91AuthKey: process.env.MSG91_AUTH_KEY ?? "",
    twilioSid: process.env.TWILIO_ACCOUNT_SID ?? "",
    twilioToken: process.env.TWILIO_AUTH_TOKEN ?? "",
    twilioFrom: process.env.TWILIO_FROM_NUMBER ?? "",
  };
}

export function smsConfigured(): boolean {
  const c = config();
  if (c.provider === "webhook") return Boolean(c.webhookUrl);
  if (c.provider === "msg91") return Boolean(c.msg91AuthKey);
  if (c.provider === "twilio") return Boolean(c.twilioSid && c.twilioToken && c.twilioFrom);
  return false;
}

export function maskForSms(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  return digits.length >= 10 ? `${"•".repeat(digits.length - 4)}${digits.slice(-4)}` : "unknown number";
}

export function deliveryOtpSms(otp: string): string {
  return `Your Campus Drugs Mart delivery code is ${otp}. Share it only with our delivery employee when you receive your order.`;
}

async function deliver(phone: string, message: string): Promise<{ status: "sent" | "failed"; error: string | null }> {
  const c = config();
  const to = phone.replace(/\D/g, "").slice(-10);
  try {
    if (c.provider === "webhook") {
      const response = await fetch(c.webhookUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(c.apiKey ? { Authorization: `Bearer ${c.apiKey}` } : {}),
        },
        body: JSON.stringify({ to, message }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) return { status: "failed", error: `webhook ${response.status}` };
      return { status: "sent", error: null };
    }

    if (c.provider === "msg91") {
      const response = await fetch("https://api.msg91.com/api/v2/sendsms", {
        method: "POST",
        headers: { "Content-Type": "application/json", authkey: c.msg91AuthKey },
        body: JSON.stringify({
          sender: c.senderId,
          route: "4",
          country: "91",
          sms: [{ message, to: [to] }],
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) return { status: "failed", error: `msg91 ${response.status}` };
      return { status: "sent", error: null };
    }

    if (c.provider === "twilio") {
      const body = new URLSearchParams({
        To: `+91${to}`,
        From: c.twilioFrom,
        Body: message,
      });
      const response = await fetch(
        `https://api.twilio.com/2010-04-01/Accounts/${c.twilioSid}/Messages.json`,
        {
          method: "POST",
          headers: {
            Authorization: `Basic ${Buffer.from(`${c.twilioSid}:${c.twilioToken}`).toString("base64")}`,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body,
          signal: AbortSignal.timeout(10_000),
        },
      );
      if (!response.ok) return { status: "failed", error: `twilio ${response.status}` };
      return { status: "sent", error: null };
    }

    return { status: "failed", error: "unknown provider" };
  } catch (error) {
    return {
      status: "failed",
      error: error instanceof Error ? error.message.slice(0, 240) : "SMS failed",
    };
  }
}

/** Never throws; a failed SMS must never block login or order placement. */
export async function sendOtpSms(input: {
  phone: string;
  message: string;
  purpose: SmsPurpose;
  orderId?: string | null;
}): Promise<SmsResult> {
  const repos = getRepositories();
  const dedupeKey = `sms:${input.purpose}:${Date.now()}:${maskForSms(input.phone)}`;

  if (!smsConfigured()) {
    await repos.appendNotificationLog({
      orderId: input.orderId ?? null,
      channel: "sms",
      dedupeKey,
      status: "skipped",
      payload: `OTP SMS skipped (no provider) to ${maskForSms(input.phone)}`,
      lastError: "SMS_PROVIDER is not configured.",
    });
    return { configured: false, status: "skipped", error: "SMS provider not configured." };
  }

  const result = await deliver(input.phone, input.message);
  await repos.appendNotificationLog({
    orderId: input.orderId ?? null,
    channel: "sms",
    dedupeKey,
    status: result.status,
    payload: `OTP SMS ${input.purpose} to ${maskForSms(input.phone)}`,
    lastError: result.error,
  });
  return { configured: true, ...result };
}

export function isSmsLog(log: NotificationLog): boolean {
  return log.channel === "sms";
}
