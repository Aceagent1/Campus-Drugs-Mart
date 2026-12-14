import { NextResponse } from "next/server";
import { getRepositories } from "@/lib/adapters";
import { requireAuth } from "@/lib/auth/guard";
import { clientIp, rateLimit } from "@/lib/security/rate-limit";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const limit = await rateLimit(`staff-shift-read:${clientIp(request)}`, 60, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { ok: false, error: { code: "rate_limited", message: "Too many requests. Please wait a minute." } },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } },
    );
  }

  const guard = await requireAuth("staff");
  if (guard.error) return guard.error;
  const repos = getRepositories();
  const [active, history] = await Promise.all([
    repos.activeShift(guard.session.sub),
    repos.listShifts(guard.session.sub, 20),
  ]);
  return NextResponse.json({ ok: true, data: { active, history } });
}

export async function POST(request: Request) {
  const ip = clientIp(request);
  const limit = await rateLimit(`staff-shift:${ip}`, 30, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { ok: false, error: { code: "rate_limited", message: "Too many requests. Please wait a minute." } },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } },
    );
  }

  const guard = await requireAuth("staff");
  if (guard.error) return guard.error;
  const body = (await request.json().catch(() => ({}))) as { action?: string };
  const action = body.action ?? "start";
  if (action !== "start" && action !== "end") {
    return NextResponse.json(
      { ok: false, error: { code: "invalid_action", message: "Choose start or end shift." } },
      { status: 400 },
    );
  }
  const repos = getRepositories();
  const shift = action === "end" ? await repos.endShift(guard.session.sub) : await repos.startShift(guard.session.sub);
  await repos.appendAudit({
    actorId: guard.session.sub,
    actorRole: "staff",
    action: action === "end" ? "shift_ended" : "shift_started",
    targetType: "employee",
    targetId: guard.session.sub,
    detail: shift ? `Shift ${action === "end" ? "ended" : "started"} at ${shift.startedAt}` : "No active shift.",
    ip,
  });
  return NextResponse.json({ ok: true, data: { shift } });
}
