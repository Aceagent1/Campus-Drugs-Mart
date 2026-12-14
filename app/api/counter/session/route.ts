import { NextResponse } from "next/server";
import {
  checkRateLimit,
  getClientIp,
  verifySameOrigin,
} from "@/lib/security/counter/compat";
import { flags } from "@/lib/inventory/flags";
import { getCounterServices, ensureDevCounterSetup } from "@/lib/inventory/services";
import { loginWithPin } from "@/lib/security/counter/pin";
import {
  clearCounterSessionCookie,
  counterSessionCookie,
  resolveCounterActor,
  signCounterSession,
} from "@/lib/security/counter/session";
import { counterJson } from "../_shared";
import {
  buildRememberDeviceCookie,
  registerRememberedDevice,
  signRememberDeviceToken,
} from "@/lib/security/business/remember-device";

export const dynamic = "force-dynamic";

interface LoginBody {
  cashierId?: string;
  pin?: string;
  deviceId?: string;
  rememberDevice?: boolean;
}

/**
 * POST   – cashier PIN login (sets the counter session cookie).
 * GET    – who am I (used by the counter UI).
 * DELETE – logout.
 * Not wrapped in withCounter(): login happens before any session exists.
 */
export async function POST(request: Request): Promise<NextResponse> {
  if (!flags.counterEnabled) return counterJson({ error: "Not found.", code: "NOT_FOUND" }, 404);
  if (!verifySameOrigin(request)) {
    return counterJson({ error: "Cross-origin requests are not allowed.", code: "CSRF_FORBIDDEN" }, 403);
  }
  const clientIp = getClientIp(request);
  const rate = checkRateLimit(`counter-login:${clientIp}`, 10, 60_000);
  if (!rate.allowed) {
    return counterJson({ error: "Too many login attempts. Wait a minute.", code: "RATE_LIMITED" }, 429);
  }

  let input: LoginBody;
  try {
    input = (await request.json()) as LoginBody;
  } catch {
    return counterJson({ error: "Invalid JSON body.", code: "VALIDATION_ERROR" }, 400);
  }
  if (!input.cashierId || !input.pin || !input.deviceId) {
    return counterJson({ error: "cashierId, pin and deviceId are required.", code: "VALIDATION_ERROR" }, 400);
  }

  const services = getCounterServices();
  const device = await services.devices.get(input.deviceId);
  if (!device || !device.isActive) {
    return counterJson({ error: "Unknown or inactive device.", code: "DEVICE_NOT_ENROLLED" }, 403);
  }

  const result = await loginWithPin(services.cashiers, input.cashierId, input.pin);
  if (!result.ok) {
    const message =
      result.reason === "locked"
        ? "PIN locked after too many attempts. Try again in 5 minutes."
        : "Invalid cashier or PIN.";
    return counterJson({ error: message, code: "LOGIN_FAILED" }, 401);
  }

  const token = signCounterSession({
    cashierId: result.cashier.id,
    name: result.cashier.name,
    role: result.cashier.role,
    deviceId: device.id,
  });

  const response = counterJson(
    {
      cashier: { id: result.cashier.id, name: result.cashier.name, role: result.cashier.role },
      device: { id: device.id, name: device.name, invoicePrefix: device.invoicePrefix },
      expiresInSeconds: 12 * 60 * 60,
    },
    200,
    { "Set-Cookie": counterSessionCookie(token) }
  );
  if (input.rememberDevice === true) {
    registerRememberedDevice({
      deviceId: device.id,
      actorId: result.cashier.id,
      role: result.cashier.role,
    });
    response.headers.append(
      "Set-Cookie",
      buildRememberDeviceCookie(
        signRememberDeviceToken({
          deviceId: device.id,
          actorId: result.cashier.id,
          role: result.cashier.role,
        })
      )
    );
  }
  return response;
}

export async function GET(request: Request): Promise<NextResponse> {
  if (!flags.counterEnabled) return counterJson({ error: "Not found.", code: "NOT_FOUND" }, 404);
  const actor = resolveCounterActor(request);
  if (!actor) {
    // Development convenience: provisioning + auto-login so the counter can be
    // opened locally without a password. ensureDevCounterSetup() returns null in
    // production, so this branch is impossible there.
    const devSetup = await ensureDevCounterSetup().catch(() => null);
    if (devSetup) {
      const token = signCounterSession({
        cashierId: devSetup.cashierId,
        name: "Dev Manager",
        role: "manager",
        deviceId: devSetup.deviceId,
      });
      return counterJson(
        {
          authenticated: true,
          devAutoLogin: true,
          actorId: devSetup.cashierId,
          role: "manager",
          deviceId: devSetup.deviceId,
          source: "counter-session",
        },
        200,
        { "Set-Cookie": counterSessionCookie(token) }
      );
    }
    return counterJson({ authenticated: false }, 401);
  }
  return counterJson({
    authenticated: true,
    actorId: actor.actorId,
    role: actor.actorRole,
    deviceId: actor.deviceId,
    source: actor.source,
  });
}

export async function DELETE(request: Request): Promise<NextResponse> {
  if (!flags.counterEnabled) return counterJson({ error: "Not found.", code: "NOT_FOUND" }, 404);
  if (!verifySameOrigin(request)) {
    return counterJson({ error: "Cross-origin requests are not allowed.", code: "CSRF_FORBIDDEN" }, 403);
  }
  return counterJson({ ok: true }, 200, { "Set-Cookie": clearCounterSessionCookie() });
}
