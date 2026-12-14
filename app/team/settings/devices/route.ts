/**
 * Remembered-device list + revocation for the owner settings screen
 * at /team/settings.
 *
 * Next route handlers may live anywhere under app/, so this sits beside
 * its screen (the pattern used by app/inventory/barcodes/link/route.ts).
 * Gating copies the counter pattern exactly via withCounter (read-only
 * import): flag COUNTER_ENABLED -> session -> permission -> rate limit
 * -> same-origin. "counter:settings" is owner-only (managers/cashiers
 * do not hold it), which is the owner-only rule this screen needs.
 *
 *   GET  -> { devices: [...], storage: "postgres" | "in-memory" }
 *   POST { action: "revoke", deviceId } -> { ok: true, deviceId }
 *
 * Persistence (D-039): when DATABASE_URL is set the registry is the
 * Postgres-backed cache (migration 207) — GET awaits ready() so the
 * list reflects persisted devices, POST awaits flush() after revoking
 * so the revocation is durable before responding. Without DATABASE_URL
 * the in-memory registry is used (resets on restart). No token values
 * or secrets are ever returned here.
 */

import { withCounter, counterJson } from "@/app/api/counter/_shared";
import { InventoryError } from "@/lib/inventory/types";
import type { NextResponse } from "next/server";
import {
  deviceKindForRole,
  getDefaultRememberedDeviceRegistry,
  REMEMBER_DEVICE_COOKIE,
  verifyRememberDeviceToken,
  type BusinessRole,
  type DeviceKind,
} from "@/lib/security/business/remember-device";
import { getCookieValue } from "@/lib/security/counter/compat";
import { PostgresRememberedDeviceRegistry } from "@/lib/security/business/remembered-device-pg";

export const dynamic = "force-dynamic";

interface DeviceView {
  deviceId: string;
  actorId: string | null;
  role: BusinessRole | string | null;
  deviceKind: DeviceKind | null;
  label: string | null;
  issuedAtMs: number | null;
  expiresAtMs: number | null;
  revoked: boolean;
  source: "registry" | "remember-cookie" | "counter-session";
}

export async function GET(request: Request): Promise<NextResponse> {
  return withCounter(
    request,
    "counter:settings",
    { bucket: "team-settings-devices", limit: 60 },
    async ({ actor }) => {
      const registry = getDefaultRememberedDeviceRegistry();
      await registry.ready?.();
      const byId = new Map<string, DeviceView>();

      for (const record of registry.list()) {
        byId.set(record.deviceId, {
          deviceId: record.deviceId,
          actorId: record.actorId,
          role: record.role,
          deviceKind: record.deviceKind,
          label: record.label ?? null,
          issuedAtMs: record.issuedAtMs,
          expiresAtMs: record.expiresAtMs,
          revoked: record.revoked,
          source: "registry",
        });
      }

      // The browser making this request, if it carries a remember cookie.
      const rememberClaims = verifyRememberDeviceToken(
        getCookieValue(request.headers.get("cookie"), REMEMBER_DEVICE_COOKIE),
      );
      if (rememberClaims && !byId.has(rememberClaims.deviceId)) {
        byId.set(rememberClaims.deviceId, {
          deviceId: rememberClaims.deviceId,
          actorId: rememberClaims.actorId,
          role: rememberClaims.role,
          deviceKind: deviceKindForRole(rememberClaims.role),
          label: null,
          issuedAtMs: rememberClaims.iat,
          expiresAtMs: rememberClaims.exp,
          revoked: registry.isRevoked(rememberClaims.deviceId),
          source: "remember-cookie",
        });
      }

      // The counter device behind a counter session, if any.
      if (actor.deviceId && !byId.has(actor.deviceId)) {
        byId.set(actor.deviceId, {
          deviceId: actor.deviceId,
          actorId: actor.actorId,
          role: actor.actorRole,
          deviceKind: "counter",
          label: null,
          issuedAtMs: null,
          expiresAtMs: null,
          revoked: registry.isRevoked(actor.deviceId),
          source: "counter-session",
        });
      }

      return counterJson({
        devices: [...byId.values()],
        storage: (registry instanceof PostgresRememberedDeviceRegistry ? "postgres" : "in-memory") as
          | "postgres"
          | "in-memory",
      });
    },
  );
}

export async function POST(request: Request): Promise<NextResponse> {
  return withCounter(
    request,
    "counter:settings",
    { bucket: "team-settings-devices-write", limit: 30, requireSameOrigin: true },
    async ({ body }) => {
      const input = await body<{ action?: unknown; deviceId?: unknown }>();
      if (input?.action !== "revoke") {
        throw new InventoryError("VALIDATION_ERROR", 400, 'Only action "revoke" is supported.');
      }
      const deviceId = typeof input.deviceId === "string" ? input.deviceId.trim() : "";
      if (!deviceId) {
        throw new InventoryError("VALIDATION_ERROR", 400, "deviceId is required.");
      }
      const registry = getDefaultRememberedDeviceRegistry();
      registry.revoke(deviceId);
      await registry.flush?.();
      return counterJson({ ok: true, deviceId });
    },
  );
}
