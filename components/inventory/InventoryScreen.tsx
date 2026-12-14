"use client";

import React, { useCallback, useEffect, useState } from "react";
import type { Item, StockLevel } from "@/lib/inventory/types";
import { UNVERIFIED_TOOLTIP, isVerified, summarizeVerification } from "@/lib/inventory/opening-stock";
import { debounce } from "@/lib/search/index";
import { VirtualList } from "@/components/inventory/VirtualList";

interface ItemWithStock {
  item: Item;
  stock: StockLevel;
}

interface Session {
  actorId: string;
  role: "owner" | "manager" | "cashier";
  deviceId: string | null;
}

interface VerifyResult {
  itemId: string;
  name: string;
  ok: boolean;
  message: string;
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
  if (!res.ok) throw new ApiError((body as { error?: string } | null)?.error ?? `Failed (${res.status})`, res.status);
  return body as T;
}

function inr(paise: number): string {
  return `₹${(paise / 100).toFixed(2)}`;
}

function parseRupees(value: string): number {
  const n = Number(value.replace(/[₹,\s]/g, ""));
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : 0;
}

type Tab = "items" | "receive" | "adjust" | "count";

/** Above this many rows the item list is window-rendered (see VirtualList). */
const VIRTUAL_THRESHOLD = 40;
const ITEM_ROW_HEIGHT = 76;

const TABS: Array<{ id: Tab; label: string }> = [
  { id: "items", label: "Items" },
  { id: "receive", label: "Receive stock" },
  { id: "adjust", label: "Adjust" },
  { id: "count", label: "Stock count" },
];

/**
 * Initial tab from a URL search string (leading "?" optional). Pure and
 * SSR-safe: missing/invalid `tab` values fall back to "items".
 */
export function inventoryTabFromSearch(search: string): Tab {
  const tab = new URLSearchParams(search).get("tab");
  return TABS.some((entry) => entry.id === tab) ? (tab as Tab) : "items";
}

/** Initial items search text from `?q=`; "" when missing. Pure/SSR-safe. */
export function inventoryQueryFromSearch(search: string): string {
  return new URLSearchParams(search).get("q") ?? "";
}

export function InventoryScreen() {
  const [session, setSession] = useState<Session | null | "loading">("loading");
  const [items, setItems] = useState<ItemWithStock[]>([]);
  // Deep links (?tab=receive|adjust|count|items, ?q=...): the server parent
  // may SSR this client screen, so guard `window` and fall back to defaults.
  const [tab, setTab] = useState<Tab>(() =>
    inventoryTabFromSearch(typeof window === "undefined" ? "" : window.location.search)
  );
  const [query, setQuery] = useState(() =>
    inventoryQueryFromSearch(typeof window === "undefined" ? "" : window.location.search)
  );
  const [lowStockOnly, setLowStockOnly] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [unverifiedOnly, setUnverifiedOnly] = useState(false);
  const [selectedForVerifyIds, setSelectedForVerifyIds] = useState<string[]>([]);
  const [countedQtyByItem, setCountedQtyByItem] = useState<Record<string, string>>({});
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [verifyResults, setVerifyResults] = useState<VerifyResult[]>([]);

  // shared operation form
  const [barcode, setBarcode] = useState("");
  const [quantity, setQuantity] = useState("");
  const [reason, setReason] = useState("");
  const [cost, setCost] = useState("");

  // new item form
  const [showNewItem, setShowNewItem] = useState(false);
  const [newItem, setNewItem] = useState({
    name: "",
    barcode: "",
    mrp: "",
    gst: "",
    hsn: "",
    cost: "",
    reorderLevel: "",
  });

  const loadSession = useCallback(async () => {
    try {
      const res = await fetch("/api/counter/session");
      if (res.status === 401) {
        setSession(null);
        return;
      }
      const body = await res.json();
      setSession({ actorId: body.actorId, role: body.role, deviceId: body.deviceId });
    } catch {
      setSession(null);
    }
  }, []);

  const loadItems = useCallback(async () => {
    const params = new URLSearchParams();
    if (query.trim()) params.set("q", query.trim());
    if (lowStockOnly) params.set("lowStock", "true");
    try {
      const body = await api<{ items: ItemWithStock[] }>(`/api/counter/owner/items?${params.toString()}`);
      setItems(body.items);
      setError(null);
      // Drop bulk-verify selections/counts for items no longer unverified in
      // the fresh list (verified by a count, deactivated, or filtered out).
      const unverifiedIds = new Set(
        body.items.filter((entry) => entry.stock.unverified).map((entry) => entry.item.id)
      );
      setSelectedForVerifyIds((prev) => prev.filter((id) => unverifiedIds.has(id)));
      setCountedQtyByItem((prev) =>
        Object.fromEntries(Object.entries(prev).filter(([id]) => unverifiedIds.has(id)))
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load items.");
    }
  }, [query, lowStockOnly]);

  useEffect(() => {
    const id = window.setTimeout(() => void loadSession(), 0);
    return () => window.clearTimeout(id);
  }, [loadSession]);

  // Trailing debounce for the server search: rapid typing collapses into
  // one items+stock request (the API already returns stock in that single
  // response - no per-item fetches). Kept server-side so a catalogue larger
  // than the API's 500-row slice can still be searched in full. Each deps
  // change cancels the pending call and schedules a fresh trailing one.
  useEffect(() => {
    if (session === null || session === "loading") return;
    const debouncedLoad = debounce(() => {
      void loadItems();
    }, 250);
    debouncedLoad();
    return () => debouncedLoad.cancel();
  }, [session, loadItems]);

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

  const submitStock = (mode: "receive" | "adjust" | "count") =>
    run(async () => {
      const qty = mode === "adjust" ? Number(quantity) : parseInt(quantity, 10);
      if (!Number.isInteger(qty)) throw new Error("Enter a whole number quantity.");
      const body = await api<{ movement: { quantityDelta: number } | null; stock: StockLevel }>(
        "/api/counter/owner/stock",
        {
          method: "POST",
          body: JSON.stringify({
            barcode: barcode.trim(),
            mode,
            quantity: qty,
            reason: reason.trim() || undefined,
            unitCostPaise: cost ? parseRupees(cost) : undefined,
          }),
        }
      );
      setMessage(
        body.movement
          ? `${mode} posted (${body.movement.quantityDelta > 0 ? "+" : ""}${body.movement.quantityDelta}). New stock: ${body.stock.onHand}.`
          : "Nothing to post."
      );
      setBarcode("");
      setQuantity("");
      setReason("");
      setCost("");
      await loadItems();
    });

  const toggleVerifySelection = (entry: ItemWithStock, checked: boolean) => {
    setSelectedForVerifyIds((prev) =>
      checked
        ? [...prev.filter((id) => id !== entry.item.id), entry.item.id]
        : prev.filter((id) => id !== entry.item.id)
    );
    if (!checked) {
      setCountedQtyByItem((prev) => {
        const next = { ...prev };
        delete next[entry.item.id];
        return next;
      });
    }
  };

  // Bulk verification: post mode=count per selected item, sequentially, so a
  // failure on one item never skips the rest. Every item gets a reported
  // result (server error text verbatim via ApiError) - no silent failures.
  // Uses itemId (not barcode): catalog-imported items have no barcode yet.
  const submitBulkVerify = async () => {
    const targets = items.filter(
      (entry) => selectedForVerifyIds.includes(entry.item.id) && entry.stock.unverified
    );
    if (targets.length === 0) return;
    setVerifyBusy(true);
    setError(null);
    const results: VerifyResult[] = [];
    try {
      for (const entry of targets) {
        const name = entry.item.name;
        const raw = (countedQtyByItem[entry.item.id] ?? "").trim();
        const counted = Number(raw);
        if (raw === "" || !Number.isInteger(counted) || counted < 0) {
          results.push({
            itemId: entry.item.id,
            name,
            ok: false,
            message: "Enter a whole-number counted quantity (0 or more).",
          });
          continue;
        }
        try {
          const body = await api<{ movement: { quantityDelta: number } | null; stock?: StockLevel; message?: string }>(
            "/api/counter/owner/stock",
            {
              method: "POST",
              body: JSON.stringify({ itemId: entry.item.id, mode: "count", quantity: counted }),
            }
          );
          if (body.movement) {
            results.push({
              itemId: entry.item.id,
              name,
              ok: true,
              message: `Counted ${counted} (${body.movement.quantityDelta > 0 ? "+" : ""}${body.movement.quantityDelta}). On hand now ${body.stock?.onHand ?? counted}.`,
            });
          } else {
            // Server posts no movement when counted == ledger, so no
            // stock_count exists and the item stays unverified. Say so.
            results.push({
              itemId: entry.item.id,
              name,
              ok: false,
              message: `${body.message ?? "Server posted no movement."} Still unverified: no stock_count movement was posted.`,
            });
          }
        } catch (err) {
          results.push({
            itemId: entry.item.id,
            name,
            ok: false,
            message: err instanceof Error ? err.message : "Request failed.",
          });
        }
      }
    } finally {
      setVerifyBusy(false);
    }
    setVerifyResults(results);
    await loadItems();
  };

  const createItem = () =>
    run(async () => {
      if (!newItem.name.trim() || !newItem.barcode.trim()) throw new Error("Name and barcode are required.");
      if (!newItem.gst.trim() || Number.isNaN(Number(newItem.gst))) {
        throw new Error("Choose the item's GST % — tax rates are never guessed.");
      }
      if (parseRupees(newItem.mrp) <= 0) throw new Error("MRP must be greater than zero.");
      await api("/api/counter/owner/items", {
        method: "POST",
        body: JSON.stringify({
          name: newItem.name.trim(),
          categoryId: null,
          hsn: newItem.hsn.trim(),
          gstRateBps: Math.round(Number(newItem.gst) * 100),
          mrpPaise: parseRupees(newItem.mrp),
          costPaise: parseRupees(newItem.cost),
          supplierId: null,
          reorderLevel: Math.max(0, parseInt(newItem.reorderLevel, 10) || 0),
          shelfLifeDays: null,
          isActive: true,
          isPrescriptionRequired: false,
          // GST % is required above, so a manually created item is verified.
          taxUnverified: false,
          barcodes: [{ code: newItem.barcode.trim() }],
        }),
      });
      setMessage(`Item "${newItem.name.trim()}" saved.`);
      setNewItem({ name: "", barcode: "", mrp: "", gst: "", hsn: "", cost: "", reorderLevel: "" });
      setShowNewItem(false);
      await loadItems();
    });

  if (session === "loading") {
    return <div className="flex min-h-dvh items-center justify-center text-sm text-text-muted">Loading…</div>;
  }
  if (session === null) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-4 px-6 text-center">
        <h1 className="font-display text-2xl font-extrabold text-text">Inventory</h1>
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

  const canCreateItems = session.role === "owner";

  const verificationSummary = summarizeVerification(items.map((entry) => entry.stock));
  const displayedItems = unverifiedOnly
    ? items.filter((entry) => !isVerified(entry.stock))
    : items;
  const selectedVerifyEntries = items.filter(
    (entry) => selectedForVerifyIds.includes(entry.item.id) && entry.stock.unverified
  );

  const renderItemContent = ({ item, stock }: ItemWithStock) => (
    <>
      {stock.unverified ? (
        <input
          type="checkbox"
          checked={selectedForVerifyIds.includes(item.id)}
          onChange={(e) => toggleVerifySelection({ item, stock }, e.target.checked)}
          aria-label={`Select ${item.name} for bulk verification`}
          className="h-5 w-5 shrink-0 accent-pine"
        />
      ) : null}
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold">
          {item.name}
          {!item.isActive ? <span className="ml-2 text-[10px] uppercase text-text-muted">inactive</span> : null}
          {stock.unverified ? (
            <span
              title={UNVERIFIED_TOOLTIP}
              className="ml-2 rounded-full border border-coral/50 bg-coral/10 px-2 py-0.5 align-middle text-[10px] font-bold uppercase text-coral"
            >
              Unverified
            </span>
          ) : null}
          {item.taxUnverified ? (
            <span className="ml-2 rounded-full border border-coral/50 bg-coral/10 px-2 py-0.5 align-middle text-[10px] font-bold uppercase text-coral">
              GST not verified
            </span>
          ) : null}
        </p>
        <p className="font-mono text-xs text-text-muted">
          {item.barcodes[0]?.code ?? "no barcode"} · GST {(item.gstRateBps / 100).toFixed(item.gstRateBps % 100 ? 2 : 0)}% · HSN {item.hsn}
        </p>
      </div>
      <div className="text-right text-xs">
        <p className="font-mono font-bold">{inr(item.mrpPaise)}</p>
        <p className={stock.available <= item.reorderLevel ? "font-semibold text-coral" : "text-text-muted"}>
          {stock.available} available
        </p>
      </div>
      <button
        type="button"
        onClick={() => {
          setBarcode(item.barcodes[0]?.code ?? "");
          setTab("receive");
        }}
        className="inline-flex h-11 items-center rounded-xl border border-border px-3 text-xs font-semibold"
      >
        Receive
      </button>
    </>
  );

  return (
    <div className="min-h-dvh bg-surface text-text">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-surface-elevated px-4 py-3">
        <div className="flex items-center gap-3">
          <h1 className="font-display text-lg font-extrabold">Inventory</h1>
          <span className="rounded-full bg-surface-subtle px-2.5 py-1 text-[11px] font-semibold capitalize">
            {session.role}
          </span>
        </div>
        <a href="/counter" className="inline-flex h-11 items-center rounded-xl border border-border px-4 text-xs font-semibold">
          Go to counter
        </a>
      </header>

      <nav className="flex gap-1 overflow-x-auto border-b border-border px-4 py-2" aria-label="Inventory sections">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            aria-pressed={tab === t.id}
            className={`inline-flex h-11 shrink-0 items-center rounded-xl px-4 text-xs font-semibold ${
              tab === t.id ? "bg-pine text-cream" : "border border-border bg-surface-elevated text-text-muted"
            }`}
          >
            {t.label}
          </button>
        ))}
      </nav>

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

        {tab === "items" ? (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search name or barcode"
                className="h-11 w-64 rounded-xl border border-border bg-surface-elevated px-3 text-sm"
              />
              <button
                type="button"
                onClick={() => setLowStockOnly((v) => !v)}
                aria-pressed={lowStockOnly}
                className={`inline-flex h-11 items-center rounded-xl border px-4 text-xs font-semibold ${
                  lowStockOnly ? "border-pine bg-mint/25" : "border-border bg-surface-elevated"
                }`}
              >
                Low stock only
              </button>
              <button
                type="button"
                onClick={() => setShowNewItem((v) => !v)}
                disabled={!canCreateItems}
                title={canCreateItems ? undefined : "Only the owner can add items"}
                className="inline-flex h-11 items-center rounded-xl bg-coral px-4 text-xs font-bold text-ink disabled:opacity-50"
              >
                {showNewItem ? "Close form" : "+ New item"}
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2" aria-label="Stock verification summary">
              <span
                role="status"
                className="rounded-full border border-border bg-surface-subtle px-3 py-1 text-[11px] font-semibold"
              >
                {verificationSummary.verified} verified · {verificationSummary.unverified} unverified
              </span>
              <button
                type="button"
                onClick={() => setUnverifiedOnly((v) => !v)}
                aria-pressed={unverifiedOnly}
                className={`inline-flex h-11 items-center rounded-xl border px-4 text-xs font-semibold ${
                  unverifiedOnly ? "border-pine bg-mint/25" : "border-border bg-surface-elevated"
                }`}
              >
                Unverified only
              </button>
            </div>

            {showNewItem && canCreateItems ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void createItem();
                }}
                className="grid gap-2 rounded-2xl border border-border bg-surface-elevated p-4 sm:grid-cols-3"
              >
                <input required value={newItem.name} onChange={(e) => setNewItem({ ...newItem, name: e.target.value })} placeholder="Item name" className="h-11 rounded-xl border border-border bg-surface px-3 text-sm sm:col-span-2" />
                <input required value={newItem.barcode} onChange={(e) => setNewItem({ ...newItem, barcode: e.target.value })} placeholder="Barcode" className="h-11 rounded-xl border border-border bg-surface px-3 font-mono text-sm" />
                <input required value={newItem.mrp} onChange={(e) => setNewItem({ ...newItem, mrp: e.target.value })} placeholder="MRP ₹" inputMode="decimal" className="h-11 rounded-xl border border-border bg-surface px-3 text-sm" />
                <select required value={newItem.gst} onChange={(e) => setNewItem({ ...newItem, gst: e.target.value })} className="h-11 rounded-xl border border-border bg-surface px-3 text-sm">
                  <option value="" disabled>
                    Choose GST %
                  </option>
                  {["0", "0.25", "3", "5", "12", "18", "28"].map((rate) => (
                    <option key={rate} value={rate}>
                      GST {rate}%
                    </option>
                  ))}
                </select>
                <input value={newItem.hsn} onChange={(e) => setNewItem({ ...newItem, hsn: e.target.value })} placeholder="HSN" className="h-11 rounded-xl border border-border bg-surface px-3 font-mono text-sm" />
                <input value={newItem.cost} onChange={(e) => setNewItem({ ...newItem, cost: e.target.value })} placeholder="Cost ₹" inputMode="decimal" className="h-11 rounded-xl border border-border bg-surface px-3 text-sm" />
                <input value={newItem.reorderLevel} onChange={(e) => setNewItem({ ...newItem, reorderLevel: e.target.value })} placeholder="Reorder level" inputMode="numeric" className="h-11 rounded-xl border border-border bg-surface px-3 text-sm" />
                <button type="submit" disabled={busy} className="h-11 rounded-xl bg-coral text-xs font-bold text-ink disabled:opacity-50">
                  Save item
                </button>
              </form>
            ) : null}

            {selectedVerifyEntries.length > 0 || verifyResults.length > 0 ? (
              <section
                aria-label="Bulk verify opening stock"
                className="space-y-3 rounded-2xl border border-border bg-surface-elevated p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-display text-base font-bold">Verify opening stock</h2>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedForVerifyIds([]);
                      setCountedQtyByItem({});
                      setVerifyResults([]);
                    }}
                    className="inline-flex h-11 items-center rounded-xl border border-border px-3 text-xs font-semibold"
                  >
                    {selectedVerifyEntries.length > 0 ? "Clear selection" : "Dismiss results"}
                  </button>
                </div>
                <p className="text-xs text-text-muted">
                  Enter the counted quantity for each selected item. Posting a count writes the
                  difference to the ledger and clears “Unverified”. Items post one at a time and
                  every result is listed below.
                </p>
                {selectedVerifyEntries.length > 0 ? (
                  <ul className="space-y-2">
                    {selectedVerifyEntries.map((entry) => (
                      <li key={entry.item.id} className="flex flex-wrap items-center gap-2">
                        <span className="min-w-0 flex-1 truncate text-sm font-semibold">
                          {entry.item.name}{" "}
                          <span className="font-normal text-text-muted">(ledger {entry.stock.onHand})</span>
                        </span>
                        <input
                          value={countedQtyByItem[entry.item.id] ?? ""}
                          onChange={(e) =>
                            setCountedQtyByItem((prev) => ({ ...prev, [entry.item.id]: e.target.value }))
                          }
                          placeholder="Counted qty"
                          inputMode="numeric"
                          disabled={verifyBusy}
                          aria-label={`Counted quantity for ${entry.item.name}`}
                          className="h-11 w-40 rounded-xl border border-border bg-surface px-3 text-sm disabled:opacity-50"
                        />
                        <button
                          type="button"
                          disabled={verifyBusy}
                          onClick={() => toggleVerifySelection(entry, false)}
                          aria-label={`Remove ${entry.item.name} from bulk verification`}
                          className="inline-flex h-11 items-center rounded-xl border border-border px-3 text-xs font-semibold disabled:opacity-50"
                        >
                          Remove
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
                {selectedVerifyEntries.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => void submitBulkVerify()}
                    disabled={verifyBusy}
                    className="inline-flex h-11 items-center rounded-xl bg-coral px-5 text-xs font-bold text-ink disabled:opacity-50"
                  >
                    {verifyBusy ? "Posting counts…" : `Post counts (${selectedVerifyEntries.length})`}
                  </button>
                ) : null}
                {verifyResults.length > 0 ? (
                  <ul aria-label="Verification results" className="space-y-1">
                    {verifyResults.map((result) => (
                      <li
                        key={result.itemId}
                        className={`rounded-lg border px-3 py-2 text-xs font-semibold ${
                          result.ok ? "border-pine/30 bg-mint/15" : "border-coral/50 bg-coral/10"
                        }`}
                      >
                        {result.ok ? "✓ " : "✗ "}
                        {result.name} — {result.message}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </section>
            ) : null}

            <div className="overflow-hidden rounded-2xl border border-border bg-surface-elevated">
              {displayedItems.length === 0 ? (
                <p className="p-6 text-center text-sm text-text-muted">
                  {unverifiedOnly && items.length > 0
                    ? "No unverified items in the current list."
                    : "No items yet. Add one or import a supplier list."}
                </p>
              ) : displayedItems.length > VIRTUAL_THRESHOLD ? (
                <VirtualList
                  items={displayedItems}
                  rowHeight={ITEM_ROW_HEIGHT}
                  overscan={5}
                  height="min(70vh, 560px)"
                  ariaLabel="Inventory items"
                  listSemantics
                  resetKey={`${query}|${lowStockOnly}|${unverifiedOnly}`}
                  getItemKey={(entry) => entry.item.id}
                  renderItem={(entry) => (
                    <div className="flex h-full items-center gap-3 border-b border-border px-4">
                      {renderItemContent(entry)}
                    </div>
                  )}
                />
              ) : (
                <ul className="divide-y divide-border">
                  {displayedItems.map((entry) => (
                    <li key={entry.item.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                      {renderItemContent(entry)}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void submitStock(tab as "receive" | "adjust" | "count");
            }}
            className="max-w-xl space-y-3 rounded-2xl border border-border bg-surface-elevated p-4"
          >
            <h2 className="font-display text-lg font-bold">
              {tab === "receive" ? "Receive stock" : tab === "adjust" ? "Adjust stock" : "Stock count"}
            </h2>
            <input
              autoFocus
              value={barcode}
              onChange={(e) => setBarcode(e.target.value)}
              placeholder="Scan or type barcode"
              className="h-12 w-full rounded-xl border border-border bg-surface px-3 font-mono text-sm"
            />
            <input
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
              placeholder={tab === "count" ? "Counted quantity" : tab === "adjust" ? "Adjustment (+/− units)" : "Units received"}
              inputMode={tab === "adjust" ? "text" : "numeric"}
              className="h-11 w-full rounded-xl border border-border bg-surface px-3 text-sm"
            />
            {tab === "receive" ? (
              <input
                value={cost}
                onChange={(e) => setCost(e.target.value)}
                placeholder="Unit cost ₹ (optional)"
                inputMode="decimal"
                className="h-11 w-full rounded-xl border border-border bg-surface px-3 text-sm"
              />
            ) : null}
            {tab === "adjust" ? (
              <input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Reason (required)"
                className="h-11 w-full rounded-xl border border-border bg-surface px-3 text-sm"
              />
            ) : null}
            {tab === "count" ? (
              <p className="text-xs text-text-muted">
                The ledger difference is posted as a stock-count movement; nothing is deleted.
              </p>
            ) : null}
            <button type="submit" disabled={busy} className="h-11 rounded-xl bg-coral px-5 text-xs font-bold text-ink disabled:opacity-50">
              {busy ? "Posting…" : "Post"}
            </button>
          </form>
        )}
      </main>
    </div>
  );
}
