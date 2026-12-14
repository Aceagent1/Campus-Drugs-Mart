"use client";

/**
 * Products admin: bulk operations over counter items.
 *
 * Data/write model (verified against the real codebase):
 * - Rows are counter `Item`s + stock from GET /api/counter/owner/items
 *   (all=true includes inactive). Writes POST the full ItemInput to the
 *   same endpoint (owner-only server-side: permission "counter:settings").
 * - Money is integer paise. Counter items carry MRP only - there is no
 *   separate selling-price field to edit here (the counter charges MRP;
 *   storefront prices live in Admin -> Products and are never bridged).
 *   The edit form therefore has one money field (MRP ₹), converted with
 *   the pure helpers in lib/products-admin/edit-form.ts.
 * - HSN/GST fields are blank-able: blank keeps the stored value. Bulk GST
 *   applies only an explicitly chosen slab (planBulkPatch never guesses).
 * - Images: validated + previewed locally with validateProductImageFile,
 *   then saved for real: the file goes to the product-image upload endpoint
 *   and the returned URL is PATCHed onto the matching storefront product
 *   (the upload endpoint alone never touches the product row). The match
 *   uses explicit link extras (sourceProductId/slug) when present, else a
 *   UNIQUE exact-name match against the storefront catalogue; no match (or
 *   no admin session) surfaces a plain "photo NOT saved" error instead of
 *   silently keeping only the local preview.
 * - CSV import reuses lib/inventory/import.ts parsing/diffing as a dry-run
 *   preview, then applies rows through the owner-items API one by one.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Item, ItemInput, StockLevel } from "@/lib/inventory/types";
import {
  ALLOWED_GST_BPS,
  applyBulkPatch,
  formatGstPercent,
  planBulkPatch,
  type BulkPatch,
} from "@/lib/products-admin/bulk";
import {
  buildItemInputFromDraft,
  draftFromItem,
  filterProductRows,
  toggleSelectAll,
  toggleSelectedId,
  type ProductEditDraft,
} from "@/lib/products-admin/edit-form";
import {
  validateProductImageFile,
  type ProductImageValidation,
} from "@/lib/products-admin/image-upload";
import { diffImport, parseItemCsv, type ImportPreview } from "@/lib/inventory/import";
import { formatPaise } from "@/lib/billing/money";
import { VirtualList } from "@/components/inventory/VirtualList";

interface ItemWithStock {
  item: Item;
  stock: StockLevel;
}

/** Runtime extras some repositories may attach (frozen Item type omits them). */
interface ItemExtras {
  sourceProductId?: string | null;
  imagePath?: string | null;
  imageUrl?: string | null;
  slug?: string | null;
}

interface Session {
  actorId: string;
  role: "owner" | "manager" | "cashier";
  deviceId: string | null;
}

class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    throw new ApiError(
      (body as { error?: string } | null)?.error ?? `Request failed (${res.status})`,
      res.status
    );
  }
  return body as T;
}

/** Full ItemInput payload (the owner-items API requires every field). */
function toItemInput(item: Item): ItemInput {
  return {
    id: item.id,
    name: item.name,
    categoryId: item.categoryId,
    hsn: item.hsn,
    gstRateBps: item.gstRateBps,
    mrpPaise: item.mrpPaise,
    costPaise: item.costPaise,
    supplierId: item.supplierId,
    reorderLevel: item.reorderLevel,
    shelfLifeDays: item.shelfLifeDays,
    isActive: item.isActive,
    isPrescriptionRequired: item.isPrescriptionRequired,
    taxUnverified: item.taxUnverified,
    sourceProductId: item.sourceProductId ?? null,
    barcodes: item.barcodes,
  };
}

function extrasOf(item: Item): ItemExtras {
  return item as Item & ItemExtras;
}

/** Minimal storefront-product shape this screen needs for photo linking. */
export interface StorefrontProductRef {
  id: string;
  slug: string;
  name: string;
  imageUrl: string | null;
}

export function normalizeProductNameKey(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * Resolve the storefront product a counter item belongs to. Explicit link
 * extras win (sourceProductId, then slug); otherwise a UNIQUE exact-name
 * match (catalogue-synced items carry the product's name). Ambiguous or
 * absent matches return null - a photo is never attached by guessing.
 */
export function findStorefrontProductForItem(
  item: Item,
  products: readonly StorefrontProductRef[]
): StorefrontProductRef | null {
  const extras = extrasOf(item);
  const sourceProductId = item.sourceProductId ?? extras.sourceProductId;
  if (sourceProductId) {
    const byId = products.find((product) => product.id === sourceProductId);
    if (byId) return byId;
  }
  if (extras.slug) {
    const bySlug = products.find((product) => product.slug === extras.slug);
    if (bySlug) return bySlug;
  }
  const key = normalizeProductNameKey(item.name);
  if (!key) return null;
  const matches = products.filter((product) => normalizeProductNameKey(product.name) === key);
  return matches.length === 1 ? (matches[0] ?? null) : null;
}

/** Best-effort storefront catalogue fetch; null when unauthenticated/unreachable (counter list must never break because of it). */
export async function fetchStorefrontProducts(): Promise<StorefrontProductRef[] | null> {
  try {
    const res = await fetch("/api/admin/products");
    if (!res.ok) return null;
    const payload = (await res.json().catch(() => null)) as {
      data?: { products?: unknown };
    } | null;
    const products = payload?.data?.products;
    return Array.isArray(products) ? (products as StorefrontProductRef[]) : null;
  } catch {
    return null;
  }
}

/** Error message from an admin-API payload ({error:{message}}), with fallback. */
export function extractAdminErrorMessage(payload: unknown, fallback: string): string {
  const message = (payload as { error?: { message?: unknown } } | null)?.error?.message;
  return typeof message === "string" && message.trim() ? message : fallback;
}

export type PhotoPersistResult =
  | { ok: true; productName: string }
  | { ok: false; message: string };

/**
 * Save a staged photo for a counter item: upload the file, then PATCH the
 * returned URL onto the matched storefront product. Success is only
 * reported after the PATCH succeeds - the upload endpoint stores the file
 * but deliberately does not link it (Admin → Products relies on that for
 * Cancel semantics), so linking here is what makes the change stick.
 */
export async function persistStagedPhoto(item: Item, file: File): Promise<PhotoPersistResult> {
  const products = await fetchStorefrontProducts();
  const product = products ? findStorefrontProductForItem(item, products) : null;
  if (!product) {
    return {
      ok: false,
      message:
        "Photo was NOT saved: no matching storefront product could be found (or the admin session is unavailable). Item changes were saved; attach the photo from Admin → Products.",
    };
  }

  const body = new FormData();
  body.append("file", file);
  body.append("slug", product.slug);
  let uploadRes: Response;
  try {
    uploadRes = await fetch("/api/admin/uploads/product-image", { method: "POST", body });
  } catch {
    return {
      ok: false,
      message:
        "Photo was NOT saved: the upload could not be completed. Item changes were saved; try again from Admin → Products.",
    };
  }
  const uploadPayload = (await uploadRes.json().catch(() => null)) as {
    data?: { url?: unknown };
  } | null;
  const url = uploadPayload?.data?.url;
  if (!uploadRes.ok || typeof url !== "string" || !url) {
    return {
      ok: false,
      message: `Photo was NOT saved: ${extractAdminErrorMessage(uploadPayload, "the storefront upload refused it")}. Item changes were saved.`,
    };
  }

  let patchRes: Response;
  try {
    patchRes = await fetch(`/api/admin/products/${product.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ imageUrl: url }),
    });
  } catch {
    return {
      ok: false,
      message:
        "Photo was uploaded but could not be linked to the storefront product. Item changes were saved; attach it from Admin → Products.",
    };
  }
  if (!patchRes.ok) {
    const patchPayload = await patchRes.json().catch(() => null);
    return {
      ok: false,
      message: `Photo was uploaded but linking failed: ${extractAdminErrorMessage(patchPayload, "the storefront product could not be updated")}. Item changes were saved.`,
    };
  }
  return { ok: true, productName: product.name };
}

const VIRTUAL_THRESHOLD = 60;
const ROW_HEIGHT = 68;

const inputClass =
  "h-11 rounded-xl border border-border bg-surface px-3 text-sm";
const buttonClass =
  "inline-flex h-11 items-center rounded-xl border border-border bg-surface-elevated px-4 text-xs font-semibold disabled:opacity-50";

export function ProductsAdminScreen() {
  const [session, setSession] = useState<Session | null | "loading">("loading");
  const [rows, setRows] = useState<ItemWithStock[]>([]);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [editing, setEditing] = useState<Item | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Bulk bar controls. GST starts blank on purpose: a slab is only ever
  // applied when the owner explicitly picks one (never guessed/defaulted).
  const [bulkReorder, setBulkReorder] = useState("");
  const [bulkGst, setBulkGst] = useState("");

  // CSV import (dry-run first).
  const [importPreview, setImportPreview] = useState<ImportPreview | null>(null);

  const loadSession = useCallback(async () => {
    try {
      const res = await fetch("/api/counter/session");
      if (!res.ok) {
        setSession(null);
        return;
      }
      const body = (await res.json()) as { actorId?: unknown; role?: unknown; deviceId?: unknown };
      if (
        typeof body.actorId !== "string" ||
        (body.role !== "owner" && body.role !== "manager" && body.role !== "cashier")
      ) {
        setSession(null);
        return;
      }
      setSession({
        actorId: body.actorId,
        role: body.role,
        deviceId: typeof body.deviceId === "string" ? body.deviceId : null,
      });
    } catch {
      setSession(null);
    }
  }, []);

  const loadItems = useCallback(async () => {
    try {
      const body = await api<{ items: ItemWithStock[] }>("/api/counter/owner/items?all=true");
      // Best-effort: attach storefront link extras (slug/image) so the edit
      // form can preview the current photo and save a new one for real.
      // Needs an admin session; without one the counter list still loads.
      const storefront = await fetchStorefrontProducts();
      const items = storefront
        ? body.items.map((row) => {
            const match = findStorefrontProductForItem(row.item, storefront);
            if (!match) return row;
            return {
              ...row,
              item: {
                ...row.item,
                sourceProductId: row.item.sourceProductId ?? match.id,
                slug: match.slug,
                imageUrl: match.imageUrl,
                imagePath: match.imageUrl,
              } as Item & ItemExtras,
            };
          })
        : body.items;
      setRows(items);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load items.");
    }
  }, []);

  useEffect(() => {
    const id = window.setTimeout(() => void loadSession(), 0);
    return () => window.clearTimeout(id);
  }, [loadSession]);

  useEffect(() => {
    if (session === null || session === "loading") return;
    void loadItems();
  }, [session, loadItems]);

  const filtered = useMemo(() => filterProductRows(rows, query), [rows, query]);
  const visibleIds = useMemo(() => filtered.map((row) => row.item.id), [filtered]);
  const allVisibleSelected =
    visibleIds.length > 0 && visibleIds.every((id) => selected.includes(id));
  const canWrite = session !== null && session !== "loading" && session.role === "owner";

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Operation failed.");
    } finally {
      setBusy(false);
    }
  };

  const postItem = async (input: ItemInput) => {
    await api("/api/counter/owner/items", {
      method: "POST",
      body: JSON.stringify(input),
    });
  };

  /** Apply a bulk patch through the planner, then the owner-items API. */
  const applyBulk = (patch: BulkPatch, label: string) =>
    run(async () => {
      const plan = planBulkPatch(
        rows.map((row) => row.item),
        selected,
        patch
      );
      if (plan.patches.length === 0) {
        const first = plan.errors[0];
        throw new Error(first ? `${first.id}: ${first.message}` : "Nothing to apply.");
      }
      const byId = new Map(rows.map((row) => [row.item.id, row.item]));
      let saved = 0;
      const failures: string[] = [];
      for (const planned of plan.patches) {
        const item = byId.get(planned.id);
        if (!item) continue;
        try {
          await postItem(toItemInput(applyBulkPatch(item, planned.patch)));
          saved += 1;
        } catch (err) {
          failures.push(
            `${item.name}: ${err instanceof Error ? err.message : "save failed"}`
          );
        }
      }
      const skippedNote =
        plan.errors.length > 0 ? ` ${plan.errors.length} row(s) skipped (see reload).` : "";
      setMessage(`${label}: saved ${saved} item(s).${skippedNote}`);
      if (failures.length > 0) setError(failures.slice(0, 3).join(" · "));
      setSelected([]);
      setBulkReorder("");
      setBulkGst("");
      await loadItems();
    });

  const onImportFile = async (file: File) => {
    setError(null);
    setMessage(null);
    try {
      const text = await file.text();
      setImportPreview(parseItemCsv(text));
    } catch {
      setError("Could not read that CSV file.");
    }
  };

  const importDiff = useMemo(
    () => (importPreview ? diffImport(importPreview, rows.map((row) => row.item)) : null),
    [importPreview, rows]
  );

  const applyImport = () =>
    run(async () => {
      if (!importPreview || !importDiff) return;
      let created = 0;
      let updated = 0;
      for (const row of importDiff.toCreate) {
        await postItem({
          name: row.name,
          categoryId: null,
          hsn: row.hsn,
          gstRateBps: row.gstRateBps,
          mrpPaise: row.mrpPaise,
          costPaise: 0, // CSV has no cost column: 0 = not recorded (flagged by tax-quality)
          supplierId: null,
          reorderLevel: 0, // never invented: owner sets a level per item later
          shelfLifeDays: null,
          isActive: true,
          isPrescriptionRequired: false,
          barcodes: [{ code: row.barcode }],
        });
        created += 1;
      }
      for (const row of importDiff.toUpdate) {
        await postItem({
          ...toItemInput(row.existing),
          name: row.name,
          mrpPaise: row.mrpPaise,
          gstRateBps: row.gstRateBps,
          hsn: row.hsn,
        });
        updated += 1;
      }
      setMessage(
        `Import applied: ${created} created, ${updated} updated, ${importDiff.unchanged.length} unchanged.`
      );
      setImportPreview(null);
      await loadItems();
    });

  if (session === "loading") {
    return (
      <div className="flex min-h-dvh items-center justify-center text-sm text-text-muted">
        Loading…
      </div>
    );
  }
  if (session === null) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-4 px-6 text-center">
        <h1 className="font-display text-2xl font-extrabold text-text">Products</h1>
        <p className="text-sm text-text-muted">
          Sign in first: use the owner admin login, or a manager PIN at{" "}
          <a className="font-semibold underline" href="/counter">
            /counter
          </a>
          .
        </p>
      </main>
    );
  }

  const renderRow = ({ item, stock }: ItemWithStock) => {
    const checked = selected.includes(item.id);
    const extras = extrasOf(item);
    return (
      <div className="flex h-full items-center gap-3 px-4">
        <input
          type="checkbox"
          checked={checked}
          onChange={() => setSelected((current) => toggleSelectedId(current, item.id))}
          aria-label={`Select ${item.name}`}
          className="h-5 w-5 shrink-0"
        />
        {extras.imagePath || extras.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- stored catalogue photo thumbnail
          <img
            src={extras.imagePath ?? extras.imageUrl ?? ""}
            alt=""
            className="hidden h-11 w-11 shrink-0 rounded-lg border border-border object-cover sm:block"
          />
        ) : null}
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">
            {item.name}
            {!item.isActive ? (
              <span className="ml-2 text-[10px] uppercase text-text-muted">inactive</span>
            ) : null}
            {stock.unverified ? (
              <span className="ml-2 rounded-full bg-surface-subtle px-2 py-0.5 text-[10px] font-semibold uppercase text-text-muted">
                unverified
              </span>
            ) : null}
            {item.taxUnverified ? (
              <span className="ml-2 rounded-full border border-coral/50 bg-coral/10 px-2 py-0.5 text-[10px] font-bold uppercase text-coral">
                GST not verified
              </span>
            ) : null}
          </p>
          <p className="truncate font-mono text-xs text-text-muted">
            {item.barcodes[0]?.code ?? "no barcode"} · GST {formatGstPercent(item.gstRateBps)}% ·{" "}
            {extras.sourceProductId ?? "not linked"}
          </p>
        </div>
        <div className="shrink-0 text-right text-xs">
          <p className="font-mono font-bold">{formatPaise(item.mrpPaise)}</p>
          <p className={stock.available <= item.reorderLevel ? "font-semibold text-coral" : "text-text-muted"}>
            {stock.available} available
          </p>
        </div>
        <button
          type="button"
          onClick={() => setEditing(item)}
          className="inline-flex h-11 shrink-0 items-center rounded-xl border border-border px-3 text-xs font-semibold"
        >
          Edit
        </button>
      </div>
    );
  };

  return (
    <div className="min-h-dvh bg-surface text-text">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-surface-elevated px-4 py-3">
        <div className="flex items-center gap-3">
          <h1 className="font-display text-lg font-extrabold">Products</h1>
          <span className="rounded-full bg-surface-subtle px-2.5 py-1 text-[11px] font-semibold capitalize">
            {session.role}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a
            href="/hub/admin"
            title="Shop products (name, price, photo — shown on the website) are added in Admin. CSV import below adds counter items."
            className="inline-flex h-11 items-center rounded-xl bg-coral px-4 text-xs font-bold text-ink"
          >
            Add product
          </a>
          <a href="/inventory/products/export" className={buttonClass} download>
            Export CSV
          </a>
          <label
            className={`${buttonClass} cursor-pointer`}
            title="CSV with header barcode,name,mrp,gst,hsn - previewed before anything is saved"
          >
            Import CSV…
            <input
              type="file"
              accept=".csv,text/csv"
              className="sr-only"
              disabled={busy}
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void onImportFile(file);
                event.target.value = "";
              }}
            />
          </label>
          <a href="/inventory" className={buttonClass}>
            Inventory
          </a>
        </div>
      </header>

      <main className="mx-auto max-w-4xl space-y-4 p-4">
        {message ? (
          <p role="status" className="rounded-xl border border-pine/30 bg-mint/15 px-3 py-2 text-xs font-semibold">
            {message}
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="rounded-xl border border-coral/50 bg-coral/10 px-3 py-2 text-xs font-semibold">
            {error}
          </p>
        ) : null}
        {!canWrite ? (
          <p className="text-xs text-text-muted">
            Browsing and export work for managers; saving changes needs the owner role.
          </p>
        ) : null}

        {importPreview && importDiff ? (
          <section
            aria-label="CSV import preview"
            className="space-y-2 rounded-2xl border border-border bg-surface-elevated p-4"
          >
            <h2 className="font-display text-base font-bold">Import preview (dry run)</h2>
            <p className="text-xs text-text-muted">
              {importPreview.rows.length} valid row(s) of {importPreview.totalDataLines} data
              line(s): {importDiff.toCreate.length} to create, {importDiff.toUpdate.length} to
              update, {importDiff.unchanged.length} unchanged.
            </p>
            {importPreview.issues.length > 0 ? (
              <ul className="max-h-40 space-y-1 overflow-y-auto text-xs text-coral">
                {importPreview.issues.map((issue, index) => (
                  <li key={index}>
                    Line {issue.line} · {issue.field}: {issue.message}
                  </li>
                ))}
              </ul>
            ) : null}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void applyImport()}
                disabled={busy || !canWrite || importPreview.issues.length > 0}
                title={
                  importPreview.issues.length > 0
                    ? "Fix the issues above first"
                    : canWrite
                      ? undefined
                      : "Only the owner can save items"
                }
                className="inline-flex h-11 items-center rounded-xl bg-coral px-4 text-xs font-bold text-ink disabled:opacity-50"
              >
                {busy ? "Applying…" : "Apply import"}
              </button>
              <button
                type="button"
                onClick={() => setImportPreview(null)}
                className={buttonClass}
              >
                Discard
              </button>
            </div>
          </section>
        ) : null}

        <div className="flex flex-wrap items-center gap-2">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search name, barcode or id"
            className={`${inputClass} w-64`}
            aria-label="Search products"
          />
          <label className="inline-flex h-11 items-center gap-2 text-xs font-semibold">
            <input
              type="checkbox"
              checked={allVisibleSelected}
              onChange={() => setSelected((current) => toggleSelectAll(current, visibleIds))}
              className="h-5 w-5"
            />
            Select visible ({selected.length} selected)
          </label>
        </div>

        {selected.length > 0 ? (
          <section
            aria-label="Bulk actions"
            className="flex flex-wrap items-center gap-2 rounded-2xl border border-pine/40 bg-mint/10 p-3"
          >
            <span className="text-xs font-bold">
              {selected.length} selected
            </span>
            <button
              type="button"
              disabled={busy || !canWrite}
              onClick={() => void applyBulk({ isActive: true }, "Activated")}
              className={buttonClass}
            >
              Activate
            </button>
            <button
              type="button"
              disabled={busy || !canWrite}
              onClick={() => void applyBulk({ isActive: false }, "Deactivated")}
              className={buttonClass}
            >
              Deactivate
            </button>
            <span className="inline-flex items-center gap-1">
              <input
                value={bulkReorder}
                onChange={(e) => setBulkReorder(e.target.value)}
                placeholder="Reorder level"
                inputMode="numeric"
                aria-label="New reorder level"
                className={`${inputClass} w-28`}
              />
              <button
                type="button"
                disabled={busy || !canWrite || bulkReorder.trim() === ""}
                onClick={() =>
                  void applyBulk({ reorderLevel: Number(bulkReorder) }, "Reorder level set")
                }
                className={buttonClass}
              >
                Set reorder
              </button>
            </span>
            <span className="inline-flex items-center gap-1">
              <select
                value={bulkGst}
                onChange={(e) => setBulkGst(e.target.value)}
                aria-label="GST slab to apply"
                className={inputClass}
              >
                <option value="">GST slab (choose)</option>
                {ALLOWED_GST_BPS.map((bps) => (
                  <option key={bps} value={bps}>
                    GST {formatGstPercent(bps)}%
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={busy || !canWrite || bulkGst === ""}
                onClick={() => void applyBulk({ gstRateBps: Number(bulkGst) }, "GST set")}
                className={buttonClass}
              >
                Set GST
              </button>
            </span>
          </section>
        ) : null}

        <div className="overflow-hidden rounded-2xl border border-border bg-surface-elevated">
          {filtered.length === 0 ? (
            <p className="p-6 text-center text-sm text-text-muted">
              {rows.length === 0
                ? "No counter items yet. Import a supplier CSV or sync the storefront catalogue."
                : "No items match that search."}
            </p>
          ) : filtered.length > VIRTUAL_THRESHOLD ? (
            <VirtualList
              items={filtered}
              rowHeight={ROW_HEIGHT}
              overscan={5}
              height="min(70vh, 560px)"
              ariaLabel="Products"
              listSemantics
              resetKey={query}
              getItemKey={(entry) => entry.item.id}
              renderItem={(entry) => (
                <div className="h-full border-b border-border">{renderRow(entry)}</div>
              )}
            />
          ) : (
            <ul className="divide-y divide-border">
              {filtered.map((entry) => (
                <li key={entry.item.id} className="h-[68px]">
                  {renderRow(entry)}
                </li>
              ))}
            </ul>
          )}
        </div>
      </main>

      {editing ? (
        <ProductEditForm
          item={editing}
          canWrite={canWrite}
          onClose={() => setEditing(null)}
          onSaved={async (note) => {
            setEditing(null);
            setMessage(note);
            await loadItems();
          }}
          onError={setError}
        />
      ) : null}
    </div>
  );
}

/* --------------------------------- edit form --------------------------------- */

function ProductEditForm({
  item,
  canWrite,
  onClose,
  onSaved,
  onError,
}: {
  item: Item;
  canWrite: boolean;
  onClose: () => void;
  onSaved: (note: string) => void | Promise<void>;
  onError: (message: string | null) => void;
}) {
  const [draft, setDraft] = useState<ProductEditDraft>(() => draftFromItem(item));
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<keyof ProductEditDraft, string>>>({});
  const [busy, setBusy] = useState(false);
  const [stagedFile, setStagedFile] = useState<File | null>(null);
  const [stagedPreview, setStagedPreview] = useState<string | null>(null);
  const [imageResult, setImageResult] = useState<ProductImageValidation | null>(null);
  const previewUrlRef = useRef<string | null>(null);

  const existingImage = extrasOf(item).imagePath ?? extrasOf(item).imageUrl ?? null;

  useEffect(() => {
    return () => {
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    };
  }, []);

  const set = (patch: Partial<ProductEditDraft>) =>
    setDraft((current) => ({ ...current, ...patch }));

  const stageImage = async (file: File) => {
    onError(null);
    const validated = await validateProductImageFile(file);
    // Clean SVGs preview fine, but the storefront upload endpoint only
    // stores JPG/PNG/WebP - staging one here would be another preview-only
    // dead end, so reject it up front with a plain message.
    const result: ProductImageValidation =
      validated.ok && validated.kind === "svg"
        ? {
            ok: false,
            code: "unsupported_type",
            message:
              "SVG photos can preview but cannot be saved here - please choose a JPG, PNG or WebP photo.",
          }
        : validated;
    setImageResult(result);
    if (!result.ok) {
      setStagedFile(null);
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
      setStagedPreview(null);
      return;
    }
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    const url = URL.createObjectURL(file);
    previewUrlRef.current = url;
    setStagedPreview(url);
    setStagedFile(file);
  };

  const savingRef = useRef(false);

  const save = async () => {
    if (savingRef.current) return;
    onError(null);
    const built = buildItemInputFromDraft(item, draft);
    if (!built.ok) {
      setFieldErrors(built.errors);
      return;
    }
    setFieldErrors({});
    savingRef.current = true;
    setBusy(true);
    try {
      await api("/api/counter/owner/items", {
        method: "POST",
        body: JSON.stringify(built.input),
      });
      let note = `Saved "${built.input.name}".`;
      let photoError: string | null = null;
      if (stagedFile && imageResult?.ok) {
        const photo = await persistStagedPhoto(item, stagedFile);
        if (photo.ok) {
          note += ` Photo saved to the storefront product "${photo.productName}".`;
        } else {
          photoError = photo.message;
        }
      }
      await onSaved(note);
      // Set AFTER onSaved: its reload clears errors on success, which would
      // otherwise swallow the photo error. The item itself did save; the
      // error banner tells the owner exactly that the photo did not.
      if (photoError) onError(photoError);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not save the item.");
    } finally {
      savingRef.current = false;
      setBusy(false);
    }
  };

  const previewSrc = stagedPreview ?? existingImage;
  const err = (key: keyof ProductEditDraft) =>
    fieldErrors[key] ? (
      <span className="mt-1 block text-[11px] font-semibold text-coral">{fieldErrors[key]}</span>
    ) : null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="product-edit-title"
    >
      <div className="absolute inset-0 bg-black/60" aria-hidden="true" onClick={onClose} />
      <form
        className="relative flex max-h-[92dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-2xl border border-border bg-surface-elevated sm:rounded-2xl"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className="flex items-start justify-between gap-3 border-b border-border px-4 py-3">
          <div className="min-w-0">
            <h2 id="product-edit-title" className="truncate font-display text-lg font-bold">
              Edit item
            </h2>
            <p className="truncate font-mono text-xs text-text-muted">{item.id}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close editor"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-border text-sm font-bold"
          >
            ×
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
          <div className="flex gap-3">
            <div className="h-24 w-24 shrink-0 overflow-hidden rounded-xl border border-dashed border-border bg-surface">
              {previewSrc ? (
                // eslint-disable-next-line @next/next/no-img-element -- local object URL / stored path preview
                <img src={previewSrc} alt="" className="h-full w-full object-cover" />
              ) : (
                <div className="grid h-full place-items-center text-[10px] text-text-muted">
                  No photo
                </div>
              )}
            </div>
            <div className="min-w-0 flex-1">
              <label className="text-xs font-medium">
                Photo (JPG, PNG or WebP, max 5 MB)
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className={`${inputClass} mt-1 w-full`}
                  disabled={busy}
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) void stageImage(file);
                    event.target.value = "";
                  }}
                />
              </label>
              {imageResult ? (
                imageResult.ok ? (
                  <p className="mt-1 text-[11px] font-semibold text-pine">
                    {imageResult.sanitizedFileName} · {imageResult.mime} · validated, ready to save
                    with the item.
                  </p>
                ) : (
                  <p role="alert" className="mt-1 text-[11px] font-semibold text-coral">
                    {imageResult.message}
                  </p>
                )
              ) : (
                <p className="mt-1 text-[11px] text-text-muted">
                  Validated locally by magic bytes before upload; nothing is stored until you save.
                </p>
              )}
            </div>
          </div>

          <label className="block text-xs font-medium">
            Name
            <input
              required
              value={draft.name}
              onChange={(e) => set({ name: e.target.value })}
              maxLength={120}
              className={`${inputClass} mt-1 w-full`}
            />
            {err("name")}
          </label>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-xs font-medium">
              MRP (₹)
              <input
                required
                value={draft.mrpRupees}
                onChange={(e) => set({ mrpRupees: e.target.value })}
                inputMode="decimal"
                placeholder="12.50"
                className={`${inputClass} mt-1 w-full`}
              />
              {err("mrpRupees")}
            </label>
            <label className="text-xs font-medium">
              Category id <span className="font-normal text-text-muted">(blank = none)</span>
              <input
                value={draft.categoryId}
                onChange={(e) => set({ categoryId: e.target.value })}
                placeholder="cat-…"
                className={`${inputClass} mt-1 w-full font-mono`}
              />
              {err("categoryId")}
            </label>
            <label className="text-xs font-medium">
              HSN <span className="font-normal text-text-muted">(blank = keep {item.hsn || "—"})</span>
              <input
                value={draft.hsn}
                onChange={(e) => set({ hsn: e.target.value })}
                inputMode="numeric"
                placeholder={item.hsn || "not set"}
                className={`${inputClass} mt-1 w-full font-mono`}
              />
              {err("hsn")}
            </label>
            <label className="text-xs font-medium">
              GST %{" "}
              <span className="font-normal text-text-muted">
                (blank = keep {formatGstPercent(item.gstRateBps)}%)
              </span>
              <input
                value={draft.gstPercent}
                onChange={(e) => set({ gstPercent: e.target.value })}
                inputMode="decimal"
                placeholder={formatGstPercent(item.gstRateBps)}
                className={`${inputClass} mt-1 w-full`}
              />
              {err("gstPercent")}
            </label>
            <label className="text-xs font-medium sm:col-span-2">
              Barcode <span className="font-normal text-text-muted">(blank = none)</span>
              <input
                value={draft.barcode}
                onChange={(e) => set({ barcode: e.target.value })}
                placeholder="Scan or type barcode"
                className={`${inputClass} mt-1 w-full font-mono`}
              />
              {err("barcode")}
            </label>
          </div>

          <p className="text-[11px] leading-snug text-text-muted">
            Counter items carry MRP only: the counter charges MRP, and storefront selling prices
            (Admin → Products) are never bridged into counter prices. Blank HSN/GST above keeps the
            stored values - tax data is never guessed.
          </p>
        </div>

        <div className="flex items-center gap-2 border-t border-border px-4 py-3">
          <button
            type="submit"
            disabled={busy || !canWrite}
            title={canWrite ? undefined : "Only the owner can save items"}
            className="inline-flex h-11 items-center rounded-xl bg-coral px-5 text-xs font-bold text-ink disabled:opacity-50"
          >
            {busy ? "Saving…" : "Save changes"}
          </button>
          <button type="button" onClick={onClose} className={buttonClass}>
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}
