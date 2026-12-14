"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";

const INACTIVE_MESSAGE = "Sharing is only available while this order is out for delivery.";

/** Opt-in GPS sharing from the delivery employee's phone/device. */
export function LocationShare({ orderId, active }: { orderId: string; active: boolean }) {
  // In-memory only: a reload, a new shift or a reopened order always starts off.
  const [sharing, setSharing] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const lastSent = useRef(0);

  useEffect(() => {
    if (!active) {
      setSharing(false);
      setMessage(INACTIVE_MESSAGE);
    } else {
      setMessage((current) => (current === INACTIVE_MESSAGE ? null : current));
    }
  }, [active]);

  useEffect(() => {
    if (!sharing || !active) return;
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setMessage("This device cannot share location. Use a phone with GPS enabled.");
      setSharing(false);
      return;
    }

    const watchId = navigator.geolocation.watchPosition(
      (position) => {
        const now = Date.now();
        if (now - lastSent.current < 10_000) return;
        lastSent.current = now;
        void fetch(`/api/staff/orders/${orderId}/location`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            lat: position.coords.latitude,
            lng: position.coords.longitude,
            accuracy: position.coords.accuracy,
          }),
        })
          .then(async (response) => {
            const payload = (await response.json().catch(() => null)) as
              | { ok?: boolean; error?: { message?: string } }
              | null;
            setMessage(response.ok ? "Live location shared with the customer." : payload?.error?.message ?? "Could not share location.");
          })
          .catch(() => setMessage("Network problem. Retrying on the next GPS update."));
      },
      (error) => {
        setMessage(
          error.code === error.PERMISSION_DENIED
            ? "Allow location permission to share your live position."
            : "Waiting for a GPS fix...",
        );
      },
      { enableHighAccuracy: true, maximumAge: 10_000, timeout: 12_000 },
    );

    return () => navigator.geolocation.clearWatch(watchId);
  }, [sharing, active, orderId]);

  return (
    <div className="flex flex-col items-start gap-1">
      <button
        type="button"
        disabled={!active}
        onClick={() => {
          setMessage(null);
          setSharing((value) => !value);
        }}
        aria-pressed={sharing}
        className={cn(
          "inline-flex min-h-11 items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition active:scale-95 disabled:opacity-40",
          sharing
            ? "border-mint/50 bg-mint/15 text-pine dark:text-mint"
            : "border-line bg-surface2 text-muted hover:border-accent",
        )}
      >
        <span aria-hidden="true">📍</span>
        {sharing ? "Live location on" : "Share live location"}
      </button>
      <span className="text-[11px] text-muted">
        Only shared while this delivery is active. It stops automatically and the trail is not
        kept after the order ends.
      </span>
      {message ? <span className="text-[11px] text-muted">{message}</span> : null}
    </div>
  );
}
