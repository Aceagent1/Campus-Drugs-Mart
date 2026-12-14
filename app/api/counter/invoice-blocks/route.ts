import { NextResponse } from "next/server";
import { withCounter, counterJson } from "../_shared";
import { getCounterServices } from "@/lib/inventory/services";
import { financialYearFor } from "@/lib/billing/invoice-number";
import {
  AutomaticBlockManager,
  DEFAULT_BLOCK_SIZE,
  TOP_UP_THRESHOLD,
  remaining,
  type DeviceBlockState,
} from "@/lib/billing/invoice-blocks";
import { invoiceBlockStore, resetInvoiceBlockStoreForTests } from "@/lib/billing/invoice-blocks-memory";
import { InventoryError, type InvoiceBlock } from "@/lib/inventory/types";
import type { CounterActor } from "@/lib/security/counter/session";

export const dynamic = "force-dynamic";

/**
 * Invoice-block top-up for counter devices.
 *
 * Permission: `counter:bill` for both verbs. Cashiers top up during
 * billing, so billing permission (held by cashier, manager and owner) is
 * the right gate; owners additionally may target any device (below).
 *
 * Device binding: a counter-session actor (cashier/manager PIN login) is
 * bound to the device in their session and may only top up that device.
 * An owner via the admin session has no bound device and may top up any.
 *
 * GET and the unknown-block case: the inventory repository contract only
 * exposes `allocateInvoiceBlock` (write-only, like the SQL function) —
 * there is no "current block" getter. So GET first checks an optional
 * `getInvoiceBlock` if a repository ever provides one, then the shared
 * in-memory registry of last-known blocks, and finally — documented —
 * allocates a fresh block via the manager rather than fabricating a
 * remaining count. Allocate-on-GET only happens when nothing is known
 * (e.g. first read after a server restart).
 */

interface InvoiceBlocksPostBody {
  deviceId?: string;
  size?: number;
  prefix?: string;
  fyLabel?: string;
}

/** Test hook: forget last-known device blocks held by this route. */
export function resetInvoiceBlocksRouteForTests(): void {
  resetInvoiceBlockStoreForTests();
}

function resolveDeviceId(actor: CounterActor, requested: string | null | undefined): string {
  const deviceId = requested?.trim() || actor.deviceId || "";
  if (!deviceId) {
    throw new InventoryError("VALIDATION_ERROR", 400, "deviceId is required.");
  }
  if (actor.deviceId && deviceId !== actor.deviceId) {
    throw new InventoryError("PERMISSION_DENIED", 403, "You can only manage invoice blocks for your own device.");
  }
  return deviceId;
}

function derivePrefix(deviceId: string): string {
  const derived = deviceId.replace(/[^A-Za-z0-9]/g, "").slice(0, 4).toUpperCase();
  return /^[A-Z0-9]{1,8}$/.test(derived) ? derived : "C1";
}

async function resolvePrefix(
  deviceId: string,
  requestedPrefix: string | undefined
): Promise<string> {
  const device = await getCounterServices().devices.get(deviceId);
  if (device?.invoicePrefix) return device.invoicePrefix;
  const requested = requestedPrefix?.trim().toUpperCase();
  if (requested && /^[A-Z0-9]{1,8}$/.test(requested)) return requested;
  return derivePrefix(deviceId);
}

function resolveFyLabel(requested: string | undefined): string {
  if (requested && /^\d{4}-\d{2}$/.test(requested.trim())) return requested.trim();
  return financialYearFor(new Date()).label;
}

function blockBase(block: InvoiceBlock) {
  return {
    deviceId: block.deviceId,
    prefix: block.prefix,
    fyLabel: block.fyLabel,
    startSeq: block.startSeq,
    endSeq: block.endSeq,
    nextSeq: block.nextSeq,
  };
}

type RepositoryWithGetter = {
  getInvoiceBlock?: (deviceId: string, fyLabel: string) => Promise<InvoiceBlock | null>;
};

function makeManager(): AutomaticBlockManager {
  const repo = getCounterServices().repo;
  return new AutomaticBlockManager(
    (deviceId, fyLabel, size, prefix) => repo.allocateInvoiceBlock(deviceId, fyLabel, size, prefix),
    { store: invoiceBlockStore }
  );
}

/** Allocate a fresh block for the caller's device and return it with its remaining count. */
export async function POST(request: Request): Promise<NextResponse> {
  return withCounter(
    request,
    "counter:bill",
    { bucket: "counter-invoice-blocks", limit: 30, requireSameOrigin: true },
    async ({ actor, body }) => {
      const input = await body<InvoiceBlocksPostBody>();
      const deviceId = resolveDeviceId(actor, input.deviceId);
      const size = input.size ?? DEFAULT_BLOCK_SIZE;
      if (!Number.isInteger(size) || size < 1 || size > 10_000) {
        throw new InventoryError("VALIDATION_ERROR", 400, "Block size must be an integer 1..10000.");
      }
      const prefix = await resolvePrefix(deviceId, input.prefix);
      const fyLabel = resolveFyLabel(input.fyLabel);

      const manager = makeManager();
      const block = await manager.topUp(deviceId, { prefix, fyLabel, size });
      const state = manager.getState(deviceId);
      const current = state?.block ?? block;

      return counterJson(
        {
          block: blockBase(block),
          currentBlock: blockBase(current),
          pendingBlock: state?.pendingBlock ? blockBase(state.pendingBlock) : null,
          remaining: remaining(block),
          currentRemaining: remaining(current),
          needsTopUp: manager.shouldTopUp(current),
          shouldPrefetch: manager.shouldPrefetchBeforeOffline(state as DeviceBlockState),
          threshold: TOP_UP_THRESHOLD,
        },
        201
      );
    }
  );
}

/** Return the current block state for a device (see header note on allocation). */
export async function GET(request: Request): Promise<NextResponse> {
  return withCounter(
    request,
    "counter:bill",
    { bucket: "counter-invoice-blocks-get", limit: 60 },
    async ({ actor }) => {
      const params = new URL(request.url).searchParams;
      const deviceId = resolveDeviceId(actor, params.get("deviceId"));
      const prefix = await resolvePrefix(deviceId, params.get("prefix") ?? undefined);
      const fyLabel = resolveFyLabel(params.get("fyLabel") ?? undefined);
      const manager = makeManager();

      let block: InvoiceBlock | null = null;
      let source: "repository" | "registry" | "allocated" = "registry";

      const repo = getCounterServices().repo as RepositoryWithGetter;
      if (typeof repo.getInvoiceBlock === "function") {
        block = await repo.getInvoiceBlock(deviceId, fyLabel).catch(() => null);
        if (block) source = "repository";
      }

      if (!block) {
        const known = invoiceBlockStore.get(deviceId);
        if (known?.block && known.block.fyLabel === fyLabel && remaining(known.block) > 0) {
          block = known.block;
        }
      }

      if (!block) {
        block = await manager.ensureBlock(deviceId, prefix, fyLabel);
        source = "allocated";
      } else if (source === "repository") {
        const known = invoiceBlockStore.get(deviceId);
        manager.adoptState({
          deviceId,
          prefix: block.prefix,
          fyLabel: block.fyLabel,
          block,
          pendingBlock: known?.pendingBlock ?? null,
          alertedBlockKeys: known?.alertedBlockKeys ?? [],
        });
      }

      const state = manager.getState(deviceId) ?? {
        deviceId,
        prefix: block.prefix,
        fyLabel: block.fyLabel,
        block,
        pendingBlock: null,
        alertedBlockKeys: [],
      };
      const current = state.block ?? block;

      return counterJson({
        block: blockBase(block),
        currentBlock: blockBase(current),
        pendingBlock: state.pendingBlock ? blockBase(state.pendingBlock) : null,
        remaining: remaining(current),
        needsTopUp: manager.shouldTopUp(current),
        shouldPrefetch: manager.shouldPrefetchBeforeOffline(state),
        threshold: TOP_UP_THRESHOLD,
        source,
      });
    }
  );
}
