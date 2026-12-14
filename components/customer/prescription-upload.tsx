"use client";

import { useRef, useState } from "react";
import { CameraIcon, CheckIcon } from "@/components/ui/icons";
import { checkoutAttemptKey } from "@/lib/client/checkout-key";
import { cn } from "@/lib/cn";

export function PrescriptionUpload({
  value,
  onChange,
  error,
}: {
  value: string | null;
  onChange: (id: string | null) => void;
  error?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);

  const upload = async (file: File) => {
    setBusy(true);
    setMessage(null);
    try {
      const key = checkoutAttemptKey();
      const tokenResponse = await fetch("/api/prescriptions/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key }),
      });
      const tokenPayload = (await tokenResponse.json()) as
        | { ok: true; data: { token: string } }
        | { ok: false; error: { message: string } };
      if (!tokenResponse.ok || !tokenPayload.ok) {
        throw new Error(
          tokenPayload.ok
            ? "Could not start the upload. Reload and try again."
            : tokenPayload.error.message,
        );
      }

      const body = new FormData();
      body.append("file", file);
      const response = await fetch("/api/prescriptions", {
        method: "POST",
        headers: {
          "x-rx-upload-token": tokenPayload.data.token,
          "x-cdm-checkout-key": key,
        },
        body,
      });
      const payload = (await response.json()) as
        | { ok: true; data: { id: string } }
        | { ok: false; error: { message: string } };
      if (!response.ok || !payload.ok) {
        throw new Error(payload.ok ? "Upload failed." : payload.error.message);
      }
      onChange(payload.data.id);
      setFileName(file.name);
    } catch (caught) {
      onChange(null);
      setFileName(null);
      setMessage(caught instanceof Error ? caught.message : "Upload failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <h3 className="font-display text-sm font-semibold">Prescription</h3>
        <span className="text-xs text-muted">Required for Rx items</span>
      </div>

      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,application/pdf"
        className="sr-only"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void upload(file);
        }}
      />

      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        disabled={busy}
        className={cn(
          "flex items-center gap-3 rounded-xl border border-dashed px-4 py-3 text-left transition",
          value
            ? "border-mint bg-mint/10"
            : "border-line bg-surface hover:border-accent/60",
          busy && "opacity-60",
        )}
      >
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-surface2 text-pine dark:text-mint">
          {value ? <CheckIcon size={20} /> : <CameraIcon size={20} />}
        </span>
        <span className="min-w-0">
          <span className="block text-sm font-medium">
            {busy ? "Uploading…" : value ? "Prescription uploaded" : "Upload prescription photo"}
          </span>
          <span className="block truncate text-xs text-muted">
            {fileName ?? "JPG, PNG, WebP or PDF · up to 5 MB · kept private"}
          </span>
        </span>
      </button>

      <p className="rounded-lg bg-surface2/60 px-3 py-2 text-xs leading-relaxed text-muted">
        <span className="font-medium text-text">What we store:</span> the prescription image you
        choose. <span className="font-medium text-text">Who can see it:</span> only the shop
        pharmacist and authorised shop admin — not delivery staff.{" "}
        <span className="font-medium text-text">How long:</span> kept with your order record for up
        to 8 years, then deleted.
      </p>

      {value ? (
        <button
          type="button"
          onClick={() => {
            onChange(null);
            setFileName(null);
            if (inputRef.current) inputRef.current.value = "";
          }}
          className="self-start text-xs text-muted underline hover:text-accent"
        >
          Remove and upload a different one
        </button>
      ) : null}

      {message ? <p className="text-xs text-accent">{message}</p> : null}
      {error ? <p className="text-xs text-accent">{error}</p> : null}
    </div>
  );
}
