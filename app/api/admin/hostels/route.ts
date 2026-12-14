import { NextResponse } from "next/server";
import { getRepositories } from "@/lib/adapters";
import { requireAuth } from "@/lib/auth/guard";
import { clientIp } from "@/lib/security/rate-limit";
import { hostelInputSchema } from "@/lib/validation/admin";

export const dynamic = "force-dynamic";

export async function GET() {
  const guard = await requireAuth("admin");
  if (guard.error) return guard.error;
  const hostels = await getRepositories().listAllHostels();
  return NextResponse.json({ ok: true, data: { hostels } });
}

export async function POST(request: Request) {
  const guard = await requireAuth("admin");
  if (guard.error) return guard.error;
  const parsed = hostelInputSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: "invalid_input",
          message: parsed.error.issues[0]?.message ?? "Check the hostel fields.",
        },
      },
      { status: 400 },
    );
  }
  const value = parsed.data;
  const repos = getRepositories();
  const existing = await repos.listAllHostels();
  if (existing.some((hostel) => hostel.id.toLowerCase() === value.id.toLowerCase())) {
    return NextResponse.json(
      { ok: false, error: { code: "duplicate_id", message: `Hostel ${value.id} already exists.` } },
      { status: 409 },
    );
  }
  if (existing.some((hostel) => hostel.name.trim().toLowerCase() === value.name.toLowerCase())) {
    return NextResponse.json(
      { ok: false, error: { code: "duplicate_name", message: `A hostel named “${value.name}” already exists.` } },
      { status: 409 },
    );
  }
  const hostel = await repos.createHostel(value);
  await repos.appendAudit({
    actorId: guard.session.sub,
    actorRole: "admin",
    action: "hostel_created",
    targetType: "hostel",
    targetId: hostel.id,
    detail: `${hostel.id} · ${hostel.name}`,
    ip: clientIp(request),
  });
  return NextResponse.json({ ok: true, data: { hostel } }, { status: 201 });
}
