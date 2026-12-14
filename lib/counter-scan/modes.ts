/**
 * Pure scan-mode logic for the counter scanner (Sell / Receive / Pack / Return).
 *
 * These helpers are framework-free and immutable: every function takes the
 * current local state and returns the next local state. They perform NO
 * network calls and NO stock writes. In particular PackMode is verify-only:
 * stock for an online order was reserved when the order was placed and is
 * converted (deducted) by the bridge on delivery (`reserve_convert`), so
 * ticking items off a pack list must never move stock again.
 */

export type ScanMode = "sell" | "receive" | "pack" | "return";

export const SCAN_MODES: ReadonlyArray<{ id: ScanMode; label: string }> = [
  { id: "sell", label: "Sell" },
  { id: "receive", label: "Receive" },
  { id: "pack", label: "Pack" },
  { id: "return", label: "Return" },
];

/** Normalised scanner code (same normalisation as the catalog cache / repos). */
export function normalizeScanCode(code: string): string {
  return code.replace(/[^0-9A-Za-z]/g, "").toUpperCase();
}

function assertPositiveIntQty(quantity: number, label = "quantity"): void {
  if (!Number.isInteger(quantity) || quantity <= 0) {
    throw new RangeError(`${label} must be a positive integer, got ${quantity}`);
  }
}

/* --------------------------------- Undo stack --------------------------------- */

/**
 * One recorded scan. `delta` is how many units the scan added to the mode's
 * local state (pack: how many units it ticked). `createdLine` marks a sell
 * scan that created the cart line, so undo removes the line again.
 */
export interface ScanUndoEvent {
  mode: ScanMode;
  itemId: string;
  code: string;
  delta: number;
  createdLine?: boolean;
}

export const UNDO_STACK_MAX = 100;

export function pushScanUndo(stack: readonly ScanUndoEvent[], event: ScanUndoEvent): ScanUndoEvent[] {
  const next = [...stack, event];
  return next.length > UNDO_STACK_MAX ? next.slice(next.length - UNDO_STACK_MAX) : next;
}

export function popScanUndo(
  stack: readonly ScanUndoEvent[]
): { stack: ScanUndoEvent[]; event: ScanUndoEvent | null } {
  if (stack.length === 0) return { stack: [], event: null };
  return { stack: stack.slice(0, -1), event: stack[stack.length - 1] ?? null };
}

/* ----------------------------------- Sell ----------------------------------- */

export interface SellScanItem {
  id: string;
  name: string;
  mrpPaise: number;
  isPrescriptionRequired: boolean;
}

export interface SellLine {
  itemId: string;
  name: string;
  mrpPaise: number;
  maxQty: number;
  qty: number;
  isRx: boolean;
}

/** Same per-line cap the counter screen has always used. */
export const SELL_MAX_PER_LINE = 50;

export type SellScanOutcome = "added" | "incremented" | "capped" | "out_of_stock";

export interface SellScanResult {
  lines: SellLine[];
  outcome: SellScanOutcome;
  message: string | null;
  createdLine: boolean;
}

/** Add one scanned unit to the bill (extracted from the original addToCart). */
export function applySellScan(
  lines: readonly SellLine[],
  item: SellScanItem,
  available: number,
  maxPerLine: number = SELL_MAX_PER_LINE
): SellScanResult {
  const maxQty = Math.min(maxPerLine, Math.max(0, Math.floor(available)));
  if (maxQty <= 0) {
    return { lines: [...lines], outcome: "out_of_stock", message: `${item.name} is out of stock.`, createdLine: false };
  }
  const existing = lines.find((l) => l.itemId === item.id);
  if (existing) {
    if (existing.qty >= existing.maxQty) {
      return {
        lines: [...lines],
        outcome: "capped",
        message: `Only ${existing.maxQty} available for ${item.name}.`,
        createdLine: false,
      };
    }
    return {
      lines: lines.map((l) => (l.itemId === item.id ? { ...l, qty: l.qty + 1 } : l)),
      outcome: "incremented",
      message: null,
      createdLine: false,
    };
  }
  return {
    lines: [
      ...lines,
      {
        itemId: item.id,
        name: item.name,
        mrpPaise: item.mrpPaise,
        maxQty,
        qty: 1,
        isRx: item.isPrescriptionRequired,
      },
    ],
    outcome: "added",
    message: null,
    createdLine: true,
  };
}

/** Reverse one sell scan: remove a created line, otherwise decrement by delta. */
export function undoSellScan(lines: readonly SellLine[], event: ScanUndoEvent): SellLine[] {
  if (event.createdLine) return lines.filter((l) => l.itemId !== event.itemId);
  const out: SellLine[] = [];
  for (const line of lines) {
    if (line.itemId !== event.itemId) {
      out.push(line);
      continue;
    }
    const qty = line.qty - event.delta;
    if (qty > 0) out.push({ ...line, qty });
  }
  return out;
}

/** Bill lines for POST /api/counter/sales. */
export function buildSaleLines(lines: readonly SellLine[]): Array<{ itemId: string; quantity: number }> {
  return lines.map((l) => ({ itemId: l.itemId, quantity: l.qty }));
}

/* ---------------------------------- Receive ---------------------------------- */

export interface ReceiveScanItem {
  id: string;
  name: string;
}

export interface ReceiveLine {
  itemId: string;
  name: string;
  quantity: number;
}

export type ReceiveScanOutcome = "added" | "incremented";

export interface ReceiveScanResult {
  lines: ReceiveLine[];
  outcome: ReceiveScanOutcome;
  applied: number;
}

/** Accumulate a received quantity for one item (same item merges). */
export function applyReceiveScan(
  lines: readonly ReceiveLine[],
  item: ReceiveScanItem,
  quantity: number = 1
): ReceiveScanResult {
  assertPositiveIntQty(quantity);
  const existing = lines.find((l) => l.itemId === item.id);
  if (existing) {
    return {
      lines: lines.map((l) => (l.itemId === item.id ? { ...l, quantity: l.quantity + quantity } : l)),
      outcome: "incremented",
      applied: quantity,
    };
  }
  return {
    lines: [...lines, { itemId: item.id, name: item.name, quantity }],
    outcome: "added",
    applied: quantity,
  };
}

export function undoReceiveScan(lines: readonly ReceiveLine[], event: ScanUndoEvent): ReceiveLine[] {
  const out: ReceiveLine[] = [];
  for (const line of lines) {
    if (line.itemId !== event.itemId) {
      out.push(line);
      continue;
    }
    const quantity = line.quantity - event.delta;
    if (quantity > 0) out.push({ ...line, quantity });
  }
  return out;
}

/** The owner stock API accepts a single receive movement of 1..10000 units. */
export const RECEIVE_MAX_PER_MOVEMENT = 10000;

export function validateReceiveLines(lines: readonly ReceiveLine[]): string[] {
  const errors: string[] = [];
  if (lines.length === 0) errors.push("Scan at least one item to receive.");
  for (const line of lines) {
    if (!Number.isInteger(line.quantity) || line.quantity <= 0) {
      errors.push(`${line.name}: quantity must be a positive integer.`);
    } else if (line.quantity > RECEIVE_MAX_PER_MOVEMENT) {
      errors.push(`${line.name}: ${line.quantity} exceeds the ${RECEIVE_MAX_PER_MOVEMENT}-unit receive limit; post it in smaller batches.`);
    }
  }
  return errors;
}

export interface ReceivePayload {
  itemId: string;
  mode: "receive";
  quantity: number;
  reason?: string;
}

/** One POST /api/counter/owner/stock payload (mode=receive) per line. */
export function buildReceivePayloads(lines: readonly ReceiveLine[], reason?: string | null): ReceivePayload[] {
  const errors = validateReceiveLines(lines);
  if (errors.length > 0) throw new Error(errors[0]);
  const trimmed = reason?.trim() || undefined;
  return lines.map((l) => ({
    itemId: l.itemId,
    mode: "receive" as const,
    quantity: l.quantity,
    ...(trimmed ? { reason: trimmed } : {}),
  }));
}

/* ------------------------------------ Pack ------------------------------------ */

export interface PackLineInput {
  itemId: string;
  quantity: number;
  name?: string;
  barcodes?: readonly string[];
  /** Storefront product id when it differs from the counter item id. */
  sourceProductId?: string | null;
}

export interface PackLine {
  itemId: string;
  name: string;
  quantity: number;
  scanned: number;
  barcodes: string[];
  sourceProductId: string | null;
}

export interface PackState {
  orderId: string;
  lines: PackLine[];
  shortReason: string | null;
  completed: boolean;
}

export function createPackState(orderId: string, lines: readonly PackLineInput[]): PackState {
  const merged = new Map<string, PackLine>();
  for (const input of lines) {
    assertPositiveIntQty(input.quantity, "pack quantity");
    const key = input.itemId;
    const existing = merged.get(key);
    if (existing) {
      existing.quantity += input.quantity;
      for (const code of input.barcodes ?? []) {
        const norm = normalizeScanCode(code);
        if (norm && !existing.barcodes.includes(norm)) existing.barcodes.push(norm);
      }
    } else {
      merged.set(key, {
        itemId: input.itemId,
        name: input.name?.trim() || input.itemId,
        quantity: input.quantity,
        scanned: 0,
        barcodes: [...new Set((input.barcodes ?? []).map(normalizeScanCode).filter(Boolean))],
        sourceProductId: input.sourceProductId?.trim() || null,
      });
    }
  }
  return { orderId, lines: [...merged.values()], shortReason: null, completed: false };
}

export interface PackScanRef {
  itemId?: string | null;
  code?: string | null;
  sourceProductId?: string | null;
}

export type PackScanOutcome = "ticked" | "already_complete" | "not_on_order";

export interface PackScanResult {
  state: PackState;
  outcome: PackScanOutcome;
  line: PackLine | null;
  message: string | null;
}

function packMatches(line: PackLine, ref: PackScanRef): boolean {
  if (ref.itemId && line.itemId === ref.itemId) return true;
  if (ref.sourceProductId && line.sourceProductId === ref.sourceProductId) return true;
  // A storefront order line whose productId could not be resolved to a counter
  // item keeps productId as itemId, so a direct itemId match above covers it.
  if (ref.code) {
    const norm = normalizeScanCode(ref.code);
    if (norm && line.barcodes.includes(norm)) return true;
  }
  return false;
}

/**
 * Tick one scanned unit off the pack list. VERIFY ONLY: this mutates no
 * stock — the reservation made at order time converts on delivery.
 */
export function applyPackScan(state: PackState, ref: PackScanRef): PackScanResult {
  if (state.completed) {
    return { state, outcome: "already_complete", line: null, message: "This pack is already completed and verified." };
  }
  const index = state.lines.findIndex((l) => packMatches(l, ref));
  if (index < 0) {
    const what = ref.code ? ` ${normalizeScanCode(ref.code)}` : "";
    return { state, outcome: "not_on_order", line: null, message: `Scanned item${what} is not on order ${state.orderId || "(no order)"}.` };
  }
  const line = state.lines[index]!;
  if (line.scanned >= line.quantity) {
    return {
      state,
      outcome: "already_complete",
      line,
      message: `${line.name} is already fully ticked (${line.quantity}/${line.quantity}).`,
    };
  }
  const updated: PackLine = { ...line, scanned: line.scanned + 1 };
  const lines = state.lines.map((l, i) => (i === index ? updated : l));
  return {
    state: { ...state, lines },
    outcome: "ticked",
    line: updated,
    message: updated.scanned >= updated.quantity ? `${updated.name} complete (${updated.quantity}/${updated.quantity}).` : null,
  };
}

export function undoPackScan(state: PackState, event: ScanUndoEvent): PackState {
  if (state.completed) return state;
  const lines = state.lines.map((l) =>
    l.itemId === event.itemId ? { ...l, scanned: Math.max(0, l.scanned - event.delta) } : l
  );
  return { ...state, lines };
}

export interface PackProgress {
  totalLines: number;
  tickedLines: number;
  totalUnits: number;
  scannedUnits: number;
  complete: boolean;
}

export function packProgress(state: PackState): PackProgress {
  const tickedLines = state.lines.filter((l) => l.scanned >= l.quantity).length;
  const totalUnits = state.lines.reduce((s, l) => s + l.quantity, 0);
  const scannedUnits = state.lines.reduce((s, l) => s + l.scanned, 0);
  return {
    totalLines: state.lines.length,
    tickedLines,
    totalUnits,
    scannedUnits,
    complete: state.lines.length > 0 && tickedLines === state.lines.length,
  };
}

export function missingPackLines(state: PackState): PackLine[] {
  return state.lines.filter((l) => l.scanned < l.quantity);
}

export interface CompletePackResult {
  state: PackState;
  ok: boolean;
  message: string;
  /** Lines still short when completing with a short-pack reason. */
  shortLines: PackLine[];
}

/**
 * Complete a pack verification. Requires every line ticked, unless an
 * explicit short-pack reason is given. Completing moves NO stock: the
 * reservation converts separately on delivery.
 */
export function completePack(state: PackState, shortReason?: string | null): CompletePackResult {
  if (state.completed) {
    return { state, ok: true, message: `Pack for ${state.orderId} was already verified.`, shortLines: [] };
  }
  const missing = missingPackLines(state);
  const reason = shortReason?.trim() || null;
  if (missing.length > 0 && !reason) {
    const names = missing.map((l) => `${l.name} ${l.scanned}/${l.quantity}`).join(", ");
    return {
      state,
      ok: false,
      message: `Not complete: ${names}. Tick every line or enter a short-pack reason.`,
      shortLines: missing,
    };
  }
  return {
    state: { ...state, completed: true, shortReason: missing.length > 0 ? reason : state.shortReason },
    ok: true,
    message:
      missing.length > 0
        ? `Pack ${state.orderId} verified short (${reason}). No stock moved.`
        : `Pack ${state.orderId} verified complete. No stock moved.`,
    shortLines: missing,
  };
}

/** Open reserved lines for one order, derived from ledger movements. */
export function packLinesFromMovements(
  movements: readonly { itemId: string; reservedDelta: number; refType: string | null; refId: string | null }[],
  orderId: string,
  namesByItemId?: Readonly<Record<string, string>>
): PackLineInput[] {
  const net = new Map<string, number>();
  for (const m of movements) {
    if (m.refType !== "online_order" || m.refId !== orderId) continue;
    net.set(m.itemId, (net.get(m.itemId) ?? 0) + m.reservedDelta);
  }
  return [...net.entries()]
    .filter(([, qty]) => qty > 0)
    .map(([itemId, quantity]) => ({ itemId, quantity, name: namesByItemId?.[itemId] }));
}

/** Pack lines from a counter sale's lines (existing counter sales shape). */
export function packLinesFromSaleLines(
  lines: readonly { itemId: string; quantity: number; nameSnapshot?: string }[],
  barcodesByItemId?: (itemId: string) => readonly string[] | undefined
): PackLineInput[] {
  return lines.map((l) => ({
    itemId: l.itemId,
    quantity: l.quantity,
    name: l.nameSnapshot,
    barcodes: barcodesByItemId?.(l.itemId),
  }));
}

/** Pack lines from storefront order items, resolved to counter items. */
export function packLinesFromOrderItems(
  items: readonly { productId: string; qty: number; name?: string }[],
  resolve: (productId: string) => { itemId: string; name?: string; barcodes?: readonly string[] } | null
): PackLineInput[] {
  return items.map((item) => {
    const resolved = resolve(item.productId);
    if (resolved) {
      return {
        itemId: resolved.itemId,
        quantity: item.qty,
        name: resolved.name ?? item.name,
        barcodes: resolved.barcodes,
        sourceProductId: resolved.itemId !== item.productId ? item.productId : null,
      };
    }
    // Unresolved: keep the productId so scans of a counter item carrying it
    // as sourceProductId can still tick the line via sourceProductId matching
    // when the caller supplies it; otherwise the line simply never ticks.
    return { itemId: item.productId, quantity: item.qty, name: item.name, sourceProductId: item.productId };
  });
}

/* ----------------------------------- Return ----------------------------------- */

export interface ReturnScanItem {
  id: string;
  name: string;
}

export interface ReturnLine {
  itemId: string;
  name: string;
  quantity: number;
  /** Units on the original sale, when known locally; null = server decides. */
  soldQuantity: number | null;
}

export type ReturnScanOutcome = "added" | "incremented" | "capped";

export interface ReturnScanResult {
  lines: ReturnLine[];
  outcome: ReturnScanOutcome;
  applied: number;
  message: string | null;
}

export function applyReturnScan(
  lines: readonly ReturnLine[],
  item: ReturnScanItem,
  quantity: number = 1,
  soldQuantity: number | null = null
): ReturnScanResult {
  assertPositiveIntQty(quantity);
  const existing = lines.find((l) => l.itemId === item.id);
  const cap = existing?.soldQuantity ?? soldQuantity;
  const room = cap === null ? quantity : Math.max(0, cap - (existing?.quantity ?? 0));
  const applied = Math.min(quantity, room);
  if (applied <= 0) {
    return {
      lines: [...lines],
      outcome: "capped",
      applied: 0,
      message: cap === null ? null : `Only ${cap} of ${item.name} were sold; nothing more to return.`,
    };
  }
  if (existing) {
    return {
      lines: lines.map((l) => (l.itemId === item.id ? { ...l, quantity: l.quantity + applied } : l)),
      outcome: "incremented",
      applied,
      message: applied < quantity ? `Capped at ${cap} sold for ${item.name}.` : null,
    };
  }
  return {
    lines: [...lines, { itemId: item.id, name: item.name, quantity: applied, soldQuantity }],
    outcome: "added",
    applied,
    message: applied < quantity ? `Capped at ${cap} sold for ${item.name}.` : null,
  };
}

export function undoReturnScan(lines: readonly ReturnLine[], event: ScanUndoEvent): ReturnLine[] {
  const out: ReturnLine[] = [];
  for (const line of lines) {
    if (line.itemId !== event.itemId) {
      out.push(line);
      continue;
    }
    const quantity = line.quantity - event.delta;
    if (quantity > 0) out.push({ ...line, quantity });
  }
  return out;
}

export function validateReturnPayload(
  saleId: string,
  lines: readonly ReturnLine[],
  reason: string
): string[] {
  const errors: string[] = [];
  if (!saleId.trim()) errors.push("A sale id is required for a return.");
  if (lines.length === 0) errors.push("Scan at least one item to return.");
  if (!reason.trim()) errors.push("A return reason is required.");
  for (const line of lines) {
    if (!Number.isInteger(line.quantity) || line.quantity <= 0) {
      errors.push(`${line.name}: quantity must be a positive integer.`);
    } else if (line.soldQuantity !== null && line.quantity > line.soldQuantity) {
      errors.push(`${line.name}: returning ${line.quantity} exceeds the ${line.soldQuantity} sold.`);
    }
  }
  return errors;
}

export interface ReturnPayload {
  saleId: string;
  returns: Array<{ itemId: string; quantity: number }>;
  reason: string;
}

/** Payload for POST /api/counter/sales/{saleId}/return. Throws when invalid. */
export function buildReturnPayload(
  saleId: string,
  lines: readonly ReturnLine[],
  reason: string
): ReturnPayload {
  const errors = validateReturnPayload(saleId, lines, reason);
  if (errors.length > 0) throw new Error(errors[0]!);
  return {
    saleId: saleId.trim(),
    returns: lines.map((l) => ({ itemId: l.itemId, quantity: l.quantity })),
    reason: reason.trim(),
  };
}
