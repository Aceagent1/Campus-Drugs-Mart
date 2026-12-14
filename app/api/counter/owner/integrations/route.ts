import { NextResponse } from "next/server";
import { withCounter, counterJson } from "../../_shared";
import { getCounterServices } from "@/lib/inventory/services";
import { flags } from "@/lib/inventory/flags";
import { InventoryError } from "@/lib/inventory/types";
import { getIntegrationState, mergeSyncHistory } from "@/lib/integrations/state";
import { runSyncCycle } from "@/lib/integrations/sync-engine";

export const dynamic = "force-dynamic";

/** Mock integration status: health, mapping/conflict counts, last sync. */
export async function GET(request: Request): Promise<NextResponse> {
  return withCounter(request, "counter:settings", { bucket: "owner-integrations-read", limit: 60 }, async () => {
    const state = getIntegrationState();
    const repo = getCounterServices().repo;
    const [health, remoteProducts] = await Promise.all([
      state.connector.healthCheck(),
      state.connector.pullProducts(),
    ]);
    const mappings = await Promise.all(
      state.mapping.list().map(async (entry) => {
        const item = await repo.getItem(entry.localId);
        return {
          externalId: entry.externalId,
          localId: entry.localId,
          localName: item?.name ?? null,
          barcode: entry.barcode,
          lastSyncedAt: entry.lastSyncedAt,
        };
      }),
    );
    return counterJson({
      mode: "mock" as const,
      health,
      automationEnabled: flags.automationEnabled,
      fieldWinners: state.winners,
      lastSyncAt: state.lastSyncAt,
      counts: {
        mapped: mappings.length,
        remoteProducts: remoteProducts.length,
        conflicts: state.conflicts.length,
        records: state.records.length,
        pendingRetries: state.records.filter(
          (r) => r.status === "failed" && r.nextRetryAt !== null,
        ).length,
      },
      mappings,
      conflicts: state.conflicts.slice(-50),
      records: state.records.slice(-50),
    });
  });
}

interface SyncNowBody {
  action?: unknown;
}

/**
 * POST { action: "sync-now" } — runs one sync cycle against the MOCK
 * connector (flag-gated by AUTOMATION_ENABLED; permission
 * counter:settings). No real external calls are made anywhere.
 */
export async function POST(request: Request): Promise<NextResponse> {
  return withCounter(
    request,
    "counter:settings",
    { bucket: "owner-integrations-write", limit: 20, requireSameOrigin: true },
    async ({ actor, body }) => {
      const input = await body<SyncNowBody>();
      if (!input || input.action !== "sync-now") {
        throw new InventoryError("VALIDATION_ERROR", 400, 'Expected { "action": "sync-now" }.');
      }
      if (!flags.automationEnabled) {
        return counterJson(
          {
            error: "Integrations sync is disabled. Set AUTOMATION_ENABLED=true on this deployment.",
            code: "AUTOMATION_DISABLED",
          },
          403,
        );
      }

      const state = getIntegrationState();
      const result = await runSyncCycle({
        repo: getCounterServices().repo,
        connector: state.connector,
        mapping: state.mapping,
        actorId: actor.actorId,
        winners: state.winners,
        onSyncId: (syncId) => {
          state.seenSyncIds.add(syncId);
        },
      });
      mergeSyncHistory(state, result.records, result.conflicts);
      state.lastSyncAt = new Date().toISOString();

      return counterJson({
        ok: true,
        mode: "mock" as const,
        health: result.health,
        lastSyncAt: state.lastSyncAt,
        applied: result.records.filter((r) => r.status === "applied").length,
        skipped: result.records.filter((r) => r.status === "skipped").length,
        duplicates: result.records.filter((r) => r.status === "duplicate").length,
        failed: result.records.filter((r) => r.status === "failed" || r.status === "dead").length,
        pendingRetries: result.retryQueue.length,
        conflicts: result.conflicts,
        records: result.records,
      });
    },
  );
}
