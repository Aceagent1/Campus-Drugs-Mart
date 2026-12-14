import { NextResponse } from "next/server";
import { getRepositories } from "@/lib/adapters";
import { requireAuth } from "@/lib/auth/guard";
import { clientIp } from "@/lib/security/rate-limit";
import { blockSchema } from "@/lib/validation/admin";

export const dynamic = "force-dynamic";

export async function GET() {
  const guard = await requireAuth("admin");
  if (guard.error) return guard.error;
  const phones = await getRepositories().listBlockedPhones();
  return NextResponse.json({ ok: true, data: { phones } });
}

export async function POST(request: Request) {
  const guard = await requireAuth("admin");
  if (guard.error) return guard.error;
  const parsed = blockSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: { code: "invalid_input", message: "Enter a valid 10-digit number." } }, { status: 400 });
  }
  const repos = getRepositories();
  await repos.setPhoneBlocked(parsed.data.phone, parsed.data.blocked, parsed.data.reason, guard.session.sub);
  await repos.appendAudit({
    actorId: guard.session.sub,
    actorRole: "admin",
    action: parsed.data.blocked ? "phone_blocked" : "phone_unblocked",
    targetType: "phone",
    targetId: parsed.data.phone,
    detail: parsed.data.reason ?? "",
    ip: clientIp(request),
  });
  return NextResponse.json({ ok: true, data: { phone: parsed.data.phone, blocked: parsed.data.blocked } });
}
