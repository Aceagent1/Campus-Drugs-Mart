"use client";

import { useEffect, useState } from "react";
import { BellIcon } from "@/components/ui/icons";
import {
  ALERTS_REASON,
  NOTIFICATIONS_BLOCKED_REASON,
  blockedAlertReason,
  canRequestAlertPermission,
  pushAlertsEnabled,
  type AlertPermission,
} from "@/lib/domain/alerts";
import { cn } from "@/lib/cn";
import type { PushTopic } from "@/types";

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const output = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i += 1) output[i] = raw.charCodeAt(i);
  return output;
}

function browserAlertPermission(): AlertPermission {
  if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
  return window.Notification.permission;
}

function pushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

/** Opt-in for real browser push. Gracefully explains HTTPS/PWA requirements. */
export function PushToggle({
  orderToken,
  topics = ["order"],
  label = "Order alerts",
  reason = ALERTS_REASON,
  className,
}: {
  orderToken?: string;
  topics?: PushTopic[];
  label?: string;
  reason?: string;
  className?: string;
}) {
  const [ready, setReady] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  // Mount only reads state. The permission prompt is exclusively inside toggle().
  useEffect(() => {
    let cancelled = false;
    const boot = async () => {
      if (!pushSupported()) {
        setMessage("Alerts need a supported browser on HTTPS or localhost.");
        return;
      }
      try {
        const response = await fetch("/api/push/config", { cache: "no-store" });
        const payload = (await response.json()) as { ok?: boolean; data?: { enabled?: boolean } };
        if (cancelled) return;
        if (!payload.data?.enabled) {
          setMessage("Push alerts are not configured yet.");
          return;
        }
        setReady(true);
        const registration = await navigator.serviceWorker.ready;
        const subscription = await registration.pushManager.getSubscription();
        if (cancelled) return;
        const permission = browserAlertPermission();
        setEnabled(pushAlertsEnabled(permission, Boolean(subscription)));
        setMessage(blockedAlertReason(permission));
      } catch {
        if (!cancelled) {
          setEnabled(false);
          setMessage("Could not check alert settings. Refresh to try again.");
        }
      }
    };
    void boot();
    return () => {
      cancelled = true;
    };
  }, []);

  // Permission can be revoked or restored in browser settings while this page
  // stays open. Re-read it on focus; never prompt from here.
  useEffect(() => {
    if (!ready) return;
    const refresh = () => {
      const permission = browserAlertPermission();
      if (permission === "denied") {
        setEnabled(false);
        setMessage(NOTIFICATIONS_BLOCKED_REASON);
        return;
      }
      setMessage((current) => (current === NOTIFICATIONS_BLOCKED_REASON ? null : current));
      void (async () => {
        try {
          const registration = await navigator.serviceWorker.ready;
          const subscription = await registration.pushManager.getSubscription();
          setEnabled(pushAlertsEnabled(permission, Boolean(subscription)));
        } catch {
          setEnabled(false);
        }
      })();
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") refresh();
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [ready]);

  const toggle = async () => {
    if (!ready || busy) return;
    setBusy(true);
    setMessage(null);
    try {
      const registration = await navigator.serviceWorker.ready;
      const existing = await registration.pushManager.getSubscription();

      if (enabled) {
        if (existing) {
          const endpoint = existing.endpoint;
          await existing.unsubscribe().catch(() => undefined);
          await fetch("/api/push/unsubscribe", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ endpoint }),
          }).catch(() => undefined);
        }
        setEnabled(false);
        setMessage("Alerts are off on this device. You can turn them on again anytime.");
        return;
      }

      const permission = browserAlertPermission();
      if (!canRequestAlertPermission(permission)) {
        setEnabled(false);
        setMessage(
          blockedAlertReason(permission) ??
            "Alerts need a supported browser on HTTPS or localhost.",
        );
        return;
      }

      const result = await Notification.requestPermission();
      if (result !== "granted") {
        setEnabled(false);
        setMessage(
          result === "denied"
            ? NOTIFICATIONS_BLOCKED_REASON
            : "Allow notifications in your browser to turn alerts on.",
        );
        return;
      }

      const configResponse = await fetch("/api/push/config", { cache: "no-store" });
      const configPayload = (await configResponse.json()) as { data?: { publicKey?: string } };
      const publicKey = configPayload.data?.publicKey ?? "";
      const subscription =
        existing ??
        (await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(publicKey),
        }));
      const json = subscription.toJSON();
      await fetch("/api/push/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          subscription: { endpoint: json.endpoint, keys: json.keys },
          orderToken,
          topics,
        }),
      });
      setEnabled(true);
      setMessage("Alerts are on for this device.");
    } catch {
      setMessage("Could not update alerts. Try again after installing the app.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={cn("flex flex-col gap-1", className)}>
      <button
        type="button"
        onClick={() => void toggle()}
        disabled={!ready || busy}
        aria-pressed={enabled}
        className={cn(
          "inline-flex h-10 items-center gap-2 rounded-lg border px-3 text-xs font-semibold transition active:scale-95 disabled:opacity-50",
          enabled
            ? "border-mint/50 bg-mint/15 text-pine dark:text-mint"
            : "border-line bg-surface text-muted hover:border-accent hover:text-text",
        )}
      >
        <BellIcon size={15} />
        {busy ? "Working..." : enabled ? "Alerts on" : label}
      </button>
      <span className="text-[11px] text-muted">{reason}</span>
      {message ? (
        <span className="text-[11px] text-muted" role="status">
          {message}
        </span>
      ) : null}
    </div>
  );
}
