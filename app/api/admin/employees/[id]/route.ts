import { NextResponse } from "next/server";
import { getRepositories } from "@/lib/adapters";
import { requireAuth } from "@/lib/auth/guard";
import { hashPin } from "@/lib/auth/credentials";
import { clientIp } from "@/lib/security/rate-limit";
import { publicEmployee } from "@/lib/services/auth";
import { employeePatchSchema } from "@/lib/validation/admin";

export const dynamic = "force-dynamic";

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireAuth("admin");
  if (guard.error) return guard.error;
  const { id } = await params;
  const parsed = employeePatchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: { code: "invalid_input", message: "Check the employee details." } }, { status: 400 });
  }
  const repos = getRepositories();
  const existing = await repos.getEmployee(id);
  if (!existing) {
    return NextResponse.json({ ok: false, error: { code: "not_found", message: "Employee not found." } }, { status: 404 });
  }

  const { pin, ...rest } = parsed.data;
  // Disabling an account and resetting its PIN both revoke every session that
  // was issued with the old credential. requireAuth checks `active` on every
  // request too, so a disabled employee is locked out immediately even before
  // their old cookie expires.
  const revokeSessions = pin !== undefined || rest.active === false;
  const patch = {
    ...rest,
    ...(pin ? { pinHash: hashPin(pin), pinUpdatedAt: new Date().toISOString(), failedAttempts: 0, lockedUntil: null } : {}),
    ...(revokeSessions ? { sessionVersion: existing.sessionVersion + 1 } : {}),
  };
  const updated = await repos.updateEmployee(id, patch);
  if (!updated) {
    return NextResponse.json({ ok: false, error: { code: "not_found", message: "Employee not found." } }, { status: 404 });
  }
  const action = pin
    ? "employee_pin_reset"
    : rest.active === false
      ? "employee_disabled"
      : rest.active === true
        ? "employee_enabled"
        : "employee_updated";
  await repos.appendAudit({
    actorId: guard.session.sub,
    actorRole: "admin",
    action,
    targetType: "employee",
    targetId: id,
    detail: JSON.stringify({ ...rest, pinReset: Boolean(pin) }).slice(0, 300),
    ip: clientIp(request),
  });
  return NextResponse.json({ ok: true, data: { employee: publicEmployee(updated) } });
}
