"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { CameraIcon, CloseIcon, MinusIcon, PlusIcon } from "@/components/ui/icons";
import { cn } from "@/lib/cn";

const ZOOM_MIN = 1;
const ZOOM_MAX = 4;
const MAX_OUTPUT_EDGE = 1600;

const ASPECTS = [
  { id: "square", label: "Square", ratio: 1 },
  { id: "portrait", label: "Portrait 4:5", ratio: 4 / 5 },
  { id: "landscape", label: "Landscape 16:9", ratio: 16 / 9 },
  { id: "original", label: "Original", ratio: null },
] as const;

type AspectId = (typeof ASPECTS)[number]["id"];

export type CropApplyResult = { ok: true } | { ok: false; message: string };

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

/**
 * A focused, canvas-backed crop editor for a product photo. The visible stage is
 * the exact crop that gets exported, so owners can drag/zoom what they will see
 * on the product card without any separate preview panel.
 */
export function ImageCropModal({
  src,
  productName,
  onClose,
  onApply,
}: {
  src: string;
  productName: string;
  onClose: () => void;
  onApply: (file: File) => Promise<CropApplyResult>;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const stageHostRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    panX: number;
    panY: number;
  } | null>(null);
  const closeRef = useRef(onClose);
  const applyingRef = useRef(false);

  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [hostSize, setHostSize] = useState({ width: 0, height: 0 });
  const [aspect, setAspect] = useState<AspectId>("original");
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const [applying, setApplying] = useState(false);
  const [applyError, setApplyError] = useState<string | null>(null);

  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    applyingRef.current = applying;
  }, [applying]);

  // Decode the photo once before it can be cropped. Keeping the decoded element
  // also avoids re-requesting it when the canvas is exported.
  useEffect(() => {
    let cancelled = false;
    setImage(null);
    setLoadError(null);
    const element = new Image();
    element.decoding = "async";
    element.onload = () => {
      if (cancelled) return;
      if (!element.naturalWidth || !element.naturalHeight) {
        setLoadError("This photo could not be read for cropping.");
        return;
      }
      setImage(element);
    };
    element.onerror = () => {
      if (!cancelled) {
        setLoadError("This photo could not be loaded. Upload a JPG, PNG or WebP image.");
      }
    };
    element.src = src;
    return () => {
      cancelled = true;
      element.onload = null;
      element.onerror = null;
    };
  }, [src]);

  // Fit the crop stage inside its available space while preserving the chosen
  // aspect ratio. Measuring the host keeps portrait/landscape usable on phones.
  useEffect(() => {
    const host = stageHostRef.current;
    if (!host) return;
    const measure = () => {
      setHostSize({ width: host.clientWidth, height: host.clientHeight });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    return () => observer.disconnect();
  }, []);

  // Focus the dialog, keep Tab inside it, and make Escape close only this crop
  // editor. The capture phase runs before the product editor's bubble listener,
  // so the product editor behind it is never dismissed by this Escape.
  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null;
    const timer = window.setTimeout(() => panelRef.current?.focus(), 30);

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        if (!applyingRef.current) closeRef.current();
        return;
      }
      if (event.key !== "Tab" || !panelRef.current) return;
      const focusable = Array.from(
        panelRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((item) => item.offsetParent !== null);
      if (focusable.length === 0) {
        event.preventDefault();
        panelRef.current.focus();
        return;
      }
      const active = document.activeElement as HTMLElement | null;
      const index = active ? focusable.indexOf(active) : -1;
      if (index === -1) {
        event.preventDefault();
        (event.shiftKey ? focusable[focusable.length - 1] : focusable[0]).focus();
      } else if (event.shiftKey && index === 0) {
        event.preventDefault();
        focusable[focusable.length - 1].focus();
      } else if (!event.shiftKey && index === focusable.length - 1) {
        event.preventDefault();
        focusable[0].focus();
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", onKeyDown, true);
      previousFocus?.focus?.();
    };
  }, []);

  const naturalWidth = image?.naturalWidth ?? 0;
  const naturalHeight = image?.naturalHeight ?? 0;
  const naturalRatio = naturalWidth > 0 && naturalHeight > 0 ? naturalWidth / naturalHeight : 1;
  const activeAspect = ASPECTS.find((item) => item.id === aspect);
  const aspectRatio = activeAspect?.ratio ?? naturalRatio;

  let stageWidth = 0;
  let stageHeight = 0;
  if (hostSize.width > 0 && hostSize.height > 0) {
    if (hostSize.width / hostSize.height > aspectRatio) {
      stageHeight = hostSize.height;
      stageWidth = stageHeight * aspectRatio;
    } else {
      stageWidth = hostSize.width;
      stageHeight = stageWidth / aspectRatio;
    }
  }

  const baseScale =
    image && stageWidth > 0
      ? Math.max(stageWidth / naturalWidth, stageHeight / naturalHeight)
      : 0;
  const scale = baseScale * zoom;
  const displayWidth = naturalWidth * scale;
  const displayHeight = naturalHeight * scale;
  const maxPanX = Math.max(0, (displayWidth - stageWidth) / 2);
  const maxPanY = Math.max(0, (displayHeight - stageHeight) / 2);
  const panX = clamp(pan.x, -maxPanX, maxPanX);
  const panY = clamp(pan.y, -maxPanY, maxPanY);
  const imageLeft = stageWidth / 2 + panX - displayWidth / 2;
  const imageTop = stageHeight / 2 + panY - displayHeight / 2;

  const requestClose = () => {
    if (!applyingRef.current) onClose();
  };

  const reset = () => {
    if (applying) return;
    setAspect("original");
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setApplyError(null);
  };

  const chooseAspect = (next: AspectId) => {
    if (applying) return;
    setAspect(next);
    setPan({ x: 0, y: 0 });
  };

  const changeZoom = (next: number) => {
    if (applying) return;
    const level = clamp(Math.round(next * 100) / 100, ZOOM_MIN, ZOOM_MAX);
    const nextScale = baseScale * level;
    const nextMaxPanX = Math.max(0, (naturalWidth * nextScale - stageWidth) / 2);
    const nextMaxPanY = Math.max(0, (naturalHeight * nextScale - stageHeight) / 2);
    setPan((current) => ({
      x: clamp(current.x, -nextMaxPanX, nextMaxPanX),
      y: clamp(current.y, -nextMaxPanY, nextMaxPanY),
    }));
    setZoom(level);
  };

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!image || applying) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const target = event.currentTarget;
    target.focus({ preventScroll: true });
    target.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      panX,
      panY,
    };
    setDragging(true);
    event.preventDefault();
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    setPan({
      x: clamp(drag.panX + event.clientX - drag.startX, -maxPanX, maxPanX),
      y: clamp(drag.panY + event.clientY - drag.startY, -maxPanY, maxPanY),
    });
    event.preventDefault();
  };

  const endDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const onStageKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!image || applying) return;
    const step = event.shiftKey ? 24 : 8;
    let dx = 0;
    let dy = 0;
    if (event.key === "ArrowLeft") dx = -step;
    else if (event.key === "ArrowRight") dx = step;
    else if (event.key === "ArrowUp") dy = -step;
    else if (event.key === "ArrowDown") dy = step;
    else return;
    event.preventDefault();
    setPan({
      x: clamp(panX + dx, -maxPanX, maxPanX),
      y: clamp(panY + dy, -maxPanY, maxPanY),
    });
  };

  const exportCrop = async (): Promise<Blob> => {
    if (!image || stageWidth <= 0 || stageHeight <= 0 || scale <= 0) {
      throw new Error("The photo is still loading. Try again in a moment.");
    }
    const sourceX = clamp(
      naturalWidth / 2 - (stageWidth / 2 + panX) / scale,
      0,
      Math.max(0, naturalWidth - stageWidth / scale),
    );
    const sourceY = clamp(
      naturalHeight / 2 - (stageHeight / 2 + panY) / scale,
      0,
      Math.max(0, naturalHeight - stageHeight / scale),
    );
    const sourceWidth = Math.min(stageWidth / scale, naturalWidth - sourceX);
    const sourceHeight = Math.min(stageHeight / scale, naturalHeight - sourceY);
    const outputScale = Math.min(1, MAX_OUTPUT_EDGE / Math.max(sourceWidth, sourceHeight));
    const outputWidth = Math.max(1, Math.round(sourceWidth * outputScale));
    const outputHeight = Math.max(1, Math.round(sourceHeight * outputScale));

    const canvas = document.createElement("canvas");
    canvas.width = outputWidth;
    canvas.height = outputHeight;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Your browser could not prepare the cropped photo.");

    // JPEG has no alpha channel; fill white so photos never export black edges.
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, outputWidth, outputHeight);
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    context.drawImage(image, sourceX, sourceY, sourceWidth, sourceHeight, 0, 0, outputWidth, outputHeight);

    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, "image/jpeg", 0.9);
    });
    if (!blob) throw new Error("Your browser could not export the cropped photo.");
    return blob;
  };

  const apply = async () => {
    if (!image || applying || applyingRef.current) return;
    setApplying(true);
    applyingRef.current = true;
    setApplyError(null);
    try {
      const blob = await exportCrop();
      const file = new File([blob], `product-crop-${Date.now()}.jpg`, { type: "image/jpeg" });
      const result = await onApply(file);
      if (!result.ok) {
        setApplyError(result.message);
        setApplying(false);
        applyingRef.current = false;
        return;
      }
      onClose();
    } catch (caught) {
      setApplyError(caught instanceof Error ? caught.message : "Could not crop this photo.");
      setApplying(false);
      applyingRef.current = false;
    }
  };

  return (
    <div
      data-lenis-prevent
      className="fixed inset-0 z-[60] flex items-end justify-center sm:items-center sm:p-6"
    >
      <div className="absolute inset-0 bg-black/80 backdrop-blur-md admin-fade-in" aria-hidden="true" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="crop-photo-title"
        tabIndex={-1}
        className="admin-pop-in relative flex max-h-[94dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-2xl border border-line bg-surface shadow-2xl outline-none sm:rounded-2xl"
      >
        <div className="flex shrink-0 items-start gap-2.5 border-b border-line px-3 py-3 sm:gap-3 sm:px-4 sm:py-3.5">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-violet/25 bg-violet/10 text-violet sm:h-10 sm:w-10 sm:rounded-xl">
            <CameraIcon size={18} className="h-4 w-4 sm:h-[18px] sm:w-[18px]" />
          </span>
          <div className="min-w-0">
            <p className="text-[9px] font-semibold uppercase tracking-[0.18em] text-muted sm:text-[10px]">Crop photo</p>
            <h2 id="crop-photo-title" className="truncate font-display text-base font-bold sm:text-lg">
              Adjust the product photo
            </h2>
            <p className="mt-0.5 truncate text-[10px] text-muted sm:text-[11px]">{productName}</p>
          </div>
          <button
            type="button"
            onClick={requestClose}
            disabled={applying}
            aria-label="Close crop editor"
            className="ml-auto grid h-11 w-11 shrink-0 place-items-center rounded-lg border border-line bg-surface2 text-muted transition hover:text-text disabled:opacity-50"
          >
            <CloseIcon size={15} />
          </button>
        </div>

        <div data-lenis-prevent className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <div className="p-3 sm:p-4">
            <div
              ref={stageHostRef}
              className="relative flex h-[clamp(150px,32dvh,380px)] w-full items-center justify-center overflow-hidden rounded-xl border border-line bg-black/45 sm:h-[clamp(180px,40dvh,380px)]"
            >
              {image ? (
                <div
                  role="group"
                  aria-label="Crop area. Drag the photo or use arrow keys to reposition."
                  aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight"
                  tabIndex={0}
                  onPointerDown={onPointerDown}
                  onPointerMove={onPointerMove}
                  onPointerUp={endDrag}
                  onPointerCancel={endDrag}
                  onLostPointerCapture={endDrag}
                  onKeyDown={onStageKeyDown}
                  className={cn(
                    "relative shrink-0 touch-none select-none overflow-hidden rounded-lg bg-surface2 shadow-[0_18px_40px_-24px_rgba(0,0,0,0.9)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/70",
                    dragging ? "cursor-grabbing" : "cursor-grab",
                  )}
                  style={{ width: stageWidth, height: stageHeight }}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={src}
                    alt=""
                    draggable={false}
                    className="pointer-events-none absolute max-w-none select-none"
                    style={{
                      width: displayWidth,
                      height: displayHeight,
                      left: imageLeft,
                      top: imageTop,
                    }}
                  />
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 z-20 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.34)]"
                  >
                    <span className="absolute inset-y-0 left-1/3 w-px bg-white/25" />
                    <span className="absolute inset-y-0 left-2/3 w-px bg-white/25" />
                    <span className="absolute inset-x-0 top-1/3 h-px bg-white/25" />
                    <span className="absolute inset-x-0 top-2/3 h-px bg-white/25" />
                    <span className="absolute left-2 top-2 h-4 w-4 border-l-2 border-t-2 border-white/80" />
                    <span className="absolute right-2 top-2 h-4 w-4 border-r-2 border-t-2 border-white/80" />
                    <span className="absolute bottom-2 left-2 h-4 w-4 border-b-2 border-l-2 border-white/80" />
                    <span className="absolute bottom-2 right-2 h-4 w-4 border-b-2 border-r-2 border-white/80" />
                  </div>
                </div>
              ) : (
                <div className="grid h-full w-full place-items-center px-6 text-center">
                  <p className="text-xs text-muted">{loadError ?? "Loading photo…"}</p>
                </div>
              )}
            </div>
            <p className="mt-2 text-center text-[10px] text-muted">
              Drag the photo to reposition it. Arrow keys nudge the frame when it is focused.
            </p>

            <div className="mt-2.5 rounded-xl border border-line bg-surface2/50 p-2.5 sm:mt-3 sm:p-3">
              <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                <span className="text-[9px] font-semibold uppercase tracking-[0.14em] text-muted sm:text-[10px]">Aspect</span>
                <div role="group" aria-label="Crop aspect ratio" className="flex flex-wrap gap-1 sm:gap-1.5">
                  {ASPECTS.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      aria-pressed={aspect === item.id}
                      disabled={applying}
                      onClick={() => chooseAspect(item.id)}
                      className={cn(
                        "inline-flex min-h-11 items-center whitespace-nowrap rounded-md border px-2 py-1 text-[10px] font-medium transition disabled:opacity-50 sm:rounded-lg sm:px-2.5 sm:py-1.5 sm:text-[11px]",
                        aspect === item.id
                          ? "border-accent bg-accent/10 text-accent"
                          : "border-line bg-surface text-muted hover:border-accent/40 hover:text-text",
                      )}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="mt-2.5 flex items-center gap-1.5 border-t border-line/70 pt-2.5 sm:mt-3 sm:gap-2 sm:pt-3">
                <span className="shrink-0 text-[9px] font-semibold uppercase tracking-[0.14em] text-muted sm:text-[10px]">Zoom</span>
                <button
                  type="button"
                  onClick={() => changeZoom(zoom - 0.1)}
                  disabled={applying || zoom <= ZOOM_MIN}
                  aria-label="Zoom out"
                  className="grid h-11 w-11 shrink-0 place-items-center rounded-md border border-line bg-surface text-muted transition hover:border-accent/40 hover:text-text disabled:opacity-40 sm:rounded-lg"
                >
                  <MinusIcon size={13} />
                </button>
                <input
                  type="range"
                  min={ZOOM_MIN}
                  max={ZOOM_MAX}
                  step={0.01}
                  value={zoom}
                  disabled={applying}
                  onChange={(event) => changeZoom(Number(event.target.value))}
                  aria-label="Zoom"
                  className="h-1.5 min-w-0 flex-1 accent-accent disabled:opacity-40"
                />
                <button
                  type="button"
                  onClick={() => changeZoom(zoom + 0.1)}
                  disabled={applying || zoom >= ZOOM_MAX}
                  aria-label="Zoom in"
                  className="grid h-11 w-11 shrink-0 place-items-center rounded-md border border-line bg-surface text-muted transition hover:border-accent/40 hover:text-text disabled:opacity-40 sm:rounded-lg"
                >
                  <PlusIcon size={13} />
                </button>
                <span className="w-8 shrink-0 text-right font-mono text-[9px] text-muted sm:w-10 sm:text-[10px]">
                  {Math.round(zoom * 100)}%
                </span>
              </div>
            </div>

            {applyError ? (
              <div role="alert" className="mt-3 rounded-lg border border-coral/40 bg-coral/10 px-3 py-2 text-xs text-coral">
                {applyError}
              </div>
            ) : null}
          </div>
        </div>

        <div className="flex shrink-0 items-center justify-between gap-1.5 border-t border-line bg-surface2/60 px-3 py-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom))] sm:gap-2 sm:px-4 sm:py-3">
          <Button size="sm" variant="ghost" onClick={reset} disabled={applying || !image}>
            Reset
          </Button>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" onClick={requestClose} disabled={applying}>
              Cancel
            </Button>
            <Button
              size="sm"
              onClick={() => void apply()}
              disabled={applying || !image || Boolean(loadError)}
            >
              {applying ? "Applying…" : "Apply crop"}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
