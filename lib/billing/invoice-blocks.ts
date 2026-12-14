/**
 * Automatic invoice-block management for counter devices.
 *
 * Builds on the block primitives in invoice-number.ts and the server-side
 * block allocator (`allocateInvoiceBlock` on the inventory repository).
 * Framework-free: the caller supplies the allocate function, so the same
 * manager works against the memory repository (tests), the Postgres
 * repository (production), or a local offline cache.
 *
 * Behaviour contract:
 * - A device holds one current block plus at most one prefetched (pending)
 *   block. Numbers are always taken from the current block first; when it
 *   is exhausted the pending block is promoted, otherwise a fresh block is
 *   allocated. Numbers are never reused and never duplicated.
 * - When fewer than TOP_UP_THRESHOLD numbers remain in the current block,
 *   the manager raises `onLowBlock` exactly once per block and allocates
 *   the next block automatically (as the pending block, so no usable
 *   numbers are discarded). Offline devices can use the same threshold
 *   via `shouldPrefetchBeforeOffline` to prefetch while still online.
 * - Billing hard-stops with NO_INVOICE_BLOCK only when there is truly no
 *   number left: no current block, no pending block, and allocation fails
 *   or returns an empty block.
 */

import {
  DEFAULT_BLOCK_SIZE,
  formatInvoiceNumber,
  takeNextSequence,
} from "./invoice-number";
import { InventoryError, type InvoiceBlock as StoredInvoiceBlock } from "@/lib/inventory/types";

export { DEFAULT_BLOCK_SIZE };

/** Fewer than this many numbers left in a block triggers top-up/prefetch. */
export const TOP_UP_THRESHOLD = 20;

/** Minimal structural shape shared by billing and inventory invoice blocks. */
export interface BlockLike {
  prefix: string;
  fyLabel: string;
  startSeq: number;
  endSeq: number;
  nextSeq: number;
  deviceId?: string;
}

/** Device-side view of its reserved numbers. */
export interface DeviceBlockState {
  deviceId: string;
  prefix: string;
  fyLabel: string;
  /** Block numbers are being taken from (null until the first allocation). */
  block: StoredInvoiceBlock | null;
  /** Prefetched next block, promoted when `block` is exhausted. */
  pendingBlock: StoredInvoiceBlock | null;
  /** Block keys for which `onLowBlock` has already fired (once-per-block guard). */
  alertedBlockKeys: string[];
}

export type AllocateInvoiceBlockFn = (
  deviceId: string,
  fyLabel: string,
  size: number,
  prefix?: string
) => Promise<StoredInvoiceBlock>;

export interface LowBlockEvent {
  deviceId: string;
  prefix: string;
  fyLabel: string;
  block: StoredInvoiceBlock;
  remaining: number;
  threshold: number;
}

export interface InvoiceBlockStore {
  get(deviceId: string): DeviceBlockState | undefined;
  set(state: DeviceBlockState): void;
  delete(deviceId: string): void;
  clear(): void;
}

export interface AutomaticBlockManagerOptions {
  /** Block size for automatic allocations. Defaults to DEFAULT_BLOCK_SIZE (100). */
  blockSize?: number;
  /** Override for TOP_UP_THRESHOLD. */
  threshold?: number;
  /** Fired once per block when usage crosses the threshold. Never spams. */
  onLowBlock?: (event: LowBlockEvent) => void | Promise<void>;
  /** Optional shared store (defaults to a private in-memory Map). */
  store?: InvoiceBlockStore;
}

export interface TopUpOptions {
  prefix?: string;
  fyLabel?: string;
  size?: number;
  /** Replace the current block even if it still has numbers (default false). */
  replaceCurrent?: boolean;
}

export interface NextNumberResult {
  number: string;
  needsTopUp: boolean;
}

export interface TakeNextNumberResult extends NextNumberResult {
  block: StoredInvoiceBlock;
  pendingBlock: StoredInvoiceBlock | null;
  remaining: number;
}

/* ------------------------------- Pure helpers ------------------------------ */

/** Numbers still unused in a block (0 for a missing/exhausted block). */
export function remaining(block: BlockLike | null | undefined): number {
  if (!block) return 0;
  return Math.max(0, block.endSeq - block.nextSeq + 1);
}

/** True when fewer than TOP_UP_THRESHOLD numbers remain (or none exist). */
export function shouldTopUp(block: BlockLike | null | undefined): boolean {
  return remaining(block) < TOP_UP_THRESHOLD;
}

function isDeviceBlockState(
  value: BlockLike | DeviceBlockState | null | undefined
): value is DeviceBlockState {
  return !!value && typeof value === "object" && "block" in value && "deviceId" in value;
}

/**
 * Offline prefetch decision (pure): should the device reserve another block
 * before going offline? True when remaining <= TOP_UP_THRESHOLD, when there
 * is no block at all, and false when a pending block is already prefetched.
 */
export function shouldPrefetchBeforeOffline(
  blockOrState: BlockLike | DeviceBlockState | null | undefined
): boolean {
  if (isDeviceBlockState(blockOrState)) {
    if (blockOrState.pendingBlock && remaining(blockOrState.pendingBlock) > 0) return false;
    return shouldPrefetchBeforeOffline(blockOrState.block);
  }
  if (!blockOrState) return true;
  return remaining(blockOrState) <= TOP_UP_THRESHOLD;
}

/** Alias kept short for call sites that read better with `needs*`. */
export const needsPrefetch = shouldPrefetchBeforeOffline;

function noBlockError(deviceId?: string): InventoryError {
  return new InventoryError(
    "NO_INVOICE_BLOCK",
    409,
    deviceId
      ? `No invoice numbers left for device ${deviceId}. Reserve a new block before billing.`
      : "No invoice numbers left. Reserve a new block before billing."
  );
}

/**
 * Pure next-number preview: formats the number the device would issue next
 * from `state.block` and reports whether a top-up is needed afterwards
 * (fewer than TOP_UP_THRESHOLD numbers remain). Does not mutate state,
 * does not allocate, and does not fire alerts. Throws NO_INVOICE_BLOCK
 * only when there is truly no number left.
 */
export function nextNumber(
  state: Pick<DeviceBlockState, "block" | "deviceId"> & { block: BlockLike | null | undefined }
): NextNumberResult {
  const block = state.block;
  if (!block || remaining(block) <= 0) {
    throw noBlockError(state.deviceId);
  }
  const number = formatInvoiceNumber(block.prefix, block.fyLabel, block.nextSeq);
  const needsTopUp = remaining(block) - 1 < TOP_UP_THRESHOLD;
  return { number, needsTopUp };
}

function blockKey(block: BlockLike, deviceId?: string): string {
  return `${deviceId ?? block.deviceId ?? ""}:${block.prefix}:${block.fyLabel}:${block.startSeq}-${block.endSeq}`;
}

function cloneState(state: DeviceBlockState): DeviceBlockState {
  return {
    ...state,
    block: state.block ? { ...state.block } : null,
    pendingBlock: state.pendingBlock ? { ...state.pendingBlock } : null,
    alertedBlockKeys: [...state.alertedBlockKeys],
  };
}

class MapInvoiceBlockStore implements InvoiceBlockStore {
  private readonly states = new Map<string, DeviceBlockState>();

  public get(deviceId: string): DeviceBlockState | undefined {
    const state = this.states.get(deviceId);
    return state ? cloneState(state) : undefined;
  }

  public set(state: DeviceBlockState): void {
    this.states.set(state.deviceId, cloneState(state));
  }

  public delete(deviceId: string): void {
    this.states.delete(deviceId);
  }

  public clear(): void {
    this.states.clear();
  }
}

/* --------------------------- AutomaticBlockManager -------------------------- */

export class AutomaticBlockManager {
  public onLowBlock: ((event: LowBlockEvent) => void | Promise<void>) | undefined;
  public readonly blockSize: number;
  public readonly threshold: number;

  private readonly allocate: AllocateInvoiceBlockFn;
  private readonly store: InvoiceBlockStore;

  constructor(
    allocate: AllocateInvoiceBlockFn,
    options: AutomaticBlockManagerOptions | ((event: LowBlockEvent) => void | Promise<void>) = {}
  ) {
    this.allocate = allocate;
    const opts: AutomaticBlockManagerOptions =
      typeof options === "function" ? { onLowBlock: options } : options;
    this.onLowBlock = opts.onLowBlock;
    this.blockSize = opts.blockSize ?? DEFAULT_BLOCK_SIZE;
    this.threshold = opts.threshold ?? TOP_UP_THRESHOLD;
    this.store = opts.store ?? new MapInvoiceBlockStore();
    if (!Number.isInteger(this.blockSize) || this.blockSize <= 0) {
      throw new RangeError(`Block size must be a positive integer, got ${this.blockSize}`);
    }
    if (!Number.isInteger(this.threshold) || this.threshold < 0) {
      throw new RangeError(`Top-up threshold must be a non-negative integer, got ${this.threshold}`);
    }
  }

  /* Pure helpers, also available as statics for callers without a manager. */

  public static remaining(block: BlockLike | null | undefined): number {
    return remaining(block);
  }

  public static shouldTopUp(block: BlockLike | null | undefined): boolean {
    return remaining(block) < TOP_UP_THRESHOLD;
  }

  public static shouldPrefetchBeforeOffline(
    blockOrState: BlockLike | DeviceBlockState | null | undefined
  ): boolean {
    return shouldPrefetchBeforeOffline(blockOrState);
  }

  public static nextNumber(state: Parameters<typeof nextNumber>[0]): NextNumberResult {
    return nextNumber(state);
  }

  public remaining(block: BlockLike | null | undefined): number {
    return remaining(block);
  }

  public shouldTopUp(block: BlockLike | null | undefined): boolean {
    return remaining(block) < this.threshold;
  }

  public shouldPrefetchBeforeOffline(
    blockOrState: BlockLike | DeviceBlockState | null | undefined
  ): boolean {
    if (isDeviceBlockState(blockOrState)) {
      if (blockOrState.pendingBlock && remaining(blockOrState.pendingBlock) > 0) return false;
      return remaining(blockOrState.block) <= this.threshold;
    }
    if (!blockOrState) return true;
    return remaining(blockOrState) <= this.threshold;
  }

  /** Pure preview against a device state; see the standalone `nextNumber`. */
  public nextNumber(state: DeviceBlockState): NextNumberResult {
    return nextNumber(state);
  }

  /** Current known state for a device (undefined until ensureBlock/topUp). */
  public getState(deviceId: string): DeviceBlockState | undefined {
    return this.store.get(deviceId);
  }

  public forget(deviceId: string): void {
    this.store.delete(deviceId);
  }

  /**
   * Return the device's current block, allocating a fresh block of
   * DEFAULT_BLOCK_SIZE only when none exists (or the known block belongs
   * to another prefix/FY, or is exhausted with no pending block).
   */
  public async ensureBlock(
    deviceId: string,
    prefix: string,
    fyLabel: string
  ): Promise<StoredInvoiceBlock> {
    const existing = this.store.get(deviceId);
    if (existing && existing.prefix === prefix && existing.fyLabel === fyLabel && existing.block) {
      if (remaining(existing.block) > 0) return existing.block;
      const promoted = this.promotePending(existing);
      if (promoted) {
        this.store.set(promoted);
        return promoted.block!;
      }
    }
    const block = await this.allocate(deviceId, fyLabel, this.blockSize, prefix);
    const state: DeviceBlockState = {
      deviceId,
      prefix,
      fyLabel,
      block,
      pendingBlock: null,
      alertedBlockKeys: existing && existing.prefix === prefix && existing.fyLabel === fyLabel
        ? existing.alertedBlockKeys
        : [],
    };
    this.store.set(state);
    return block;
  }

  /**
   * Allocate a new block of DEFAULT_BLOCK_SIZE automatically and keep it as
   * the pending (prefetched) block, unless there is no usable current
   * block, in which case it becomes current immediately.
   */
  public async topUp(deviceId: string, options?: TopUpOptions): Promise<StoredInvoiceBlock>;
  public async topUp(state: DeviceBlockState, options?: TopUpOptions): Promise<StoredInvoiceBlock>;
  public async topUp(
    deviceIdOrState: string | DeviceBlockState,
    options: TopUpOptions = {}
  ): Promise<StoredInvoiceBlock> {
    const fromState = typeof deviceIdOrState === "string" ? undefined : deviceIdOrState;
    const deviceId = fromState?.deviceId ?? (deviceIdOrState as string);
    const known = fromState ?? this.store.get(deviceId);
    const prefix = options.prefix ?? known?.prefix ?? known?.block?.prefix;
    const fyLabel = options.fyLabel ?? known?.fyLabel ?? known?.block?.fyLabel;
    if (!prefix || !fyLabel) {
      throw new RangeError("topUp needs a device prefix and financial year (ensureBlock first).");
    }
    const size = options.size ?? this.blockSize;
    const fresh = await this.allocate(deviceId, fyLabel, size, prefix);

    const state: DeviceBlockState = {
      deviceId,
      prefix,
      fyLabel,
      block: known?.block ?? null,
      pendingBlock: known?.pendingBlock ?? null,
      alertedBlockKeys: known ? [...known.alertedBlockKeys] : [],
    };
    if (!state.block || remaining(state.block) <= 0 || options.replaceCurrent) {
      state.block = fresh;
      state.pendingBlock = null;
    } else {
      state.pendingBlock = fresh;
    }
    this.store.set(state);
    return fresh;
  }

  /**
   * Issue the next invoice number for a device: ensures a block exists,
   * consumes one sequence, fires `onLowBlock` once per block when the
   * remaining count drops below the threshold, and auto-allocates the
   * next block as pending at that point. Throws NO_INVOICE_BLOCK only
   * when the current block is exhausted, no pending block exists, and a
   * fresh allocation cannot provide a number.
   */
  public async takeNextNumber(deviceId: string): Promise<TakeNextNumberResult> {
    let state = this.store.get(deviceId);
    if (!state?.block || !state.prefix || !state.fyLabel) {
      // No known state yet: caller must have ensured a block, or we cannot
      // invent a prefix/FY. Treat as the hard-stop case.
      throw noBlockError(deviceId);
    }

    if (remaining(state.block) <= 0) {
      const promoted = this.promotePending(state);
      if (!promoted) {
        try {
          await this.topUp(state);
          state = this.store.get(deviceId) ?? state;
        } catch {
          throw noBlockError(deviceId);
        }
      } else {
        state = promoted;
        this.store.set(state);
      }
      if (!state.block || remaining(state.block) <= 0) throw noBlockError(deviceId);
    }

    const block = state.block!;
    const preview = nextNumber({ deviceId, block });
    const { block: advanced } = takeNextSequence({
      prefix: block.prefix,
      fyLabel: block.fyLabel,
      startSeq: block.startSeq,
      endSeq: block.endSeq,
      nextSeq: block.nextSeq,
    });
    state = {
      ...state,
      block: { ...block, nextSeq: advanced.nextSeq },
    };
    this.store.set(state);

    const left = remaining(state.block);
    const needsTopUp = left < this.threshold;
    if (needsTopUp) {
      await this.alertOnceAndTopUp(state);
      state = this.store.get(deviceId) ?? state;
    }

    return {
      number: preview.number,
      needsTopUp,
      block: state.block!,
      pendingBlock: state.pendingBlock,
      remaining: remaining(state.block),
    };
  }

  /**
   * Seed/refresh known state (e.g. from a block returned by the API route),
   * so pure `nextNumber` and `takeNextNumber` agree with the server.
   */
  public adoptState(state: DeviceBlockState): void {
    this.store.set(cloneState(state));
  }

  private promotePending(state: DeviceBlockState): DeviceBlockState | null {
    if (!state.pendingBlock || remaining(state.pendingBlock) <= 0) return null;
    return { ...state, block: state.pendingBlock, pendingBlock: null };
  }

  private async alertOnceAndTopUp(state: DeviceBlockState): Promise<void> {
    if (!state.block) return;
    const key = blockKey(state.block, state.deviceId);
    const alreadyAlerted = state.alertedBlockKeys.includes(key);
    if (!alreadyAlerted) {
      state.alertedBlockKeys = [...state.alertedBlockKeys, key];
      this.store.set(state);
      if (this.onLowBlock) {
        await this.onLowBlock({
          deviceId: state.deviceId,
          prefix: state.block.prefix,
          fyLabel: state.block.fyLabel,
          block: { ...state.block },
          remaining: remaining(state.block),
          threshold: this.threshold,
        });
      }
    }
    // Auto-reserve the next block once per low block. If it fails, the
    // current block still has numbers, so billing continues; the retry
    // happens on the next take because no pending block was stored.
    if (!state.pendingBlock || remaining(state.pendingBlock) <= 0) {
      try {
        await this.topUp(state);
      } catch {
        // Keep the alarm recorded; do not hard-stop while numbers remain.
      }
    }
  }
}
