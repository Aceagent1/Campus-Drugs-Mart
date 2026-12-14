"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { CashSession, HeldBill, Item, Sale, SaleInput, StockLevel } from "@/lib/inventory/types";
import {
  GST_RATE_OPTIONS,
  QTY_CHIPS,
  buildNewCounterItemInput,
  clampLineQty,
  isUnknownScan,
  itemImageUrl,
  parseCustomQty,
  photoSlugFor,
  qtyForChip,
} from "./scan-flow";
import { buildReceiptHtml } from "@/lib/print/receipt";
import { CatalogCache, IndexedDbStore, SaleQueue, type CachedItem } from "@/lib/counter-offline/queue";
import { SearchIndex } from "@/lib/search/index";
import {
  SCAN_MODES,
  applyPackScan,
  applyReceiveScan,
  applyReturnScan,
  applySellScan,
  buildReceivePayloads,
  buildReturnPayload,
  completePack,
  createPackState,
  packLinesFromOrderItems,
  packLinesFromSaleLines,
  packProgress,
  popScanUndo,
  pushScanUndo,
  undoPackScan,
  undoReceiveScan,
  undoReturnScan,
  undoSellScan,
  type PackLineInput,
  type PackState,
  type ReceiveLine,
  type ReturnLine,
  type ScanMode,
  type ScanUndoEvent,
  type SellLine,
} from "@/lib/counter-scan/modes";
import { playScanSound, readSoundMuted, writeSoundMuted, type ScanSoundKind } from "@/lib/counter-scan/sound";
import { PinLogin } from "./PinLogin";

interface SessionInfo {
  actorId: string;
  role: "owner" | "manager" | "cashier";
  deviceId: string | null;
}

/** Cart line shape = the pure sell-mode line from lib/counter-scan/modes,
 * plus the registered image URL when the item payload carries one. */
type CartLine = SellLine & { imageUrl?: string | null };

/** Attempt the existing admin product-image upload; throws on any failure. */
async function attemptPhotoUpload(file: File, slug: string): Promise<string | null> {
  const form = new FormData();
  form.append("file", file);
  form.append("slug", slug);
  const res = await fetch("/api/admin/uploads/product-image", { method: "POST", body: form });
  const body = (await res.json().catch(() => null)) as {
    data?: { url?: string; imageUrl?: string };
    url?: string;
    imageUrl?: string;
  } | null;
  if (!res.ok) throw new Error(`Photo upload failed (${res.status}).`);
  return body?.data?.url ?? body?.data?.imageUrl ?? body?.url ?? body?.imageUrl ?? null;
}

class ApiError extends Error {
  status: number;
  code: string;
  constructor(message: string, status: number, code: string) {
    super(message);
    this.status = status;
    this.code = code;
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
      res.status,
      (body as { code?: string } | null)?.code ?? "ERROR"
    );
  }
  return body as T;
}

function inr(paise: number): string {
  return `₹${(paise / 100).toFixed(2)}`;
}

function parseRupees(value: string): number {
  const n = Number(value.replace(/[₹,\s]/g, ""));
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : 0;
}

const SHOP = {
  name: "Campus Drugs Mart",
  addressLines: ["Sandip University, Mahiravani", "Nashik, Maharashtra"],
  gstin: null as string | null,
  phone: "+91 84858 28689",
};

function subscribeOnline(onChange: () => void): () => void {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
}

/** BarcodeDetector is not in the TS dom lib yet; feature-detect it (same pattern as BarcodeLinkScreen). */
type DetectorLike = {
  detect: (source: HTMLVideoElement) => Promise<Array<{ rawValue: string }>>;
};
function getBarcodeDetectorCtor(): (new (opts?: unknown) => DetectorLike) | null {
  if (typeof window === "undefined") return null;
  const ctor = (window as unknown as { BarcodeDetector?: new (o?: unknown) => DetectorLike }).BarcodeDetector;
  return ctor ?? null;
}

export function CounterScreen(props: { packOrderId?: string; packLines?: PackLineInput[] } = {}) {
  const router = useRouter();
  const [session, setSession] = useState<SessionInfo | null | "loading">("loading");
  const [devSetup, setDevSetup] = useState<{ deviceId: string; cashierId: string; pin: string } | null>(null);
  const [cash, setCash] = useState<CashSession | null>(null);
  const [held, setHeld] = useState<HeldBill[]>([]);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [code, setCode] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [cashReceived, setCashReceived] = useState("");
  const [billDiscount, setBillDiscount] = useState("");
  const [lastSale, setLastSale] = useState<Sale | null>(null);
  const online = useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine,
    () => true
  );
  const [pendingSync, setPendingSync] = useState(0);
  const [openingCash, setOpeningCash] = useState("");
  const [countedCash, setCountedCash] = useState("");
  const [unknownCode, setUnknownCode] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  /** API fallback results, used only until the warmed catalogue index exists. */
  const [apiSearchResults, setApiSearchResults] = useState<Array<{ item: Item; stock: StockLevel }>>([]);
  /** Warmed catalogue (index + item/stock maps), set once per session by warmCatalog. */
  const [catalog, setCatalog] = useState<{
    index: SearchIndex<Item>;
    itemsById: Map<string, Item>;
    stockById: Map<string, StockLevel>;
  } | null>(null);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [busy, setBusy] = useState(false);
  // Unknown-barcode add popup (sell mode). Opening qty defaults to "1".
  const [newName, setNewName] = useState("");
  const [newMrp, setNewMrp] = useState("");
  const [newGst, setNewGst] = useState("");
  const [newOpeningQty, setNewOpeningQty] = useState("1");
  const [newPhoto, setNewPhoto] = useState<File | null>(null);
  const [newPhotoNote, setNewPhotoNote] = useState<string | null>(null);
  const [newFormError, setNewFormError] = useState<string | null>(null);
  const [newSubmitting, setNewSubmitting] = useState(false);
  // Scan modes (A5): one shared scanner field; the mode only changes what a
  // scan means. Pure transitions live in lib/counter-scan/modes.
  const [scanMode, setScanMode] = useState<ScanMode>("sell");
  const [undoStack, setUndoStack] = useState<ScanUndoEvent[]>([]);
  const [soundMuted, setSoundMuted] = useState<boolean>(() => readSoundMuted());
  const [receiveLines, setReceiveLines] = useState<ReceiveLine[]>([]);
  const [receiveQty, setReceiveQty] = useState("1");
  const [receiveReason, setReceiveReason] = useState("");
  const [packOrderIdInput, setPackOrderIdInput] = useState(props.packOrderId ?? "");
  const [packState, setPackState] = useState<PackState | null>(() =>
    props.packLines ? createPackState(props.packOrderId ?? "", props.packLines) : null
  );
  const [packShortReason, setPackShortReason] = useState("");
  const [returnSaleId, setReturnSaleId] = useState("");
  const [returnReason, setReturnReason] = useState("");
  const [returnQty, setReturnQty] = useState("1");
  const [returnLines, setReturnLines] = useState<ReturnLine[]>([]);
  const [returnSoldByItem, setReturnSoldByItem] = useState<Record<string, number>>({});
  const [cameraSupported, setCameraSupported] = useState(false);
  const [cameraOn, setCameraOn] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const scanRef = useRef<HTMLInputElement | null>(null);
  const shortcutsCloseRef = useRef<HTMLButtonElement | null>(null);
  const newNameRef = useRef<HTMLInputElement | null>(null);
  const queueRef = useRef<SaleQueue | null>(null);
  // Warmed catalogue (one ?all=true request per session): barcode lookup and
  // name search then run locally. Stock is a snapshot from warm-up time;
  // the server still validates every completed sale.
  const catalogCacheRef = useRef<CatalogCache | null>(null);
  const catalogWarmKeyRef = useRef<string | null>(null);

  const loadSession = useCallback(async () => {
    try {
      const res = await fetch("/api/counter/session");
      const body = await res.json().catch(() => null);
      if (res.status === 401) {
        setDevSetup(body?.devSetup ?? null);
        setSession(null);
        return;
      }
      setSession({ actorId: body.actorId, role: body.role, deviceId: body.deviceId });
    } catch {
      setSession(null);
    }
  }, []);

  const loadCash = useCallback(async () => {
    const body = await api<{ session: CashSession | null }>("/api/counter/cash-session").catch(() => null);
    setCash(body?.session ?? null);
  }, []);

  const loadHeld = useCallback(async () => {
    const body = await api<{ holds: HeldBill[] }>("/api/counter/holds").catch(() => null);
    setHeld(body?.holds ?? []);
  }, []);

  /**
   * Fetch the full catalogue (with stock) in ONE request and cache it:
   * in-memory maps/index for instant scans and search, plus the durable
   * CatalogCache in IndexedDB. Guarded to once per session key; a failed
   * warm-up clears the key so a later session load can retry.
   */
  const warmCatalog = useCallback(async (warmKey: string) => {
    if (catalogWarmKeyRef.current === warmKey) return;
    catalogWarmKeyRef.current = warmKey;
    try {
      const body = await api<{ items: Array<{ item: Item; stock: StockLevel }> }>(
        "/api/counter/items?all=true"
      );
      setCatalog({
        itemsById: new Map(body.items.map((e) => [e.item.id, e.item])),
        stockById: new Map(body.items.map((e) => [e.item.id, e.stock])),
        index: new SearchIndex(body.items.map((e) => e.item)),
      });
      if (typeof indexedDB !== "undefined") {
        const cache = new CatalogCache(new IndexedDbStore());
        catalogCacheRef.current = cache;
        const cached: CachedItem[] = body.items.map((e) => ({
          id: e.item.id,
          name: e.item.name,
          mrpPaise: e.item.mrpPaise,
          gstRateBps: e.item.gstRateBps,
          hsn: e.item.hsn,
          isActive: e.item.isActive,
          barcodes: e.item.barcodes.map((b) => b.code),
          updatedAt: e.item.updatedAt,
        }));
        await cache.replaceAll(cached);
      }
    } catch {
      catalogWarmKeyRef.current = null;
    }
  }, []);

  const syncQueue = useCallback(async () => {
    const queue = queueRef.current;
    if (!queue) return;
    const report = await queue.sync(async (queued) => {
      const body = await api<{ sale: { id: string } }>("/api/counter/sales", {
        method: "POST",
        body: JSON.stringify(queued.payload),
      });
      return { saleId: body.sale.id };
    });
    setPendingSync((await queue.pending()).length);
    if (report.synced > 0) setMessage(`${report.synced} offline sale(s) synced.`);
  }, []);

  useEffect(() => {
    // Deferred a tick: the loaders set state, which the effect body must not do synchronously.
    const id = window.setTimeout(() => void loadSession(), 0);
    return () => window.clearTimeout(id);
  }, [loadSession]);

  useEffect(() => {
    const onOnline = () => {
      void syncQueue();
    };
    window.addEventListener("online", onOnline);
    if (typeof indexedDB !== "undefined") {
      const queue = new SaleQueue(new IndexedDbStore());
      queueRef.current = queue;
      void queue.pending().then((p) => setPendingSync(p.length));
    }
    return () => {
      window.removeEventListener("online", onOnline);
    };
  }, [syncQueue]);

  useEffect(() => {
    if (session === null || session === "loading") return;
    const id = window.setTimeout(() => {
      void loadCash();
      void loadHeld();
      void syncQueue();
      void warmCatalog(`${session.actorId}:${session.deviceId ?? ""}`);
    }, 0);
    return () => window.clearTimeout(id);
  }, [session, loadCash, loadHeld, syncQueue, warmCatalog]);

  const focusScan = useCallback(() => {
    scanRef.current?.focus();
  }, []);

  useEffect(() => {
    if (session === null || session === "loading") return;
    focusScan();
  }, [session, focusScan]);

  const subtotal = useMemo(() => cart.reduce((sum, l) => sum + l.mrpPaise * l.qty, 0), [cart]);
  const discount = Math.min(parseRupees(billDiscount), subtotal);
  const total = subtotal - discount;
  const received = parseRupees(cashReceived);
  const change = received - total;

  const beep = useCallback(
    (kind: ScanSoundKind) => {
      playScanSound(kind, { muted: soundMuted });
    },
    [soundMuted]
  );

  useEffect(() => {
    writeSoundMuted(soundMuted);
  }, [soundMuted]);

  const addToCart = useCallback(
    (item: Item, stock: StockLevel, undoCode?: string, imageOverride?: string | null) => {
      const res = applySellScan(cart, item, stock.available);
      if (res.outcome === "out_of_stock" || res.outcome === "capped") {
        setMessage(res.message);
        beep("fail");
        return;
      }
      const imageUrl = imageOverride ?? itemImageUrl(item);
      setCart(
        res.lines.map((l) => ({
          ...l,
          imageUrl: l.itemId === item.id ? (imageUrl ?? (l as CartLine).imageUrl ?? null) : ((l as CartLine).imageUrl ?? null),
        }))
      );
      setMessage(null);
      beep("success");
      if (undoCode !== undefined) {
        setUndoStack((prev) =>
          pushScanUndo(prev, { mode: "sell", itemId: item.id, code: undoCode, delta: 1, createdLine: res.createdLine })
        );
      }
    },
    [beep, cart]
  );

  /** Resolve a barcode for Receive/Pack/Return: warmed catalogue (any stock level), else the scan API. */
  const resolveAnyBarcode = useCallback(
    async (code: string): Promise<{ item: Item; stock: StockLevel } | null> => {
      const cache = catalogCacheRef.current;
      if (cache?.isHydrated() && catalog) {
        const hit = cache.lookupBarcode(code);
        const hitItem = hit ? catalog.itemsById.get(hit.id) : undefined;
        if (hitItem) {
          const hitStock =
            catalog.stockById.get(hitItem.id) ??
            ({ itemId: hitItem.id, onHand: 0, reserved: 0, available: 0, unverified: true, updatedAt: hitItem.updatedAt } satisfies StockLevel);
          return { item: hitItem, stock: hitStock };
        }
      }
      const body = await api<{ found: boolean; item?: Item; stock?: StockLevel }>(
        `/api/counter/scan?code=${encodeURIComponent(code)}`
      );
      return body.found && body.item && body.stock ? { item: body.item, stock: body.stock } : null;
    },
    [catalog]
  );

  const handleScan = useCallback(
    async (rawCode: string) => {
      const trimmed = rawCode.trim();
      if (!trimmed) return;
      setCode("");

      if (scanMode === "sell") {
        // Instant path: warmed catalogue hit with stock on hand. A miss, or a
        // zero-stock snapshot, falls through to the authoritative scan API
        // (covers items restocked/added after warm-up).
        const cache = catalogCacheRef.current;
        if (cache?.isHydrated()) {
          const hit = cache.lookupBarcode(trimmed);
          const hitItem = hit && catalog ? catalog.itemsById.get(hit.id) : undefined;
          const hitStock = hitItem && catalog ? catalog.stockById.get(hitItem.id) : undefined;
          if (hitItem && hitStock && hitStock.available > 0) {
            addToCart(hitItem, hitStock, trimmed);
            return;
          }
        }
        try {
          const body = await api<{ found: boolean; item?: Item; stock?: StockLevel }>(
            `/api/counter/scan?code=${encodeURIComponent(trimmed)}`
          );
          if (body.found && body.item && body.stock) {
            addToCart(body.item, body.stock, trimmed);
          } else if (isUnknownScan(body)) {
            // DMart flow: an unregistered barcode opens the add popup.
            setUnknownCode(trimmed);
            setSearch(trimmed);
            setNewName("");
            setNewMrp("");
            setNewGst("");
            setNewOpeningQty("1");
            setNewPhoto(null);
            setNewPhotoNote(null);
            setNewFormError(null);
            setMessage(null);
            beep("fail");
          } else {
            setMessage(`Scan failed for ${trimmed}. Try again.`);
            beep("fail");
          }
        } catch (err) {
          setMessage(err instanceof Error ? err.message : "Scan failed.");
          beep("fail");
        }
        return;
      }

      if (scanMode === "receive") {
        const qty = Number(receiveQty);
        if (!Number.isInteger(qty) || qty <= 0 || qty > 10000) {
          setMessage("Enter a whole receive quantity (1–10000) before scanning.");
          beep("fail");
          return;
        }
        try {
          const resolved = await resolveAnyBarcode(trimmed);
          if (!resolved) {
            setMessage(`Unknown barcode ${trimmed}. Receiving needs a linked item — link it in Sell mode or add it in inventory first.`);
            beep("fail");
            return;
          }
          const res = applyReceiveScan(receiveLines, resolved.item, qty);
          setReceiveLines(res.lines);
          setUndoStack((prev) =>
            pushScanUndo(prev, { mode: "receive", itemId: resolved.item.id, code: trimmed, delta: res.applied })
          );
          setMessage(null);
          beep("success");
        } catch (err) {
          setMessage(err instanceof Error ? err.message : "Scan failed.");
          beep("fail");
        }
        return;
      }

      if (scanMode === "pack") {
        if (!packState) {
          setMessage("Load an order first (order id panel), then scan its items to tick them off.");
          beep("fail");
          return;
        }
        try {
          const resolved = await resolveAnyBarcode(trimmed).catch(() => null);
          const typedItem = resolved?.item as (Item & { sourceProductId?: string | null }) | undefined;
          const res = applyPackScan(packState, {
            itemId: resolved?.item.id ?? null,
            code: trimmed,
            sourceProductId: typedItem?.sourceProductId ?? null,
          });
          setPackState(res.state);
          if (res.outcome === "ticked" && res.line) {
            setUndoStack((prev) =>
              pushScanUndo(prev, { mode: "pack", itemId: res.line!.itemId, code: trimmed, delta: 1 })
            );
            setMessage(res.message);
            beep("success");
          } else {
            setMessage(res.message);
            beep("fail");
          }
        } catch (err) {
          setMessage(err instanceof Error ? err.message : "Scan failed.");
          beep("fail");
        }
        return;
      }

      // return
      if (!returnSaleId.trim()) {
        setMessage("Enter the sale id to return against first, then scan the returned items.");
        beep("fail");
        return;
      }
      const returnQtyNum = Number(returnQty);
      if (!Number.isInteger(returnQtyNum) || returnQtyNum <= 0) {
        setMessage("Enter a whole return quantity before scanning.");
        beep("fail");
        return;
      }
      try {
        const resolved = await resolveAnyBarcode(trimmed);
        if (!resolved) {
          setMessage(`Unknown barcode ${trimmed}. Returns need a linked item from the original sale.`);
          beep("fail");
          return;
        }
        const sold = returnSoldByItem[resolved.item.id] ?? null;
        const res = applyReturnScan(returnLines, resolved.item, returnQtyNum, sold);
        if (res.applied > 0) {
          setReturnLines(res.lines);
          setUndoStack((prev) =>
            pushScanUndo(prev, { mode: "return", itemId: resolved.item.id, code: trimmed, delta: res.applied })
          );
          setMessage(res.message);
          beep("success");
        } else {
          setMessage(res.message ?? `Nothing more of ${resolved.item.name} can be returned.`);
          beep("fail");
        }
      } catch (err) {
        setMessage(err instanceof Error ? err.message : "Scan failed.");
        beep("fail");
      }
    },
    [
      addToCart,
      beep,
      catalog,
      packState,
      receiveLines,
      receiveQty,
      resolveAnyBarcode,
      returnLines,
      returnQty,
      returnSaleId,
      returnSoldByItem,
      scanMode,
    ]
  );

  // Latest handleScan for the camera ticker (mode state changes must not restart the camera).
  const handleScanRef = useRef(handleScan);
  useEffect(() => {
    handleScanRef.current = handleScan;
  }, [handleScan]);

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setCameraOn(false);
  }, []);

  useEffect(() => stopCamera, [stopCamera]);

  useEffect(() => {
    setCameraSupported(getBarcodeDetectorCtor() !== null);
  }, []);

  const startCamera = useCallback(async () => {
    const Ctor = getBarcodeDetectorCtor();
    if (!Ctor || !navigator.mediaDevices?.getUserMedia) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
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
            void handleScanRef.current(value);
            return;
          }
        } catch {
          /* keep trying until the operator stops the camera */
        }
        window.setTimeout(() => void tick(), 250);
      };
      void tick();
    } catch {
      setMessage("Camera could not be opened. Type or gun-scan the code instead.");
      beep("fail");
      setCameraOn(false);
    }
  }, [beep, stopCamera]);

  const switchMode = useCallback(
    (mode: ScanMode) => {
      setScanMode(mode);
      setUndoStack([]);
      setUnknownCode(null);
      setNewFormError(null);
      setNewPhotoNote(null);
      setSearch("");
      setMessage(null);
      stopCamera();
      window.setTimeout(() => focusScan(), 0);
    },
    [focusScan, stopCamera]
  );

  const undoLastScan = useCallback(() => {
    const { stack, event } = popScanUndo(undoStack);
    if (!event) return;
    setUndoStack(stack);
    if (event.mode === "sell") setCart((prev) => undoSellScan(prev, event));
    else if (event.mode === "receive") setReceiveLines((prev) => undoReceiveScan(prev, event));
    else if (event.mode === "pack") setPackState((prev) => (prev ? undoPackScan(prev, event) : prev));
    else setReturnLines((prev) => undoReturnScan(prev, event));
    setMessage(`Undid last scan (${event.code}).`);
    beep("undo");
    focusScan();
  }, [beep, focusScan, undoStack]);

  const bumpCatalogStock = useCallback((itemId: string, delta: number) => {
    setCatalog((prev) => {
      if (!prev) return prev;
      const stock = prev.stockById.get(itemId);
      if (!stock) return prev;
      const stockById = new Map(prev.stockById);
      stockById.set(itemId, {
        ...stock,
        onHand: stock.onHand + delta,
        available: Math.max(0, stock.available + delta),
      });
      return { ...prev, stockById };
    });
  }, []);

  /** Insert a just-created item into the warmed catalogue so the next scan hits locally. */
  const upsertCatalogItem = useCallback((item: Item, stock: StockLevel) => {
    setCatalog((prev) => {
      if (!prev) return prev;
      const itemsById = new Map(prev.itemsById);
      itemsById.set(item.id, item);
      const stockById = new Map(prev.stockById);
      stockById.set(item.id, stock);
      const index = new SearchIndex([...itemsById.values()]);
      return { ...prev, itemsById, stockById, index };
    });
  }, []);

  const closeNewProduct = useCallback(() => {
    setUnknownCode(null);
    setSearch("");
    setApiSearchResults([]);
    setNewFormError(null);
    setNewPhotoNote(null);
    setNewSubmitting(false);
    focusScan();
  }, [focusScan]);

  /**
   * Unknown-barcode popup submit: attempt the optional photo upload (admin
   * endpoint), create the counter item, receive its opening stock, then put
   * one unit on the bill. Photo failure never blocks creation — it is
   * reported plainly ("Photo not saved — add it later in Products").
   */
  const submitNewProduct = useCallback(async () => {
    if (!unknownCode || newSubmitting) return;
    setNewFormError(null);
    setNewPhotoNote(null);
    let built: ReturnType<typeof buildNewCounterItemInput>;
    try {
      built = buildNewCounterItemInput({
        name: newName,
        mrp: newMrp,
        gstPercent: newGst,
        barcode: unknownCode,
        openingQty: newOpeningQty,
      });
    } catch (err) {
      setNewFormError(err instanceof Error ? err.message : "Check the new-product details.");
      return;
    }
    setNewSubmitting(true);
    let photoUrl: string | null = null;
    let photoFailed = false;
    if (newPhoto) {
      try {
        photoUrl = await attemptPhotoUpload(newPhoto, photoSlugFor(newName, unknownCode));
      } catch {
        photoFailed = true;
        setNewPhotoNote("Photo not saved — add it later in Products");
      }
    }
    try {
      const created = await api<{ item: Item }>("/api/counter/owner/items", {
        method: "POST",
        body: JSON.stringify(built.itemInput),
      });
      const item = created.item;
      let stock: StockLevel;
      try {
        const stocked = await api<{ stock: StockLevel }>("/api/counter/owner/stock", {
          method: "POST",
          body: JSON.stringify({
            itemId: item.id,
            mode: "receive",
            quantity: built.openingQty,
            reason: "Counter scan: opening stock",
          }),
        });
        stock = stocked.stock;
      } catch (stockErr) {
        // The item now exists (barcode registered) but cannot be billed yet.
        upsertCatalogItem(item, {
          itemId: item.id,
          onHand: 0,
          reserved: 0,
          available: 0,
          unverified: true,
          updatedAt: item.updatedAt,
        });
        setUnknownCode(null);
        setSearch("");
        setApiSearchResults([]);
        setNewSubmitting(false);
        setMessage(
          `Item "${item.name}" saved, but opening stock failed (${stockErr instanceof Error ? stockErr.message : "request failed"}). Receive stock for it before selling.${photoFailed ? " Photo not saved — add it later in Products." : ""}`
        );
        beep("fail");
        focusScan();
        return;
      }
      upsertCatalogItem(item, stock);
      setUnknownCode(null);
      setSearch("");
      setApiSearchResults([]);
      setNewPhoto(null);
      setNewSubmitting(false);
      addToCart(item, stock, unknownCode, photoUrl ?? itemImageUrl(item));
      setMessage(
        `Added ${item.name} to the bill.${photoFailed ? " Photo not saved — add it later in Products." : photoUrl ? " Photo saved." : ""}`
      );
      beep("success");
      focusScan();
    } catch (err) {
      setNewSubmitting(false);
      setNewFormError(
        `${err instanceof Error ? err.message : "Could not save the new product."}${photoFailed ? " Photo not saved — add it later in Products." : ""}`
      );
      beep("fail");
    }
  }, [
    addToCart,
    beep,
    focusScan,
    newGst,
    newMrp,
    newName,
    newOpeningQty,
    newPhoto,
    newSubmitting,
    unknownCode,
    upsertCatalogItem,
  ]);

  const submitReceive = useCallback(async () => {
    if (busy || receiveLines.length === 0) return;
    let payloads: ReturnType<typeof buildReceivePayloads>;
    try {
      payloads = buildReceivePayloads(receiveLines, receiveReason);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Invalid receive quantities.");
      beep("fail");
      return;
    }
    setBusy(true);
    setMessage(null);
    const failed: ReceiveLine[] = [];
    let firstError: string | null = null;
    for (const payload of payloads) {
      try {
        await api("/api/counter/owner/stock", { method: "POST", body: JSON.stringify(payload) });
        bumpCatalogStock(payload.itemId, payload.quantity);
      } catch (err) {
        const line = receiveLines.find((l) => l.itemId === payload.itemId);
        if (line) failed.push(line);
        firstError ??= err instanceof Error ? err.message : "Receive failed.";
      }
    }
    setReceiveLines(failed);
    setBusy(false);
    if (failed.length === 0) {
      setReceiveReason("");
      setUndoStack([]);
      setMessage(`Received ${payloads.length} item line(s) into stock.`);
      beep("success");
    } else {
      setMessage(`Receive partly failed: ${firstError} (${failed.length} line(s) kept).`);
      beep("fail");
    }
    focusScan();
  }, [beep, bumpCatalogStock, busy, focusScan, receiveLines, receiveReason]);

  const loadPackOrder = useCallback(async () => {
    const id = packOrderIdInput.trim();
    if (!id) {
      setMessage("Enter an order id to load its expected lines.");
      beep("fail");
      return;
    }
    setMessage(null);
    let lines: PackLineInput[] | null = null;
    let source = "";

    // 1) Storefront staff order (same browser needs a staff session).
    try {
      const res = await fetch(`/api/staff/orders/${encodeURIComponent(id)}`);
      if (res.ok) {
        const body = (await res.json().catch(() => null)) as {
          data?: { order?: { items?: Array<{ productId: string; qty: number; name?: string }> } };
        } | null;
        const items = body?.data?.order?.items;
        if (items && items.length > 0) {
          lines = packLinesFromOrderItems(items, (productId) => {
            const byId = catalog?.itemsById.get(productId);
            if (byId) return { itemId: byId.id, name: byId.name, barcodes: byId.barcodes.map((b) => b.code) };
            const bySource = catalog
              ? [...catalog.itemsById.values()].find(
                  (it) => (it as Item & { sourceProductId?: string | null }).sourceProductId === productId
                )
              : undefined;
            if (bySource) return { itemId: bySource.id, name: bySource.name, barcodes: bySource.barcodes.map((b) => b.code) };
            return null;
          });
          source = "staff order";
        }
      }
    } catch {
      lines = null;
    }

    // 2) Counter sales list (owner/manager only) — a sale used as the pack list.
    if (!lines) {
      try {
        const body = await api<{ sales: Sale[] }>("/api/counter/sales");
        const sale = body.sales.find((s) => s.id === id);
        if (sale) {
          lines = packLinesFromSaleLines(sale.lines, (itemId) =>
            catalog?.itemsById.get(itemId)?.barcodes.map((b) => b.code)
          );
          source = "counter sale";
        }
      } catch {
        lines = null;
      }
    }

    if (!lines || lines.length === 0) {
      setMessage(
        "Could not load that order's lines. There is no reservation-lines endpoint yet (tried the staff order and the counter sales list) — see BUILD/mailbox/A6.md. An owner/manager session may be needed."
      );
      beep("fail");
      return;
    }
    setPackState(createPackState(id, lines));
    setPackShortReason("");
    setUndoStack([]);
    setMessage(`Loaded ${lines.length} line(s) for ${id} from ${source}. Scan each item to tick it off.`);
    beep("success");
    focusScan();
  }, [beep, catalog, focusScan, packOrderIdInput]);

  const completePackVerification = useCallback(() => {
    if (!packState) return;
    const res = completePack(packState, packShortReason);
    if (!res.ok) {
      setMessage(res.message);
      beep("fail");
      return;
    }
    setPackState(res.state);
    setUndoStack([]);
    setMessage(`${res.message} No stock moved — the reservation converts on delivery.`);
    beep("success");
    focusScan();
  }, [beep, focusScan, packShortReason, packState]);

  const loadReturnSale = useCallback(async () => {
    const id = returnSaleId.trim();
    if (!id) {
      setMessage("Enter a sale id first.");
      beep("fail");
      return;
    }
    try {
      const body = await api<{ sales: Sale[] }>("/api/counter/sales");
      const sale = body.sales.find((s) => s.id === id);
      if (!sale) {
        setReturnSoldByItem({});
        setMessage("Sale not in the recent sales list. Scanning still works; the server checks returned quantities.");
        return;
      }
      const sold: Record<string, number> = {};
      for (const line of sale.lines) sold[line.itemId] = (sold[line.itemId] ?? 0) + line.quantity;
      setReturnSoldByItem(sold);
      setMessage(`Sale ${sale.invoiceNumber} loaded — ${sale.lines.length} line(s). Now scan the returned items.`);
    } catch {
      setReturnSoldByItem({});
      setMessage("Could not load the sale (owner/manager sales list). Scanning still works; the server checks returned quantities.");
    }
    focusScan();
  }, [beep, focusScan, returnSaleId]);

  const submitReturn = useCallback(async () => {
    if (busy) return;
    let payload: ReturnType<typeof buildReturnPayload>;
    try {
      payload = buildReturnPayload(returnSaleId, returnLines, returnReason);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Invalid return.");
      beep("fail");
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const body = await api<{ creditNote: { creditNoteNumber: string } }>(
        `/api/counter/sales/${encodeURIComponent(payload.saleId)}/return`,
        { method: "POST", body: JSON.stringify({ returns: payload.returns, reason: payload.reason }) }
      );
      for (const line of returnLines) bumpCatalogStock(line.itemId, line.quantity);
      setReturnLines([]);
      setReturnReason("");
      setUndoStack([]);
      setMessage(`Return posted · ${body.creditNote.creditNoteNumber}. Stock put back.`);
      beep("success");
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Return failed.");
      beep("fail");
    } finally {
      setBusy(false);
      focusScan();
    }
  }, [beep, bumpCatalogStock, busy, focusScan, returnLines, returnReason, returnSaleId]);

  // Local search over the warmed catalogue: synchronous, no debounce or
  // round-trip per keystroke. Falls back to the API only before warm-up.
  const localSearchResults = useMemo(() => {
    if (!catalog || !unknownCode || !search.trim()) return null;
    return catalog.index.search(search.trim(), 50).map((item) => ({
      item,
      stock: catalog.stockById.get(item.id) ?? {
        itemId: item.id,
        onHand: 0,
        reserved: 0,
        available: 0,
        unverified: true,
        updatedAt: item.updatedAt,
      },
    }));
  }, [unknownCode, search, catalog]);

  const searchResults = localSearchResults ?? apiSearchResults;

  useEffect(() => {
    if (!unknownCode || catalog || !search.trim()) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        const body = await api<{ items: Array<{ item: Item; stock: StockLevel }> }>(
          `/api/counter/items?q=${encodeURIComponent(search.trim())}`
        ).catch(() => null);
        if (!cancelled) setApiSearchResults(body?.items ?? []);
      })();
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [search, unknownCode, catalog]);

  const completeSale = useCallback(async () => {
    if (cart.length === 0 || busy || session === null || session === "loading") return;
    if (received < total) {
      setMessage("Cash received is less than the total.");
      return;
    }
    setBusy(true);
    setMessage(null);
    const payload: SaleInput = {
      clientUuid: crypto.randomUUID(),
      deviceId: session.deviceId ?? "",
      cashierId: session.actorId,
      lines: cart.map((l) => ({ itemId: l.itemId, quantity: l.qty })),
      billDiscountPaise: discount,
      paymentMode: "cash",
      cashReceivedPaise: received,
    };
    // Keep the warmed stock snapshot honest for this device's next scans.
    const applyLocalDecrement = () => {
      setCatalog((prev) => {
        if (!prev) return prev;
        const stockById = new Map(prev.stockById);
        for (const line of cart) {
          const stock = stockById.get(line.itemId);
          if (stock) {
            stockById.set(line.itemId, {
              ...stock,
              onHand: stock.onHand - line.qty,
              available: Math.max(0, stock.available - line.qty),
            });
          }
        }
        return { ...prev, stockById };
      });
    };
    try {
      const body = await api<{ sale: Sale }>("/api/counter/sales", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      setLastSale(body.sale);
      applyLocalDecrement();
      setCart([]);
      setUndoStack([]);
      setCashReceived("");
      setBillDiscount("");
      setMessage(`Bill ${body.sale.invoiceNumber} completed · change ${inr(body.sale.changePaise ?? 0)}`);
    } catch (err) {
      if (err instanceof ApiError) {
        setMessage(err.message);
      } else if (queueRef.current) {
        await queueRef.current.enqueue(payload.clientUuid, payload);
        applyLocalDecrement();
        setPendingSync((await queueRef.current.pending()).length);
        setCart([]);
        setUndoStack([]);
        setCashReceived("");
        setBillDiscount("");
        setMessage("Offline: sale saved on this device and will sync automatically.");
      } else {
        setMessage("Sale failed and could not be queued.");
      }
    } finally {
      setBusy(false);
      focusScan();
    }
  }, [busy, cart, discount, focusScan, received, session, total]);

  const holdBill = useCallback(async () => {
    if (cart.length === 0 || busy) return;
    setBusy(true);
    try {
      await api("/api/counter/holds", {
        method: "POST",
        body: JSON.stringify({
          label: `Held ${new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}`,
          lines: cart.map((l) => ({ itemId: l.itemId, quantity: l.qty })),
          customerName: null,
          customerPhone: null,
        }),
      });
      setCart([]);
      setUndoStack([]);
      await loadHeld();
      setMessage("Bill held.");
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Hold failed.");
    } finally {
      setBusy(false);
      focusScan();
    }
  }, [busy, cart, focusScan, loadHeld]);

  const resumeBill = useCallback(
    async (id: string) => {
      try {
        const body = await api<{ hold: HeldBill }>(`/api/counter/holds/${id}`, { method: "POST" });
        const ids = [...new Set(body.hold.lines.map((l) => l.itemId))].join(",");
        const items = await api<{ items: Array<{ item: Item; stock: StockLevel }> }>(
          `/api/counter/items?ids=${encodeURIComponent(ids)}`
        );
        const byId = new Map(items.items.map((e) => [e.item.id, e]));
        const restored: CartLine[] = [];
        for (const line of body.hold.lines) {
          const entry = byId.get(line.itemId);
          if (!entry) continue;
          const existing = restored.find((l) => l.itemId === line.itemId);
          const maxQty = Math.min(50, Math.max(0, entry.stock.available));
          if (existing) existing.qty = Math.min(maxQty, existing.qty + line.quantity);
          else
            restored.push({
              itemId: line.itemId,
              name: entry.item.name,
              mrpPaise: entry.item.mrpPaise,
              maxQty,
              qty: Math.min(maxQty, line.quantity),
              isRx: entry.item.isPrescriptionRequired,
              imageUrl: itemImageUrl(entry.item),
            });
        }
        setCart(restored);
        setUndoStack([]);
        await loadHeld();
        setMessage("Held bill resumed.");
      } catch (err) {
        setMessage(err instanceof Error ? err.message : "Resume failed.");
      }
    },
    [loadHeld]
  );

  const openCash = useCallback(async () => {
    try {
      await api("/api/counter/cash-session", {
        method: "POST",
        body: JSON.stringify({ openingCashPaise: parseRupees(openingCash) }),
      });
      setOpeningCash("");
      await loadCash();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Could not open cash session.");
    }
  }, [loadCash, openingCash]);

  const closeCash = useCallback(async () => {
    if (!cash) return;
    try {
      const body = await api<{ session: CashSession }>("/api/counter/cash-session/close", {
        method: "POST",
        body: JSON.stringify({ sessionId: cash.id, countedCashPaise: parseRupees(countedCash) }),
      });
      setCountedCash("");
      setMessage(
        `Day closed · expected ${inr(body.session.expectedCashPaise ?? 0)} · variance ${inr(body.session.variancePaise ?? 0)}`
      );
      await loadCash();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Could not close cash session.");
    }
  }, [cash, countedCash, loadCash]);

  const logout = useCallback(async () => {
    await fetch("/api/counter/session", { method: "DELETE" }).catch(() => undefined);
    catalogWarmKeyRef.current = null;
    catalogCacheRef.current = null;
    setCatalog(null);
    setSession(null);
    setCart([]);
    setCash(null);
    setScanMode("sell");
    setUndoStack([]);
    setReceiveLines([]);
    setReturnLines([]);
    setPackState(props.packLines ? createPackState(props.packOrderId ?? "", props.packLines) : null);
  }, [props.packLines, props.packOrderId]);

  const printLastSale = useCallback(() => {
    if (!lastSale) return;
    const win = window.open("", "_blank", "width=420,height=640");
    if (!win) return;
    win.document.open();
    win.document.write(buildReceiptHtml(lastSale, SHOP));
    win.document.close();
    win.focus();
    window.setTimeout(() => win.print(), 350);
  }, [lastSale]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "F2") {
        event.preventDefault();
        void holdBill();
      } else if (event.key === "F4") {
        event.preventDefault();
        void completeSale();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [holdBill, completeSale]);

  // / focus scan, ? shortcuts, Esc clear, Ctrl/Cmd+K hub. "/" and "?" are
  // only intercepted outside text inputs, so typing them never hijacks.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        router.push("/hub");
        return;
      }
      const target = event.target as HTMLElement | null;
      const typing =
        !!target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);
      if (event.key === "/" && !typing) {
        event.preventDefault();
        focusScan();
      } else if (event.key === "?" && !typing) {
        event.preventDefault();
        setShowShortcuts((v) => !v);
      } else if (event.key === "Escape") {
        if (unknownCode && scanMode === "sell") {
          closeNewProduct();
        } else if (showShortcuts) {
          setShowShortcuts(false);
          focusScan();
        } else {
          setSearch("");
          setApiSearchResults([]);
          setUnknownCode(null);
          focusScan();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [closeNewProduct, focusScan, router, scanMode, showShortcuts, unknownCode]);

  // Popups take focus to their first control (close button / name field).
  useEffect(() => {
    if (showShortcuts) shortcutsCloseRef.current?.focus();
  }, [showShortcuts]);

  useEffect(() => {
    if (unknownCode && scanMode === "sell") newNameRef.current?.focus();
  }, [unknownCode, scanMode]);

  // Ctrl/Cmd+Z undoes the last scan, but only from the scanner field or the
  // page body — never hijacking text undo in other inputs.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z")) return;
      const target = event.target as HTMLElement | null;
      const inScanField = target === scanRef.current || target === document.body || target === null;
      if (!inScanField) return;
      event.preventDefault();
      undoLastScan();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undoLastScan]);

  if (session === "loading") {
    return <div className="flex min-h-dvh items-center justify-center text-sm text-text-muted">Loading counter…</div>;
  }
  if (session === null) {
    return <PinLogin devSetup={devSetup} onLoggedIn={() => void loadSession()} />;
  }

  const canDiscount = session.role !== "cashier";
  const canCloseCash = session.role !== "cashier";

  return (
    <div className="flex min-h-dvh flex-col bg-surface text-text">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-surface-elevated px-4 py-3">
        <div className="flex items-center gap-3">
          <span className="font-display text-lg font-extrabold">Counter</span>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ${
              online ? "bg-mint/20 text-ink dark:text-mint" : "bg-coral/20 text-ink dark:text-cream"
            }`}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${online ? "bg-pine dark:bg-mint" : "bg-coral"}`} />
            {online ? "Online" : "Offline"}
          </span>
          {pendingSync > 0 ? (
            <span className="rounded-full bg-coral/15 px-2.5 py-1 text-[11px] font-semibold">
              {pendingSync} sale(s) waiting to sync
            </span>
          ) : null}
          <span className="rounded-full bg-surface-subtle px-2.5 py-1 text-[11px] font-semibold capitalize">
            {session.role}
          </span>
        </div>
        <div className="flex items-center gap-2">
          {cash ? (
            <span className="rounded-full bg-mint/15 px-2.5 py-1 text-[11px] font-semibold">
              Drawer open · {inr(cash.openingCashPaise)} opening
            </span>
          ) : (
            <span className="rounded-full bg-coral/15 px-2.5 py-1 text-[11px] font-semibold">No cash session</span>
          )}
          <button
            type="button"
            onClick={() => setShowShortcuts((v) => !v)}
            aria-expanded={showShortcuts}
            className="h-11 rounded-xl border border-border px-3 text-xs font-semibold hover:bg-surface-subtle"
          >
            Shortcuts
          </button>
          <button
            type="button"
            onClick={() => void logout()}
            className="h-11 rounded-xl border border-border px-3 text-xs font-semibold hover:bg-surface-subtle"
          >
            Sign out
          </button>
        </div>
      </header>

      {showShortcuts ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <button
            type="button"
            aria-label="Close shortcuts"
            onClick={() => {
              setShowShortcuts(false);
              focusScan();
            }}
            className="absolute inset-0 bg-black/50"
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Keyboard shortcuts"
            data-lenis-prevent
            className="scroll-slim relative max-h-[80dvh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-2xl border border-border bg-surface-elevated px-4 py-3 shadow-xl"
          >
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-display text-sm font-bold">Keyboard shortcuts</h2>
            <button
              ref={shortcutsCloseRef}
              type="button"
              onClick={() => {
                setShowShortcuts(false);
                focusScan();
              }}
              className="inline-flex h-11 items-center rounded-xl border border-border px-3 text-xs font-semibold hover:bg-surface-subtle"
            >
              Close
            </button>
          </div>
          <ul className="mt-2 grid gap-x-6 gap-y-1.5 text-xs sm:grid-cols-2">
            <li>
              <kbd className="mr-1.5 rounded border border-border bg-surface px-1.5 py-0.5 font-mono font-bold">F2</kbd>
              Hold bill
            </li>
            <li>
              <kbd className="mr-1.5 rounded border border-border bg-surface px-1.5 py-0.5 font-mono font-bold">F4</kbd>
              Complete sale
            </li>
            <li>
              <kbd className="mr-1.5 rounded border border-border bg-surface px-1.5 py-0.5 font-mono font-bold">Ctrl+Z</kbd>
              Undo last scan
            </li>
            <li>
              <kbd className="mr-1.5 rounded border border-border bg-surface px-1.5 py-0.5 font-mono font-bold">Ctrl+K</kbd>
              Go to hub (<Link href="/hub" className="font-semibold underline">/hub</Link>)
            </li>
            <li>
              <kbd className="mr-1.5 rounded border border-border bg-surface px-1.5 py-0.5 font-mono font-bold">/</kbd>
              Focus scan
            </li>
            <li>
              <kbd className="mr-1.5 rounded border border-border bg-surface px-1.5 py-0.5 font-mono font-bold">Esc</kbd>
              Clear search
            </li>
            <li>
              <kbd className="mr-1.5 rounded border border-border bg-surface px-1.5 py-0.5 font-mono font-bold">?</kbd>
              Show / hide these shortcuts
            </li>
          </ul>
          </div>
        </div>
      ) : null}

      {unknownCode && scanMode === "sell" ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <button
            type="button"
            aria-label="Close new product"
            onClick={closeNewProduct}
            className="absolute inset-0 bg-black/50"
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="New product not registered"
            data-lenis-prevent
            className="scroll-slim relative max-h-[80dvh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-2xl border border-border bg-surface-elevated p-4 shadow-xl"
          >
            <div className="flex items-center justify-between gap-3">
              <h2 className="font-display text-base font-bold">New product not registered</h2>
              <button
                type="button"
                onClick={closeNewProduct}
                className="inline-flex h-11 items-center rounded-xl border border-border px-3 text-xs font-semibold hover:bg-surface-subtle"
              >
                Close
              </button>
            </div>
            <p className="mt-1 text-xs text-text-muted">
              Unknown barcode <span className="font-mono font-semibold text-text">{unknownCode}</span> is not in the
              catalogue. Add it below — it goes straight on the bill.
            </p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void submitNewProduct();
              }}
              className="mt-3 grid gap-2"
            >
              <label htmlFor="new-product-barcode" className="text-xs font-semibold">
                Barcode
                <input
                  id="new-product-barcode"
                  value={unknownCode}
                  readOnly
                  className="mt-1 h-11 w-full rounded-xl border border-border bg-surface-subtle px-3 font-mono text-sm text-text-muted"
                />
              </label>
              <label htmlFor="new-product-name" className="text-xs font-semibold">
                Name
                <input
                  ref={newNameRef}
                  id="new-product-name"
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Item name"
                  className="mt-1 h-11 w-full rounded-xl border border-border bg-surface px-3 text-sm"
                />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label htmlFor="new-product-mrp" className="text-xs font-semibold">
                  MRP ₹
                  <input
                    id="new-product-mrp"
                    required
                    value={newMrp}
                    onChange={(e) => setNewMrp(e.target.value)}
                    placeholder="MRP ₹"
                    inputMode="decimal"
                    className="mt-1 h-11 w-full rounded-xl border border-border bg-surface px-3 text-sm"
                  />
                </label>
                <label htmlFor="new-product-gst" className="text-xs font-semibold">
                  GST %
                  <select
                    id="new-product-gst"
                    required
                    value={newGst}
                    onChange={(e) => setNewGst(e.target.value)}
                    className="mt-1 h-11 w-full rounded-xl border border-border bg-surface px-3 text-sm"
                  >
                    <option value="" disabled>
                      Choose GST %
                    </option>
                    {GST_RATE_OPTIONS.map((rate) => (
                      <option key={rate} value={rate}>
                        GST {rate}%
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <label htmlFor="new-product-qty" className="text-xs font-semibold">
                Opening qty
                <input
                  id="new-product-qty"
                  required
                  value={newOpeningQty}
                  onChange={(e) => setNewOpeningQty(e.target.value)}
                  placeholder="Opening qty"
                  inputMode="numeric"
                  className="mt-1 h-11 w-full rounded-xl border border-border bg-surface px-3 text-sm"
                />
              </label>
              <label htmlFor="new-product-photo" className="text-xs font-semibold">
                Photo (optional)
                <input
                  id="new-product-photo"
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(e) => setNewPhoto(e.target.files?.[0] ?? null)}
                  className="mt-1 min-h-11 w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm"
                />
              </label>
              {newPhotoNote ? (
                <p role="status" className="rounded-xl border border-border bg-surface-subtle px-3 py-2 text-xs font-medium">
                  {newPhotoNote}
                </p>
              ) : null}
              {newFormError ? (
                <p role="alert" className="rounded-xl border border-coral/50 bg-coral/10 px-3 py-2 text-xs font-semibold">
                  {newFormError}
                </p>
              ) : null}
              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={newSubmitting}
                  className="h-11 flex-1 rounded-xl bg-coral px-4 text-xs font-bold text-ink disabled:opacity-50"
                >
                  Save &amp; add to bill
                </button>
                <button
                  type="button"
                  onClick={closeNewProduct}
                  className="h-11 rounded-xl border border-border px-4 text-xs font-semibold hover:bg-surface-subtle"
                >
                  Cancel
                </button>
              </div>
            </form>
            <div className="mt-4 border-t border-border pt-3">
              <p className="text-xs font-semibold">Link to an existing item instead</p>
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search item name or barcode"
                aria-label="Search item name or barcode"
                className="mt-2 h-11 w-full rounded-xl border border-border bg-surface px-3 text-sm"
              />
              <div className="mt-2 max-h-48 space-y-1 overflow-y-auto">
                {searchResults.map(({ item, stock }) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      addToCart(item, stock);
                      closeNewProduct();
                    }}
                    className="flex min-h-11 w-full items-center justify-between gap-2 rounded-lg border border-border bg-surface px-3 py-2 text-left text-sm hover:bg-surface-subtle"
                  >
                    <span className="truncate">{item.name}</span>
                    <span className="shrink-0 text-xs text-text-muted">
                      {inr(item.mrpPaise)} · {stock.available} left
                    </span>
                  </button>
                ))}
                {searchResults.length === 0 ? (
                  <p className="text-xs text-text-muted">No match. Add it as a new product above.</p>
                ) : null}
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {!cash ? (
        <div className="flex flex-wrap items-center gap-2 border-b border-border bg-surface-subtle/50 px-4 py-2.5 text-sm">
          <span className="font-semibold">Open the cash drawer:</span>
          <input
            value={openingCash}
            onChange={(e) => setOpeningCash(e.target.value)}
            placeholder="Opening cash ₹"
            inputMode="decimal"
            className="h-11 w-36 rounded-xl border border-border bg-surface px-3 text-sm"
          />
          <button
            type="button"
            onClick={() => void openCash()}
            className="h-11 rounded-xl bg-coral px-4 text-xs font-bold text-ink"
          >
            Open session
          </button>
          {canCloseCash ? null : <span className="text-xs text-text-muted">Ask a manager to open the drawer.</span>}
        </div>
      ) : canCloseCash ? (
        <div className="flex flex-wrap items-center gap-2 border-b border-border bg-surface-subtle/50 px-4 py-2.5 text-sm">
          <span className="font-semibold">Close day:</span>
          <input
            value={countedCash}
            onChange={(e) => setCountedCash(e.target.value)}
            placeholder="Counted cash ₹"
            inputMode="decimal"
            className="h-11 w-36 rounded-xl border border-border bg-surface px-3 text-sm"
          />
          <button
            type="button"
            onClick={() => void closeCash()}
            className="h-11 rounded-xl border border-border bg-surface px-4 text-xs font-semibold"
          >
            Close &amp; reconcile
          </button>
        </div>
      ) : null}

      <div className="grid flex-1 gap-4 p-4 lg:grid-cols-[1fr_380px]">
        <div className="flex min-h-0 flex-col gap-4">
          <div role="group" aria-label="Scanner mode" className="grid grid-cols-4 gap-2">
            {SCAN_MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                aria-pressed={scanMode === m.id}
                onClick={() => switchMode(m.id)}
                className={`h-12 rounded-2xl text-sm font-bold ${
                  scanMode === m.id ? "bg-coral text-ink" : "border border-border bg-surface-elevated hover:bg-surface-subtle"
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={undoLastScan}
              disabled={undoStack.length === 0}
              className="h-11 flex-1 rounded-xl border border-border px-3 text-xs font-semibold disabled:opacity-40"
            >
              Undo last scan{undoStack.length > 0 ? ` (${undoStack.length})` : ""}
            </button>
            <button
              type="button"
              aria-pressed={soundMuted}
              onClick={() => setSoundMuted((v) => !v)}
              className="h-11 flex-1 rounded-xl border border-border px-3 text-xs font-semibold"
            >
              Sound: {soundMuted ? "Off" : "On"}
            </button>
            {cameraSupported && !cameraOn ? (
              <button
                type="button"
                onClick={() => void startCamera()}
                className="h-11 flex-1 rounded-xl border border-border px-3 text-xs font-semibold"
              >
                Camera scan
              </button>
            ) : null}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleScan(code);
            }}
            className="flex items-center gap-2"
          >
            <input
              ref={scanRef}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              onBlur={() => window.setTimeout(() => {
                if (document.activeElement === document.body) focusScan();
              }, 0)}
              placeholder="Scan barcode or type it and press Enter"
              autoComplete="off"
              className="h-14 w-full rounded-2xl border-2 border-pine/40 bg-surface-elevated px-4 font-mono text-lg focus:border-pine focus:outline-none dark:border-mint/40 dark:focus:border-mint"
            />
            <button type="submit" className="h-14 shrink-0 rounded-2xl bg-coral px-5 text-sm font-bold text-ink">
              Add
            </button>
          </form>

          {cameraSupported ? (
            <section
              className={`overflow-hidden rounded-2xl border border-border bg-surface-elevated ${cameraOn ? "" : "hidden"}`}
              aria-hidden={!cameraOn}
            >
              <video ref={videoRef} className="aspect-video w-full bg-black" muted playsInline />
              {cameraOn ? (
                <button
                  type="button"
                  onClick={stopCamera}
                  className="m-3 inline-flex h-11 items-center rounded-xl border border-border px-4 text-xs font-semibold"
                >
                  Stop camera
                </button>
              ) : null}
            </section>
          ) : null}

          {scanMode === "sell" ? (
          <div className="min-h-[200px] flex-1 overflow-y-auto rounded-2xl border border-border bg-surface-elevated">
            {cart.length === 0 ? (
              <p className="p-6 text-center text-sm text-text-muted">Scan the first item to start a bill.</p>
            ) : (
              <ul className="divide-y divide-border">
                {cart.map((line) => (
                  <li key={line.itemId} className="flex flex-wrap items-center gap-3 px-4 py-3">
                    {line.imageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element -- registered image URL from the item payload; no next/image host config exists for it
                      <img
                        src={line.imageUrl}
                        alt=""
                        className="h-11 w-11 shrink-0 rounded-xl object-cover"
                      />
                    ) : (
                      <span
                        aria-hidden="true"
                        className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-surface-subtle text-text-muted"
                      >
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                          <rect x="3" y="5" width="18" height="14" rx="2" />
                          <circle cx="8.5" cy="10" r="1.6" />
                          <path d="M21 16l-5-5-9 9" />
                        </svg>
                      </span>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold">{line.name}</p>
                      <p className="font-mono text-xs text-text-muted">
                        {inr(line.mrpPaise)} each {line.isRx ? "· Rx" : ""}
                      </p>
                    </div>
                    <div className="inline-flex h-11 items-center rounded-xl border border-border">
                      <button
                        type="button"
                        aria-label={`Decrease ${line.name}`}
                        onClick={() =>
                          setCart((prev) =>
                            prev.map((l) => (l.itemId === line.itemId ? { ...l, qty: Math.max(1, l.qty - 1) } : l))
                          )
                        }
                        className="h-11 w-11 rounded-l-xl hover:bg-surface-subtle"
                      >
                        −
                      </button>
                      <span className="w-10 text-center text-sm font-bold">{line.qty}</span>
                      <button
                        type="button"
                        aria-label={`Increase ${line.name}`}
                        disabled={line.qty >= line.maxQty}
                        onClick={() =>
                          setCart((prev) =>
                            prev.map((l) =>
                              l.itemId === line.itemId ? { ...l, qty: Math.min(l.maxQty, l.qty + 1) } : l
                            )
                          )
                        }
                        className="h-11 w-11 rounded-r-xl hover:bg-surface-subtle disabled:opacity-40"
                      >
                        +
                      </button>
                    </div>
                    <span className="w-20 text-right font-mono text-sm font-bold">{inr(line.mrpPaise * line.qty)}</span>
                    <button
                      type="button"
                      aria-label={`Remove ${line.name}`}
                      onClick={() => setCart((prev) => prev.filter((l) => l.itemId !== line.itemId))}
                      className="h-11 w-11 rounded-xl text-text-muted hover:bg-surface-subtle hover:text-coral"
                    >
                      ×
                    </button>
                    <div className="flex w-full flex-wrap items-center gap-1.5 pl-14" aria-label={`Quantity for ${line.name}`}>
                      {QTY_CHIPS.map((chip) => (
                        <button
                          key={chip}
                          type="button"
                          aria-label={`Quantity ${chip}`}
                          aria-pressed={line.qty === chip}
                          disabled={chip > line.maxQty}
                          onClick={() =>
                            setCart((prev) =>
                              prev.map((l) =>
                                l.itemId === line.itemId ? { ...l, qty: qtyForChip(chip, l.maxQty) } : l
                              )
                            )
                          }
                          className={`h-11 min-w-11 rounded-xl border px-3 text-xs font-bold disabled:opacity-35 ${
                            line.qty === chip
                              ? "border-pine bg-pine text-cream dark:border-mint dark:bg-mint dark:text-ink"
                              : "border-border hover:bg-surface-subtle"
                          }`}
                        >
                          {chip}
                        </button>
                      ))}
                      <input
                        key={`${line.itemId}-${line.qty}`}
                        aria-label={`Custom quantity for ${line.name}`}
                        defaultValue={line.qty}
                        inputMode="numeric"
                        placeholder="Custom qty"
                        className="h-11 w-24 rounded-xl border border-border bg-surface px-2 text-center font-mono text-sm"
                        onKeyDown={(e) => {
                          if (e.key !== "Enter") return;
                          e.preventDefault();
                          const parsed = parseCustomQty(e.currentTarget.value, line.maxQty);
                          if (parsed !== null) {
                            setCart((prev) =>
                              prev.map((l) => (l.itemId === line.itemId ? { ...l, qty: clampLineQty(parsed, l.maxQty) } : l))
                            );
                          }
                          e.currentTarget.blur();
                        }}
                        onBlur={(e) => {
                          const parsed = parseCustomQty(e.currentTarget.value, line.maxQty);
                          if (parsed !== null && parsed !== line.qty) {
                            setCart((prev) =>
                              prev.map((l) => (l.itemId === line.itemId ? { ...l, qty: clampLineQty(parsed, l.maxQty) } : l))
                            );
                          }
                        }}
                      />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
          ) : scanMode === "receive" ? (
            <div className="min-h-[200px] flex-1 overflow-y-auto rounded-2xl border border-border bg-surface-elevated p-4">
              <div className="flex flex-wrap items-end gap-2">
                <label className="text-xs font-semibold">
                  Qty per scan
                  <input
                    value={receiveQty}
                    onChange={(e) => setReceiveQty(e.target.value)}
                    inputMode="numeric"
                    className="mt-1 h-12 w-28 rounded-xl border border-border bg-surface px-3 text-right font-mono text-lg"
                  />
                </label>
                <p className="pb-2 text-xs text-text-muted">
                  Each scan adds that many units. Posting sends one receive movement per line to owner stock (manager/owner).
                </p>
              </div>
              {receiveLines.length === 0 ? (
                <p className="p-6 text-center text-sm text-text-muted">Scan the first received item.</p>
              ) : (
                <ul className="mt-3 divide-y divide-border">
                  {receiveLines.map((line) => (
                    <li key={line.itemId} className="flex items-center gap-3 py-3">
                      <span className="min-w-0 flex-1 truncate text-sm font-semibold">{line.name}</span>
                      <span className="font-mono text-sm font-bold">× {line.quantity}</span>
                      <button
                        type="button"
                        aria-label={`Remove ${line.name} from receipt`}
                        onClick={() => setReceiveLines((prev) => prev.filter((l) => l.itemId !== line.itemId))}
                        className="h-11 w-11 rounded-xl text-text-muted hover:bg-surface-subtle hover:text-coral"
                      >
                        ×
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : scanMode === "pack" ? (
            <div className="min-h-[200px] flex-1 overflow-y-auto rounded-2xl border border-border bg-surface-elevated p-4">
              <div className="flex flex-wrap items-end gap-2">
                <label className="min-w-48 flex-1 text-xs font-semibold">
                  Online order id
                  <input
                    value={packOrderIdInput}
                    onChange={(e) => setPackOrderIdInput(e.target.value)}
                    placeholder="Order id to pack"
                    className="mt-1 h-12 w-full rounded-xl border border-border bg-surface px-3 font-mono text-sm"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => void loadPackOrder()}
                  className="h-12 rounded-xl bg-coral px-4 text-xs font-bold text-ink"
                >
                  Load order
                </button>
              </div>
              <p className="mt-2 text-xs text-text-muted">
                Verify-only: ticking items off moves no stock. Stock was reserved at order time and converts on delivery.
              </p>
              {!packState ? (
                <p className="p-6 text-center text-sm text-text-muted">Load an order, then scan each of its items.</p>
              ) : packState.lines.length === 0 ? (
                <p className="p-6 text-center text-sm text-text-muted">This order has no reserved/mapped lines to pack.</p>
              ) : (
                <ul className="mt-3 divide-y divide-border">
                  {packState.lines.map((line) => {
                    const done = line.scanned >= line.quantity;
                    return (
                      <li key={line.itemId} className="flex items-center gap-3 py-3">
                        <span
                          aria-hidden="true"
                          className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-bold ${done ? "bg-pine text-ink dark:bg-mint" : "border border-border text-text-muted"}`}
                        >
                          {done ? "✓" : ""}
                        </span>
                        <span className="min-w-0 flex-1 truncate text-sm font-semibold">{line.name}</span>
                        <span className={`font-mono text-sm font-bold ${done ? "text-pine dark:text-mint" : ""}`}>
                          {line.scanned}/{line.quantity}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          ) : (
            <div className="min-h-[200px] flex-1 overflow-y-auto rounded-2xl border border-border bg-surface-elevated p-4">
              <div className="flex flex-wrap items-end gap-2">
                <label className="min-w-48 flex-1 text-xs font-semibold">
                  Sale id to return against
                  <input
                    value={returnSaleId}
                    onChange={(e) => setReturnSaleId(e.target.value)}
                    placeholder="Sale id (invoice)"
                    className="mt-1 h-12 w-full rounded-xl border border-border bg-surface px-3 font-mono text-sm"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => void loadReturnSale()}
                  className="h-12 rounded-xl border border-border px-4 text-xs font-bold"
                >
                  Load sale
                </button>
                <label className="text-xs font-semibold">
                  Qty per scan
                  <input
                    value={returnQty}
                    onChange={(e) => setReturnQty(e.target.value)}
                    inputMode="numeric"
                    className="mt-1 block h-12 w-28 rounded-xl border border-border bg-surface px-3 text-right font-mono text-lg"
                  />
                </label>
              </div>
              {returnLines.length === 0 ? (
                <p className="p-6 text-center text-sm text-text-muted">Scan the first returned item.</p>
              ) : (
                <ul className="mt-3 divide-y divide-border">
                  {returnLines.map((line) => (
                    <li key={line.itemId} className="flex items-center gap-3 py-3">
                      <span className="min-w-0 flex-1 truncate text-sm font-semibold">{line.name}</span>
                      <span className="font-mono text-sm font-bold">× {line.quantity}</span>
                      {line.soldQuantity !== null ? <span className="text-xs text-text-muted">of {line.soldQuantity} sold</span> : null}
                      <button
                        type="button"
                        aria-label={`Remove ${line.name} from return`}
                        onClick={() => setReturnLines((prev) => prev.filter((l) => l.itemId !== line.itemId))}
                        className="h-11 w-11 rounded-xl text-text-muted hover:bg-surface-subtle hover:text-coral"
                      >
                        ×
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {scanMode === "sell" && held.length > 0 ? (
            <div className="rounded-2xl border border-border bg-surface-elevated p-3">
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-text-muted">Held bills</p>
              <div className="flex flex-wrap gap-2">
                {held.map((bill) => (
                  <button
                    key={bill.id}
                    type="button"
                    onClick={() => void resumeBill(bill.id)}
                    className="h-11 rounded-xl border border-border px-3 text-xs font-semibold hover:bg-surface-subtle"
                  >
                    {bill.label} · {bill.lines.length} line(s)
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </div>

        <aside className="flex flex-col gap-3 rounded-2xl border border-border bg-surface-elevated p-4">
          {scanMode === "sell" ? (
            <>
          <h2 className="font-display text-lg font-bold">Payment</h2>
          <div className="space-y-1.5 text-sm">
            <div className="flex justify-between text-text-muted">
              <span>Items</span>
              <span className="font-mono font-semibold text-text">{inr(subtotal)}</span>
            </div>
            {canDiscount ? (
              <label className="flex items-center justify-between gap-2 text-text-muted">
                <span>Bill discount ₹</span>
                <input
                  value={billDiscount}
                  onChange={(e) => setBillDiscount(e.target.value)}
                  inputMode="decimal"
                  className="h-11 w-24 rounded-lg border border-border bg-surface px-2 text-right text-sm text-text"
                />
              </label>
            ) : null}
            {discount > 0 ? (
              <div className="flex justify-between text-pine dark:text-mint">
                <span>Discount</span>
                <span className="font-mono">−{inr(discount)}</span>
              </div>
            ) : null}
            <div className="flex justify-between border-t border-border pt-2 text-base font-bold">
              <span>Total</span>
              <span className="font-mono text-xl">{inr(total)}</span>
            </div>
          </div>

          <label className="text-xs font-semibold">
            Cash received ₹
            <input
              value={cashReceived}
              onChange={(e) => setCashReceived(e.target.value)}
              inputMode="decimal"
              className="mt-1 h-12 w-full rounded-xl border border-border bg-surface px-3 text-right font-mono text-lg"
            />
          </label>
          <div className="flex flex-wrap gap-1.5">
            {[total, 10000, 20000, 50000, 100000, 200000].map((amount) => (
              <button
                key={amount}
                type="button"
                onClick={() => setCashReceived((amount / 100).toFixed(0))}
                className="h-9 rounded-lg border border-border px-2.5 text-xs font-semibold hover:bg-surface-subtle"
              >
                {inr(amount)}
              </button>
            ))}
          </div>
          <div className="flex justify-between text-sm">
            <span className="text-text-muted">Change</span>
            <span className={`font-mono font-bold ${change < 0 ? "text-coral" : ""}`}>{inr(Math.max(0, change))}</span>
          </div>

          {message ? (
            <p role="status" className="rounded-xl border border-border bg-surface-subtle px-3 py-2 text-xs font-medium">
              {message}
            </p>
          ) : null}

          <button
            type="button"
            onClick={() => void completeSale()}
            disabled={busy || cart.length === 0}
            className="h-13 rounded-2xl bg-coral text-base font-bold text-ink disabled:opacity-50"
          >
            Complete sale (F4)
          </button>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => void holdBill()}
              disabled={busy || cart.length === 0}
              className="h-11 flex-1 rounded-xl border border-border text-xs font-semibold disabled:opacity-50"
            >
              Hold (F2)
            </button>
            <button
              type="button"
              onClick={() => {
                setCart([]);
                setUndoStack([]);
                setCashReceived("");
                setBillDiscount("");
                setMessage(null);
                focusScan();
              }}
              className="h-11 flex-1 rounded-xl border border-border text-xs font-semibold"
            >
              Clear
            </button>
          </div>
          {lastSale ? (
            <button
              type="button"
              onClick={printLastSale}
              className="h-11 rounded-xl border border-pine/30 bg-pine/10 text-xs font-bold text-pine dark:border-mint/30 dark:text-mint"
            >
              Print last receipt ({lastSale.invoiceNumber})
            </button>
          ) : null}
            </>
          ) : (
            <>
              <h2 className="font-display text-lg font-bold">
                {scanMode === "receive" ? "Receive stock" : scanMode === "pack" ? "Pack order" : "Return items"}
              </h2>
              {message ? (
                <p role="status" className="rounded-xl border border-border bg-surface-subtle px-3 py-2 text-xs font-medium">
                  {message}
                </p>
              ) : null}

              {scanMode === "receive" ? (
                <>
                  <p className="text-sm text-text-muted">
                    {receiveLines.length} line(s) · {receiveLines.reduce((s, l) => s + l.quantity, 0)} units waiting
                    to post.
                  </p>
                  {session.role === "cashier" ? (
                    <p className="text-xs font-semibold text-coral">
                      Receiving is a manager/owner action; the server will refuse a cashier posting.
                    </p>
                  ) : null}
                  <label className="text-xs font-semibold">
                    Reason (optional)
                    <input
                      value={receiveReason}
                      onChange={(e) => setReceiveReason(e.target.value)}
                      placeholder="Supplier / bill no."
                      className="mt-1 h-11 w-full rounded-xl border border-border bg-surface px-3 text-sm"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => void submitReceive()}
                    disabled={busy || receiveLines.length === 0}
                    className="h-13 rounded-2xl bg-coral text-base font-bold text-ink disabled:opacity-50"
                  >
                    Post receipt to stock
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setReceiveLines([]);
                      setUndoStack([]);
                      focusScan();
                    }}
                    className="h-11 rounded-xl border border-border text-xs font-semibold"
                  >
                    Clear receipt
                  </button>
                </>
              ) : scanMode === "pack" ? (
                <>
                  <p className="text-sm text-text-muted">
                    {packState
                      ? `${packProgress(packState).tickedLines}/${packProgress(packState).totalLines} lines · ${packProgress(packState).scannedUnits}/${packProgress(packState).totalUnits} units ticked${packState.completed ? " · verified" : ""}`
                      : "No order loaded yet."}
                  </p>
                  <p className="text-xs text-text-muted">
                    Verification only — completing this pack moves no stock. The reservation converts on delivery.
                  </p>
                  <label className="text-xs font-semibold">
                    Short-pack reason (only if something is missing)
                    <input
                      value={packShortReason}
                      onChange={(e) => setPackShortReason(e.target.value)}
                      placeholder="e.g. Item out of stock"
                      className="mt-1 h-11 w-full rounded-xl border border-border bg-surface px-3 text-sm"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={completePackVerification}
                    disabled={!packState || packState.completed}
                    className="h-13 rounded-2xl bg-coral text-base font-bold text-ink disabled:opacity-50"
                  >
                    Complete pack verification
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPackState(null);
                      setPackShortReason("");
                      setUndoStack([]);
                      focusScan();
                    }}
                    className="h-11 rounded-xl border border-border text-xs font-semibold"
                  >
                    Unload order
                  </button>
                </>
              ) : (
                <>
                  <p className="text-sm text-text-muted">
                    {returnLines.length} line(s) · {returnLines.reduce((s, l) => s + l.quantity, 0)} units to return
                    {returnSaleId.trim() ? ` against ${returnSaleId.trim()}` : ""}.
                  </p>
                  {session.role === "cashier" ? (
                    <p className="text-xs font-semibold text-coral">
                      Returns are a manager/owner action; the server will refuse a cashier return.
                    </p>
                  ) : null}
                  <label className="text-xs font-semibold">
                    Return reason (required)
                    <input
                      value={returnReason}
                      onChange={(e) => setReturnReason(e.target.value)}
                      placeholder="Why is this being returned?"
                      className="mt-1 h-11 w-full rounded-xl border border-border bg-surface px-3 text-sm"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => void submitReturn()}
                    disabled={busy || returnLines.length === 0}
                    className="h-13 rounded-2xl bg-coral text-base font-bold text-ink disabled:opacity-50"
                  >
                    Submit return
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setReturnLines([]);
                      setUndoStack([]);
                      focusScan();
                    }}
                    className="h-11 rounded-xl border border-border text-xs font-semibold"
                  >
                    Clear return
                  </button>
                </>
              )}
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
