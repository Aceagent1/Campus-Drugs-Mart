/**
 * Shared in-memory invoice-block registry.
 *
 * The inventory repository contract deliberately has no "get current block"
 * method (allocations are write-only, like the SQL allocate function).
 * The counter API therefore keeps the last-known block per device here so
 * GET /api/counter/invoice-blocks can report remaining counts without
 * burning a fresh allocation on every read. State is cloned on the way in
 * and out, so callers cannot mutate the registry by accident.
 *
 * Process-local only: in production this mirrors whatever the last
 * allocate/top-up returned in this server process. A restart starts with
 * an empty registry, and GET then allocates a fresh block (documented in
 * the route) rather than guessing a remaining count.
 */

import type { DeviceBlockState, InvoiceBlockStore } from "./invoice-blocks";

function cloneState(state: DeviceBlockState): DeviceBlockState {
  return {
    ...state,
    block: state.block ? { ...state.block } : null,
    pendingBlock: state.pendingBlock ? { ...state.pendingBlock } : null,
    alertedBlockKeys: [...state.alertedBlockKeys],
  };
}

export class InMemoryInvoiceBlockStore implements InvoiceBlockStore {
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

/** Process-wide registry used by the counter invoice-blocks route. */
export const invoiceBlockStore: InMemoryInvoiceBlockStore = new InMemoryInvoiceBlockStore();

/** Test hook: drop all known device block state. */
export function resetInvoiceBlockStoreForTests(): void {
  invoiceBlockStore.clear();
}
