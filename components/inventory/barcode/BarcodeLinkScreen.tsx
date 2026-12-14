"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  clearConflict,
  createBarcodeLinkState,
  currentItem,
  generateInternalCode,
  markConflict,
  markLinked,
  progressOf,
  resumeSkipped,
  skipCurrent,
  validateBarcodeInput,
  type BarcodeLinkItemView,
  type BarcodeLinkState,
} from "@/lib/inventory/barcode-link";
import { buildShelfLabelHtml } from "@/lib/print/label";
import { thumbPathsFor } from "@/lib/inventory/catalog-sync";

class ApiError extends Error {
  status: number;
  body: Record<string, unknown> | null;
  constructor(message: string, status: number, body: Record<string, unknown> | null) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok) {
    throw new ApiError(
      (body?.error as string | undefined) ?? `Failed (${res.status})`,
      res.status,
      body
    );
  }
  return body as T;
}

interface SnapshotResponse {
  next: BarcodeLinkItemView | null;
  items: BarcodeLinkItemView[];
  linked: number;
  total: number;
  remaining: number;
  progressLabel: string;
}

function inr(paise: number): string {
  return `₹${(paise / 100).toFixed(2)}`;
}

function imageSrcFor(item: BarcodeLinkItemView): string | null {
  if (item.sourceProductId) return thumbPathsFor(item.sourceProductId).thumb320Path;
  return item.imagePath;
}

/**
 * Main item image with explicit dimensions (the 4:3 frame reserves the
 * space, so no layout shift), async decoding, and a one-step fallback to
 * the original catalogue image when the generated thumb is missing.
 * Above the fold, so intentionally not lazy-loaded.
 */
function LinkItemImage({
  src,
  fallback,
  name,
}: {
  src: string | null;
  fallback: string | null;
  name: string;
}) {
  const [currentSrc, setCurrentSrc] = useState<string | null>(src);

  useEffect(() => {
    setCurrentSrc(src);
  }, [src]);

  if (!currentSrc) {
    return <span className="px-4 text-center text-sm text-text-muted">No catalogue image</span>;
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={currentSrc}
      alt={name}
      width={320}
      height={240}
      decoding="async"
      onError={() => setCurrentSrc(fallback && fallback !== currentSrc ? fallback : null)}
      className="max-h-full w-full object-contain"
    />
  );
}

/** BarcodeDetector is not in the TS dom lib yet; feature-detect it. */
type DetectorLike = {
  detect: (source: HTMLVideoElement) => Promise<Array<{ rawValue: string }>>;
};
function getBarcodeDetectorCtor(): (new (opts?: unknown) => DetectorLike) | null {
  const ctor = (window as unknown as { BarcodeDetector?: new (o?: unknown) => DetectorLike })
    .BarcodeDetector;
  return ctor ?? null;
}

export function BarcodeLinkScreen() {
  const [state, setState] = useState<BarcodeLinkState | null>(null);
  const [loading, setLoading] = useState(true);
  const [unauthorized, setUnauthorized] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [nameDraft, setNameDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [cameraSupported, setCameraSupported] = useState(false);
  const [cameraOn, setCameraOn] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const current = state ? currentItem(state) : null;
  const progress = state ? progressOf(state) : null;

  const focusInput = useCallback(() => {
    window.setTimeout(() => inputRef.current?.focus(), 0);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const snapshot = await api<SnapshotResponse>("/inventory/barcodes/link");
        if (cancelled) return;
        setState(createBarcodeLinkState(snapshot.items));
      } catch (err) {
        if (cancelled) return;
        if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
          setUnauthorized(true);
        } else {
          setError(err instanceof Error ? err.message : "Could not load the barcode queue.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    setCameraSupported(getBarcodeDetectorCtor() !== null);
  }, []);

  useEffect(() => {
    if (current) setNameDraft(current.name);
  }, [current?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!loading && current) focusInput();
  }, [loading, current?.id, focusInput]); // eslint-disable-line react-hooks/exhaustive-deps

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setCameraOn(false);
  }, []);

  useEffect(() => stopCamera, [stopCamera]);

  const save = useCallback(
    async (rawCode: string) => {
      if (!state || !current) return;
      const validation = validateBarcodeInput(rawCode);
      if (!validation.ok) {
        setError(validation.message);
        focusInput();
        return;
      }
      setBusy(true);
      setError(null);
      try {
        const body = await api<{ item: BarcodeLinkItemView; code: string }>(
          "/inventory/barcodes/link",
          {
            method: "POST",
            body: JSON.stringify({
              itemId: current.id,
              code: validation.raw,
              name: nameDraft.trim() && nameDraft.trim() !== current.name ? nameDraft.trim() : undefined,
            }),
          }
        );
        setState((prev) => (prev ? markLinked(prev, current.id, body.code) : prev));
        setCode("");
      } catch (err) {
        if (err instanceof ApiError && err.status === 409) {
          const conflictName =
            (err.body?.conflictingItemName as string | undefined) ?? "another item";
          const conflictId = (err.body?.conflictingItemId as string | undefined) ?? "";
          setState((prev) =>
            prev
              ? markConflict(prev, {
                  code: validation.code,
                  itemId: current.id,
                  conflictingItemId: conflictId,
                  conflictingItemName: conflictName,
                })
              : prev
          );
        } else {
          setError(err instanceof Error ? err.message : "Could not save the barcode.");
        }
      } finally {
        setBusy(false);
        focusInput();
      }
    },
    [state, current, nameDraft, focusInput]
  );

  const skip = useCallback(() => {
    setState((prev) => (prev ? skipCurrent(prev) : prev));
    setCode("");
    setError(null);
    focusInput();
  }, [focusInput]);

  const printInternalLabel = useCallback(
    (forCode: string) => {
      if (!current) return;
      const html = buildShelfLabelHtml(
        {
          itemName: current.name,
          barcode: forCode,
          mrpPaise: current.mrpPaise,
          hsn: current.hsn || "—",
          gstRateBps: current.gstRateBps,
          copies: 1,
        },
        { name: "Campus Drugs Mart", addressLines: [], gstin: null, phone: null }
      );
      const win = window.open("", "_blank", "width=600,height=400");
      if (win) {
        win.document.write(html);
        win.document.close();
      } else {
        setError("Popup blocked: allow popups to print the internal label.");
      }
    },
    [current]
  );

  const useInternalCode = useCallback(() => {
    if (!state || !current) return;
    const used = state.items.flatMap((i) => i.barcodes);
    const generated = generateInternalCode(used);
    setCode(generated);
    printInternalLabel(generated);
    focusInput();
  }, [state, current, printInternalLabel, focusInput]);

  const startCamera = useCallback(async () => {
    const Ctor = getBarcodeDetectorCtor();
    if (!Ctor || !navigator.mediaDevices?.getUserMedia) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" },
      });
      streamRef.current = stream;
      setCameraOn(true);
      const video = videoRef.current;
      if (!video) return;
      video.srcObject = stream;
      await video.play().catch(() => undefined);
      const detector = new Ctor();
      let stopped = false;
      const tick = async () => {
        if (stopped || !streamRef.current) return;
        try {
          const results = await detector.detect(video);
          const value = results[0]?.rawValue;
          if (value) {
            stopped = true;
            stopCamera();
            setCode(value);
            void save(value);
            return;
          }
        } catch {
          /* keep trying until the owner stops the camera */
        }
        window.setTimeout(() => void tick(), 250);
      };
      void tick();
    } catch {
      setError("Camera could not be opened. Type or scan the code instead.");
      setCameraOn(false);
    }
  }, [save, stopCamera]);

  if (loading) {
    return <div className="flex min-h-dvh items-center justify-center text-sm text-text-muted">Loading barcode queue…</div>;
  }
  if (unauthorized) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-4 px-6 text-center">
        <h1 className="font-display text-2xl font-extrabold">Link barcodes</h1>
        <p className="text-sm text-text-muted">
          Sign in as owner first (owner login, or a manager PIN at{" "}
          <a className="font-semibold underline" href="/counter">/counter</a>), then return here.
        </p>
      </main>
    );
  }
  if (!state || !progress) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-4 px-6 text-center">
        <h1 className="font-display text-2xl font-extrabold">Link barcodes</h1>
        <p role="alert" className="text-sm text-coral">{error ?? "Could not load the queue."}</p>
      </main>
    );
  }

  const conflict = state.conflict;
  const imgSrc = current ? imageSrcFor(current) : null;
  const nextSeqCode = generateInternalCode(state.items.flatMap((i) => i.barcodes));

  return (
    <div className="min-h-dvh bg-surface text-text">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-surface-elevated px-4 py-3">
        <div>
          <h1 className="font-display text-lg font-extrabold">Link barcodes</h1>
          <p className="text-xs font-semibold text-text-muted" aria-live="polite">
            {progress.label}
            {progress.skipped > 0 ? ` · ${progress.skipped} skipped` : ""}
          </p>
        </div>
        <div className="flex gap-2">
          <a href="/inventory" className="inline-flex h-11 items-center rounded-xl border border-border px-4 text-xs font-semibold">
            Inventory
          </a>
          <a href="/counter" className="inline-flex h-11 items-center rounded-xl border border-border px-4 text-xs font-semibold">
            Go to counter
          </a>
        </div>
      </header>
      <div className="h-1.5 bg-surface-subtle" role="progressbar" aria-valuenow={progress.linked} aria-valuemax={progress.total}>
        <div
          className="h-full bg-pine transition-all"
          style={{ width: `${progress.total ? Math.round((progress.linked / progress.total) * 100) : 0}%` }}
        />
      </div>

      <main className="mx-auto max-w-2xl space-y-4 p-4">
        {error ? (
          <p role="alert" className="rounded-xl border border-coral/50 bg-coral/10 px-3 py-2 text-xs font-semibold">
            {error}
          </p>
        ) : null}

        {!current ? (
          <section className="rounded-2xl border border-border bg-surface-elevated p-6 text-center">
            {progress.remaining === 0 ? (
              <>
                <h2 className="font-display text-xl font-bold">All items linked</h2>
                <p className="mt-2 text-sm text-text-muted">{progress.label}. Every item has a barcode.</p>
              </>
            ) : (
              <>
                <h2 className="font-display text-xl font-bold">Queue paused</h2>
                <p className="mt-2 text-sm text-text-muted">
                  {progress.skipped} item(s) skipped. Resume to go through them again.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setState((prev) => (prev ? resumeSkipped(prev) : prev));
                    focusInput();
                  }}
                  className="mt-4 inline-flex h-11 items-center rounded-xl bg-coral px-5 text-xs font-bold text-ink"
                >
                  Resume skipped items
                </button>
              </>
            )}
          </section>
        ) : (
          <>
            <section className="overflow-hidden rounded-2xl border border-border bg-surface-elevated">
              <div className="flex aspect-[4/3] max-h-80 w-full items-center justify-center bg-surface-subtle">
                <LinkItemImage src={imgSrc} fallback={current.imagePath} key={current.id} name={current.name} />
              </div>
              <div className="space-y-1 p-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-text-muted">
                  Next item without a barcode
                </p>
                <h2 className="font-display text-xl font-extrabold">{current.name}</h2>
                <p className="font-mono text-xs text-text-muted">
                  {inr(current.mrpPaise)}
                  {current.categoryName ? ` · ${current.categoryName}` : ""}
                  {current.gstRateBps > 0 ? ` · GST ${current.gstRateBps / 100}%` : " · GST needs review"}
                </p>
              </div>
            </section>

            {/* Always mounted (hidden when off) so the ref exists before getUserMedia resolves. */}
            <section
              className={`overflow-hidden rounded-2xl border border-border bg-surface-elevated ${cameraOn ? "" : "hidden"}`}
              aria-hidden={!cameraOn}
            >
              <video ref={videoRef} className="aspect-video w-full bg-black" muted playsInline />
              <button
                type="button"
                onClick={stopCamera}
                className="m-3 inline-flex h-11 items-center rounded-xl border border-border px-4 text-xs font-semibold"
              >
                Stop camera
              </button>
            </section>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void save(code);
              }}
              className="space-y-3 rounded-2xl border border-border bg-surface-elevated p-4"
            >
              <label className="block">
                <span className="mb-1 block text-xs font-semibold text-text-muted">Item name (edit panel)</span>
                <input
                  value={nameDraft}
                  onChange={(e) => setNameDraft(e.target.value)}
                  className="h-11 w-full rounded-xl border border-border bg-surface px-3 text-sm"
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-semibold text-text-muted">
                  Scan or type a barcode / QR code (4–64 characters)
                </span>
                <input
                  ref={inputRef}
                  autoFocus
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder="Scan now…"
                  className="h-14 w-full rounded-xl border-2 border-border bg-surface px-3 font-mono text-lg"
                  aria-describedby="barcode-help"
                />
              </label>
              <p id="barcode-help" className="text-[11px] text-text-muted">
                Pressing Enter saves and jumps to the next item. Any EAN, Code128 or QR text works.
              </p>
              <div className="flex flex-wrap gap-2">
                <button type="submit" disabled={busy} className="inline-flex h-12 flex-1 items-center justify-center rounded-xl bg-coral px-5 text-sm font-bold text-ink disabled:opacity-50">
                  {busy ? "Saving…" : "Save & next"}
                </button>
                <button type="button" onClick={skip} disabled={busy} className="inline-flex h-12 items-center rounded-xl border border-border px-5 text-sm font-semibold disabled:opacity-50">
                  Skip
                </button>
                {cameraSupported && !cameraOn ? (
                  <button type="button" onClick={() => void startCamera()} className="inline-flex h-12 items-center rounded-xl border border-border px-4 text-sm font-semibold">
                    Camera scan
                  </button>
                ) : null}
              </div>
              <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
                <button
                  type="button"
                  onClick={useInternalCode}
                  className="inline-flex h-11 items-center rounded-xl border border-border px-4 text-xs font-semibold"
                >
                  Use internal code {nextSeqCode}
                </button>
                <span className="text-[11px] text-text-muted">
                  Fills the box with a printable CDM label code — press Save &amp; next to link it.
                </span>
              </div>
            </form>
          </>
        )}
      </main>

      {conflict && current ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4" role="dialog" aria-modal="true" aria-labelledby="barcode-conflict-title">
          <div className="w-full max-w-md rounded-2xl bg-surface-elevated p-5 shadow-xl">
            <h2 id="barcode-conflict-title" className="font-display text-lg font-bold">
              This code is already in use
            </h2>
            <p className="mt-2 text-sm text-text-muted">
              <span className="font-mono font-semibold text-text">{conflict.code}</span> already belongs to{" "}
              <span className="font-semibold text-text">{conflict.conflictingItemName}</span>. It was not
              saved to {current.name}.
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  setState((prev) => (prev ? clearConflict(prev) : prev));
                  setCode("");
                  focusInput();
                }}
                className="inline-flex h-11 flex-1 items-center justify-center rounded-xl bg-coral px-4 text-xs font-bold text-ink"
              >
                Enter a different code
              </button>
              <button
                type="button"
                onClick={() => {
                  setState((prev) => (prev ? clearConflict(prev) : prev));
                  skip();
                }}
                className="inline-flex h-11 items-center rounded-xl border border-border px-4 text-xs font-semibold"
              >
                Skip this item
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
