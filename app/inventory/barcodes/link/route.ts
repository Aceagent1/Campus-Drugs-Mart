/**
 * Barcode-linking API for the fast-mode screen at /inventory/barcodes.
 *
 * Next route handlers may live anywhere under app/, so this sits beside its
 * screen (the /api/counter/owner/* tree is owned by A4/A7). Gating copies
 * the counter pattern exactly via withCounter (read-only import): flag
 * COUNTER_ENABLED -> session -> permission -> rate limit -> same-origin.
 *
 *   GET  ?exclude=id,id   -> { next, items, linked, total, remaining, progressLabel }
 *   POST { itemId, code, name? } -> { item, code, next, linked, total, remaining, progressLabel }
 *   POST { itemId, name }         -> rename-only (edit panel)
 * Duplicate code -> 409 { code: "BARCODE_IN_USE", conflictingItemName, ... }
 */

import { withCounter, counterJson } from "@/app/api/counter/_shared";
import {
  getBarcodeLinkSnapshot,
  linkBarcodeToItem,
  renameItem,
  toBarcodeLinkItemView,
} from "@/lib/inventory/barcode-link";
import { getCounterServices } from "@/lib/inventory/services";
import { InventoryError } from "@/lib/inventory/types";
import type { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<NextResponse> {
  return withCounter(
    request,
    "counter:stock_adjust",
    { bucket: "barcode-link-read", limit: 180 },
    async () => {
      const exclude = (new URL(request.url).searchParams.get("exclude") ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const snapshot = await getBarcodeLinkSnapshot(getCounterServices().repo, {
        excludeIds: exclude,
      });
      return counterJson(snapshot);
    }
  );
}

export async function POST(request: Request): Promise<NextResponse> {
  return withCounter(
    request,
    "counter:settings",
    { bucket: "barcode-link-write", limit: 300, requireSameOrigin: true },
    async ({ body }) => {
      const input = await body<{ itemId?: unknown; code?: unknown; name?: unknown }>();
      const itemId = typeof input?.itemId === "string" ? input.itemId.trim() : "";
      if (!itemId) {
        throw new InventoryError("VALIDATION_ERROR", 400, "itemId is required.");
      }
      const repo = getCounterServices().repo;
      const name = typeof input?.name === "string" ? input.name : null;

      let savedItem;
      let linkedCode: string | null = null;
      try {
        if (typeof input?.code === "string" && input.code.trim()) {
          const result = await linkBarcodeToItem(repo, itemId, input.code, { name });
          savedItem = result.item;
          linkedCode = result.code;
        } else if (name) {
          savedItem = await renameItem(repo, itemId, name);
        } else {
          throw new InventoryError("VALIDATION_ERROR", 400, "code (4 to 64 characters) is required.");
        }
      } catch (err) {
        if (err instanceof InventoryError && err.code === "BARCODE_IN_USE") {
          const details = (err.details ?? {}) as {
            conflictingItemId?: string;
            conflictingItemName?: string;
            code?: string;
          };
          return counterJson(
            {
              error: err.message,
              code: "BARCODE_IN_USE",
              conflictingItemId: details.conflictingItemId ?? null,
              conflictingItemName: details.conflictingItemName ?? null,
              barcode: details.code ?? null,
            },
            409
          );
        }
        throw err;
      }

      const snapshot = await getBarcodeLinkSnapshot(repo);
      return counterJson({
        item: toBarcodeLinkItemView(savedItem),
        code: linkedCode,
        next: snapshot.next,
        linked: snapshot.linked,
        total: snapshot.total,
        remaining: snapshot.remaining,
        progressLabel: snapshot.progressLabel,
      });
    }
  );
}
