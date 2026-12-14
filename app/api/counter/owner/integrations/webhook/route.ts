import { NextResponse } from "next/server";
import { flags } from "@/lib/inventory/flags";
import { clientIp, rateLimit } from "@/lib/security/rate-limit";
import { getCounterServices } from "@/lib/inventory/services";
import { getIntegrationState, mergeSyncHistory } from "@/lib/integrations/state";
import {
  handleWebhookEvent,
  idempotencyKeyFor,
  parseWebhookEvent,
  syncIdFor,
  verifyWebhookSignature,
} from "@/lib/integrations/sync-engine";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" } as const;

function json(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

/**
 * Integration webhook receiver (external caller — signature-authenticated,
 * no counter session). Verifies the HMAC signature over the raw body with
 * the server env secret named INTEGRATION_WEBHOOK_SECRET (name only here;
 * the value never appears in code or docs). Bad signature → 401.
 * Duplicate event id → 200 { received: true } without re-applying.
 * Payload values are applied locally only when their field winner is
 * "remote" (see sync-engine.handleWebhookEvent).
 */
export async function POST(request: Request): Promise<NextResponse> {
  // Same surface rules as every other counter route (F6-2): the endpoint
  // does not exist while the counter is off, and callers are rate-limited
  // even with a valid signature.
  if (!flags.counterEnabled) {
    return json({ error: "Not found.", code: "NOT_FOUND" }, 404);
  }
  const limit = await rateLimit(`integration-webhook:${clientIp(request)}`, 60, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please wait a moment.", code: "RATE_LIMITED" },
      { status: 429, headers: { ...NO_STORE, "Retry-After": String(limit.retryAfterSeconds) } },
    );
  }

  const secret = process.env.INTEGRATION_WEBHOOK_SECRET?.trim() ?? "";
  if (!secret) {
    return json(
      { error: "Integration webhook is not configured on this deployment.", code: "NOT_CONFIGURED" },
      503,
    );
  }

  const rawBody = await request.text();
  const signature =
    request.headers.get("x-integration-signature") ??
    request.headers.get("x-signature") ??
    request.headers.get("signature");
  if (!verifyWebhookSignature(rawBody, signature, secret)) {
    return json({ error: "Invalid webhook signature.", code: "BAD_SIGNATURE" }, 401);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return json({ error: "Invalid JSON body.", code: "VALIDATION_ERROR" }, 400);
  }

  const event = parseWebhookEvent(parsed);
  if (!event) {
    return json({ error: "Webhook payload is missing id, type, or externalId.", code: "VALIDATION_ERROR" }, 400);
  }

  const state = getIntegrationState();
  const repo = getCounterServices().repo;
  const mapping = state.mapping.getByExternalId(event.externalId);
  const item = mapping ? await repo.getItem(mapping.localId) : null;
  const stock = item ? await repo.getStock(item.id) : null;

  const outcome = handleWebhookEvent(event, {
    seenEventIds: state.seenEventIds,
    seenSyncIds: state.seenSyncIds,
    winners: state.winners,
    local: { item, onHand: stock?.onHand ?? null },
    nowIso: new Date().toISOString(),
  });

  // Apply remote-winner fields locally (idempotent by event id ref).
  if (item) {
    for (const change of outcome.applyLocal) {
      if (change.field === "name" && typeof change.value === "string" && change.value.trim()) {
        await repo.saveItem({ ...item, name: change.value });
      } else if (
        change.field === "price" &&
        typeof change.value === "number" &&
        Number.isSafeInteger(change.value) &&
        change.value > 0
      ) {
        await repo.saveItem({ ...item, mrpPaise: change.value });
      } else if (
        change.field === "stock" &&
        typeof change.value === "number" &&
        Number.isInteger(change.value) &&
        change.value >= 0 &&
        stock
      ) {
        const delta = change.value - stock.onHand;
        if (delta !== 0) {
          const movements = await repo.listMovements(item.id);
          const already = movements.some(
            (m) => m.refType === "integration_webhook" && m.refId === event.id,
          );
          if (!already) {
            await repo.applyMovement({
              itemId: item.id,
              type: "adjustment",
              quantityDelta: delta,
              reason: "Integration webhook: external stock wins",
              refType: "integration_webhook",
              refId: event.id,
              actorId: "integration-webhook",
            });
          }
        }
      }
    }

    // Local-winner conflicts: push our value back so the sides converge.
    const localKept = outcome.conflicts.filter((c) => c.winner === "local");
    if (localKept.length > 0) {
      const syncId = `wh-${syncIdFor("webhook-pushback", event.id)}`;
      const fresh = await repo.getItem(item.id);
      const freshStock = await repo.getStock(item.id);
      const pushedProductFields = localKept.some((c) => c.field === "name" || c.field === "price");
      if (fresh && pushedProductFields) {
        await state.connector.pushProducts([
          {
            localId: fresh.id,
            externalId: event.externalId,
            name: fresh.name,
            mrpPaise: fresh.mrpPaise,
            barcode: fresh.barcodes[0]?.code ?? mapping?.barcode ?? null,
            syncId,
            idempotencyKey: idempotencyKeyFor(syncId),
          },
        ]);
        state.seenSyncIds.add(syncId);
      }
      if (localKept.some((c) => c.field === "stock")) {
        await state.connector.pushStock([
          {
            localId: item.id,
            externalId: event.externalId,
            quantity: freshStock.onHand,
            syncId,
            idempotencyKey: idempotencyKeyFor(syncId),
          },
        ]);
        state.seenSyncIds.add(syncId);
      }
    }
  }

  if (outcome.conflicts.length > 0) {
    mergeSyncHistory(state, [], outcome.conflicts);
  }

  return json({
    received: true,
    outcome: outcome.status,
    duplicate: outcome.status === "duplicate",
    echo: outcome.status === "echo",
    conflicts: outcome.conflicts.length,
  });
}
