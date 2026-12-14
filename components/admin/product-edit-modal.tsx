"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonClass } from "@/components/ui/button";
import {
  BoxIcon,
  CameraIcon,
  CloseIcon,
  TrashIcon,
  UploadIcon,
} from "@/components/ui/icons";
import { ProductImage } from "@/components/ui/product-image";
import { apiRequest } from "@/hooks/useApi";
import { cn } from "@/lib/cn";
import type { Category, Product } from "@/types";
import { ImageCropModal } from "./image-crop-modal";

const field =
  "h-11 w-full rounded-lg border border-line bg-surface2 px-3 text-sm outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15";

/**
 * Blank price/MRP/stock text must be an explicit error, never a silent 0
 * (Number("") === 0 would otherwise save a free product). Returns integer
 * paise for money fields, or null when any field is blank/non-finite.
 */
export function parseDraftMoneyFields(draft: { price: string; mrp: string; stockQty: string }):
  | { price: number; mrp: number; stock: number }
  | null {
  if (!draft.price.trim() || !draft.mrp.trim() || !draft.stockQty.trim()) return null;
  const price = Math.round(Number(draft.price) * 100);
  const mrp = Math.round(Number(draft.mrp) * 100);
  const stock = Number(draft.stockQty);
  if (!Number.isFinite(price) || !Number.isFinite(mrp) || !Number.isFinite(stock)) return null;
  return { price, mrp, stock };
}

type Draft = {
  name: string;
  categoryId: string;
  description: string;
  tags: string;
  price: string;
  mrp: string;
  unit: string;
  stockQty: string;
  inStock: boolean;
  rxRequired: boolean;
  isBestseller: boolean;
  archived: boolean;
  imageUrl: string;
};

type UploadOutcome =
  | { ok: true; url: string }
  | { ok: false; message: string };

type UploadPayload = {
  ok?: boolean;
  data?: { url?: string };
  error?: { message?: string };
};

export function ProductEditModal({
  product,
  categories,
  onClose,
  onSaved,
}: {
  product: Product;
  categories: Category[] | { id: string; name: string }[];
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const firstFieldRef = useRef<HTMLInputElement>(null);
  const cropOpenRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [cropOpen, setCropOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>({
    name: product.name,
    categoryId: product.categoryId,
    description: product.description,
    tags: product.tags.join(", "),
    price: (product.price / 100).toFixed(2),
    mrp: (product.mrp / 100).toFixed(2),
    unit: product.unit,
    stockQty: String(product.stockQty),
    inStock: product.inStock,
    rxRequired: product.rxRequired,
    isBestseller: product.isBestseller,
    archived: product.archived,
    imageUrl: product.imageUrl ?? "",
  });

  const set = (patch: Partial<Draft>) => setDraft((current) => ({ ...current, ...patch }));
  const openCrop = () => {
    cropOpenRef.current = true;
    setCropOpen(true);
  };
  const closeCrop = useCallback(() => {
    cropOpenRef.current = false;
    setCropOpen(false);
  }, []);

  // Lock the page for the editor's lifetime. The nested crop dialog deliberately
  // does not touch body overflow: this editor owns the lock, so closing the crop
  // layer never leaves the page in a half-locked state.
  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    const previousFocus = document.activeElement as HTMLElement | null;
    document.body.style.overflow = "hidden";
    const timer = window.setTimeout(() => firstFieldRef.current?.focus(), 30);
    return () => {
      window.clearTimeout(timer);
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus?.();
    };
  }, []);

  // Trap Tab and handle Escape only while the crop dialog is closed. The crop
  // dialog uses a capture-phase Escape handler, so its Escape never reaches here.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (cropOpenRef.current) return;
      if (event.key === "Escape") {
        event.preventDefault();
        // Never abandon a save/upload mid-flight: the request would still
        // land server-side while the owner thinks nothing happened.
        if (busy || uploading) return;
        onClose();
        return;
      }
      if (event.key !== "Tab" || !panelRef.current) return;
      const focusable = Array.from(
        panelRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((item) => item.offsetParent !== null);
      if (focusable.length === 0) return;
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
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, busy, uploading]);

  const uploadFile = async (file: File): Promise<UploadOutcome> => {
    try {
      const body = new FormData();
      body.append("file", file);
      body.append("slug", product.slug);
      const response = await fetch("/api/admin/uploads/product-image", { method: "POST", body });
      let payload: UploadPayload | null = null;
      try {
        payload = (await response.json()) as UploadPayload;
      } catch {
        payload = null;
      }
      if (!response.ok || !payload?.ok || !payload.data?.url) {
        return { ok: false, message: payload?.error?.message ?? "Upload failed." };
      }
      return { ok: true, url: payload.data.url };
    } catch (caught) {
      return {
        ok: false,
        message: caught instanceof Error ? caught.message : "Could not upload the photo.",
      };
    }
  };

  const upload = async (file: File) => {
    if (uploading || busy) return;
    setUploading(true);
    setError(null);
    const result = await uploadFile(file);
    setUploading(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    set({ imageUrl: result.url });
  };

  const applyCrop = async (file: File) => {
    if (uploading || busy) return { ok: false, message: "Please wait for the current upload to finish." } as const;
    setUploading(true);
    setError(null);
    const result = await uploadFile(file);
    setUploading(false);
    if (!result.ok) {
      setError(result.message);
      return result;
    }
    set({ imageUrl: result.url });
    return { ok: true } as const;
  };

  const removeImage = () => {
    if (uploading || busy) return;
    set({ imageUrl: "" });
  };

  const savingRef = useRef(false);

  const save = async () => {
    if (savingRef.current || busy || uploading) return;
    setError(null);
    const money = parseDraftMoneyFields(draft);
    if (!money) return setError("Enter a selling price, MRP and stock quantity.");
    const { price, mrp, stock } = money;
    if (draft.name.trim().length < 2) return setError("Product name must be at least 2 characters.");
    if (!draft.categoryId) return setError("Choose a category.");
    if (price < 0) return setError("Enter a valid selling price.");
    if (mrp < 0) return setError("Enter a valid MRP.");
    if (price > mrp) return setError("Selling price cannot be higher than MRP.");
    if (!Number.isInteger(stock) || stock < 0) return setError("Stock must be a whole number.");

    savingRef.current = true;
    setBusy(true);
    const result = await apiRequest<{ product: Product }>(`/api/admin/products/${product.id}`, "PATCH", {
      name: draft.name.trim(),
      categoryId: draft.categoryId,
      description: draft.description.trim(),
      tags: draft.tags.split(",").map((tag) => tag.trim()).filter(Boolean),
      price,
      mrp,
      unit: draft.unit.trim(),
      stockQty: stock,
      inStock: draft.inStock,
      rxRequired: draft.rxRequired,
      isBestseller: draft.isBestseller,
      archived: draft.archived,
      imageUrl: draft.imageUrl || null,
    });
    savingRef.current = false;
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    onSaved(`Saved “${draft.name.trim()}”.`);
    onClose();
  };

  const destroy = async () => {
    if (busy || uploading || savingRef.current) return;
    if (!window.confirm(`Delete “${product.name}”? This cannot be undone.`)) return;
    savingRef.current = true;
    setBusy(true);
    const result = await apiRequest(`/api/admin/products/${product.id}`, "DELETE");
    savingRef.current = false;
    setBusy(false);
    if (!result.ok) return setError(result.message);
    onSaved(`Deleted “${product.name}”.`);
    onClose();
  };

  const preview = {
    ...product,
    imageUrl: draft.imageUrl || null,
  };
  // Admin category lists contain active categories only. Keep the product's
  // current category visible instead of silently showing (and saving) the
  // first active option when the current category is deactivated.
  const currentCategoryMissing = !categories.some((category) => category.id === product.categoryId);

  return (
    <>
      <div
        data-lenis-prevent
        className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-6"
        role="dialog"
        aria-modal="true"
        aria-labelledby="edit-product-title"
      >
        <div className="absolute inset-0 bg-black/75 backdrop-blur-md admin-fade-in" aria-hidden="true" />
        <div
          ref={panelRef}
          className="admin-pop-in relative flex max-h-[94dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl border border-line bg-surface shadow-2xl sm:max-h-[92dvh] sm:rounded-2xl"
        >
          <div className="flex shrink-0 items-start gap-2.5 border-b border-line px-3 py-3 sm:gap-3 sm:px-4 sm:py-3.5">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-violet/25 bg-violet/10 text-violet sm:h-10 sm:w-10 sm:rounded-xl">
              <BoxIcon size={18} className="h-4 w-4 sm:h-[18px] sm:w-[18px]" />
            </span>
            <div className="min-w-0">
              <p className="text-[9px] font-semibold uppercase tracking-[0.18em] text-muted sm:text-[10px]">Edit product</p>
              <h2 id="edit-product-title" className="truncate font-display text-base font-bold sm:text-lg">
                {product.name}
              </h2>
              <p className="mt-0.5 truncate text-[10px] text-muted sm:text-[11px]">
                Live product changes · {product.slug}
              </p>
            </div>
            {product.archived ? <Badge tone="neutral" className="ml-auto hidden sm:inline-flex">Archived</Badge> : null}
            <button
              type="button"
              onClick={onClose}
              disabled={busy || uploading}
              aria-label="Close editor"
              className="ml-auto grid h-11 w-11 shrink-0 place-items-center rounded-lg border border-line bg-surface2 text-muted transition hover:text-text"
            >
              <CloseIcon size={15} />
            </button>
          </div>

          <div data-lenis-prevent className="scroll-slim min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain">
            <div className="grid gap-3 p-3 sm:grid-cols-[148px_minmax(0,1fr)] sm:gap-4 sm:p-4">
              <div className="flex items-center gap-3 sm:flex-col sm:items-stretch sm:gap-2">
                {draft.imageUrl ? (
                  <div className="group relative h-20 w-20 shrink-0 overflow-hidden rounded-lg border border-line bg-surface2 transition hover:border-accent/60 sm:aspect-square sm:h-auto sm:w-full sm:rounded-xl">
                    <ProductImage product={preview} eager fit="contain" className="h-full w-full" />
                    <button
                      type="button"
                      onClick={openCrop}
                      disabled={uploading || busy}
                      aria-label={`Crop photo for ${draft.name.trim() || product.name}`}
                      aria-haspopup="dialog"
                      title="Crop photo"
                      className="absolute inset-0 z-20 flex cursor-pointer items-start justify-end rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/50 disabled:cursor-not-allowed"
                    >
                      <span className="pointer-events-none m-1.5 inline-flex items-center gap-1 rounded-md bg-black/65 px-1.5 py-1 text-[9px] font-semibold uppercase tracking-wide text-white/90">
                        <CameraIcon size={10} /> Crop
                      </span>
                    </button>
                  </div>
                ) : (
                  <div className="relative h-20 w-20 shrink-0 overflow-hidden rounded-lg border border-dashed border-line bg-surface2 sm:aspect-square sm:h-auto sm:w-full sm:rounded-xl">
                    <ProductImage product={preview} eager className="h-full w-full" />
                  </div>
                )}

                <div className="flex min-w-0 flex-1 flex-col gap-1.5 sm:flex-none">
                  <label
                    className={cn(
                      buttonClass("outline", "md", "w-full cursor-pointer focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/20"),
                      (uploading || busy) && "pointer-events-none opacity-50",
                    )}
                  >
                    <UploadIcon size={13} />
                    {uploading ? "Uploading…" : "Upload photo"}
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="sr-only"
                      disabled={uploading || busy}
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        if (file) void upload(file);
                        event.target.value = "";
                      }}
                    />
                  </label>
                  {draft.imageUrl ? (
                    <Button
                      type="button"
                      size="md"
                      variant="ghost"
                      disabled={uploading || busy}
                      onClick={removeImage}
                      className="w-full text-coral hover:bg-coral/10"
                    >
                      <TrashIcon size={13} /> Remove image
                    </Button>
                  ) : null}
                  <p className="text-center text-[10px] leading-snug text-muted sm:text-left">
                    {draft.imageUrl ? "Tap the photo to crop it." : "No photo yet · JPG, PNG or WebP."}
                  </p>
                </div>
              </div>

              <div className="grid min-w-0 gap-2 sm:grid-cols-2 sm:gap-2.5">
                <label className="text-xs font-medium sm:col-span-2">
                  Product name
                  <input
                    ref={firstFieldRef}
                    className={field}
                    value={draft.name}
                    onChange={(event) => set({ name: event.target.value })}
                    maxLength={120}
                  />
                </label>
                <label className="text-xs font-medium">
                  Category
                  <select className={field} value={draft.categoryId} onChange={(event) => set({ categoryId: event.target.value })}>
                    {currentCategoryMissing ? (
                      <option value={product.categoryId}>Current category (inactive) — choose a new one</option>
                    ) : null}
                    {categories.map((category) => (
                      <option key={category.id} value={category.id}>{category.name}</option>
                    ))}
                  </select>
                </label>
                <label className="text-xs font-medium">
                  Size / unit
                  <input className={field} value={draft.unit} onChange={(event) => set({ unit: event.target.value })} maxLength={60} />
                </label>
                <label className="text-xs font-medium">
                  Selling price (₹)
                  <input
                    className={field}
                    type="number"
                    inputMode="decimal"
                    step="0.01"
                    min="0"
                    value={draft.price}
                    onChange={(event) => set({ price: event.target.value })}
                  />
                </label>
                <label className="text-xs font-medium">
                  MRP (₹)
                  <input
                    className={field}
                    type="number"
                    inputMode="decimal"
                    step="0.01"
                    min="0"
                    value={draft.mrp}
                    onChange={(event) => set({ mrp: event.target.value })}
                  />
                </label>
                <label className="text-xs font-medium">
                  Stock quantity
                  <input
                    className={field}
                    type="number"
                    inputMode="numeric"
                    min="0"
                    step="1"
                    value={draft.stockQty}
                    onChange={(event) => set({ stockQty: event.target.value })}
                  />
                </label>
                <label className="text-xs font-medium sm:col-span-2">
                  Description
                  <input
                    className={field}
                    value={draft.description}
                    onChange={(event) => set({ description: event.target.value })}
                    maxLength={500}
                  />
                </label>
                <label className="text-xs font-medium sm:col-span-2">
                  Search tags <span className="font-normal text-muted">(comma separated)</span>
                  <input className={field} value={draft.tags} onChange={(event) => set({ tags: event.target.value })} />
                </label>
              </div>
            </div>

            <div className="mx-3 mb-3 flex flex-wrap gap-2 rounded-lg border border-line bg-surface2/50 px-2.5 py-2 sm:mx-4 sm:mb-4 sm:gap-4 sm:rounded-xl sm:px-3 sm:py-2.5">
              <label className="flex items-center gap-1.5 text-[11px] sm:gap-2 sm:text-xs">
                <input type="checkbox" checked={draft.rxRequired} onChange={(event) => set({ rxRequired: event.target.checked })} />
                Prescription required
              </label>
              <label className="flex items-center gap-1.5 text-[11px] sm:gap-2 sm:text-xs">
                <input type="checkbox" checked={draft.isBestseller} onChange={(event) => set({ isBestseller: event.target.checked })} />
                Show in bestsellers
              </label>
              <label className="flex items-center gap-1.5 text-[11px] sm:gap-2 sm:text-xs">
                <input type="checkbox" checked={draft.inStock} onChange={(event) => set({ inStock: event.target.checked })} />
                In stock (available to buy)
              </label>
              <label className="flex items-center gap-1.5 text-[11px] sm:gap-2 sm:text-xs">
                <input type="checkbox" checked={draft.archived} onChange={(event) => set({ archived: event.target.checked })} />
                Archived (hidden from shop)
              </label>
            </div>

            {error ? (
              <div className="mx-3 mb-3 rounded-lg border border-coral/40 bg-coral/10 px-2.5 py-1.5 text-[11px] text-coral sm:mx-4 sm:mb-4 sm:px-3 sm:py-2 sm:text-xs" role="alert">
                {error}
              </div>
            ) : null}
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-t border-line bg-surface2/60 px-3 py-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom))] sm:gap-2 sm:px-4 sm:py-3">
            <Button size="md" disabled={busy || uploading} onClick={() => void save()} className="flex-1 sm:flex-none">
              {busy ? "Saving…" : "Save changes"}
            </Button>
            <Button size="md" variant="outline" disabled={busy || uploading} onClick={onClose}>
              Cancel
            </Button>
            <span className="hidden text-[10px] text-muted sm:inline">Esc to cancel</span>
            <Button
              size="md"
              variant="ghost"
              disabled={busy || uploading}
              onClick={() => void destroy()}
              className="ml-auto text-coral hover:bg-coral/10"
            >
              <TrashIcon size={13} /> Delete
            </Button>
          </div>
        </div>
      </div>

      {cropOpen && draft.imageUrl ? (
        <ImageCropModal
          src={draft.imageUrl}
          productName={draft.name.trim() || product.name}
          onClose={closeCrop}
          onApply={applyCrop}
        />
      ) : null}
    </>
  );
}
