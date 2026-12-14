import { NextResponse } from "next/server";
import { getRepositories } from "@/lib/adapters";
import { requireAuth } from "@/lib/auth/guard";
import { clientIp } from "@/lib/security/rate-limit";
import { hostelPatchSchema } from "@/lib/validation/admin";

export const dynamic = "force-dynamic";

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireAuth("admin");
  if (guard.error) return guard.error;
  const { id } = await params;
  const parsed = hostelPatchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: { code: "invalid_input", message: "Check the hostel settings." } }, { status: 400 });
  }
  const patch = parsed.data;
  const repos = getRepositories();
  const current = await repos.getHostel(id);
  if (!current) {
    return NextResponse.json({ ok: false, error: { code: "not_found", message: "Hostel not found." } }, { status: 404 });
  }
  // Validate the merged result: a patch that only changes one bound must not
  // create an impossible range with the stored value.
  const roomMin = patch.roomMin ?? current.roomMin;
  const roomMax = patch.roomMax ?? current.roomMax;
  if (roomMin > roomMax) {
    return NextResponse.json({ ok: false, error: { code: "invalid_range", message: "Minimum room cannot exceed maximum." } }, { status: 400 });
  }
  const hostel = await repos.updateHostel(id, patch);
  if (!hostel) {
    return NextResponse.json({ ok: false, error: { code: "not_found", message: "Hostel not found." } }, { status: 404 });
  }
  await repos.appendAudit({
    actorId: guard.session.sub,
    actorRole: "admin",
    action: "hostel_updated",
    targetType: "hostel",
    targetId: id,
    detail: JSON.stringify(patch),
    ip: clientIp(request),
  });
  return NextResponse.json({ ok: true, data: { hostel } });
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireAuth("admin");
  if (guard.error) return guard.error;
  const { id } = await params;
  const repos = getRepositories();
  const current = await repos.getHostel(id);
  if (!current) {
    return NextResponse.json({ ok: false, error: { code: "not_found", message: "Hostel not found." } }, { status: 404 });
  }
  // The adapter also refuses deletes that orders reference; checking first lets
  // the owner see why and what to do instead.
  const orders = await repos.listOrders();
  const orderCount = orders.filter((order) => order.hostelId === id).length;
  if (orderCount > 0) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: "hostel_in_use",
          message: `${id} has ${orderCount} order${orderCount === 1 ? "" : "s"} and cannot be deleted. Turn off Active instead to hide it from checkout.`,
        },
      },
      { status: 409 },
    );
  }
  const deleted = await repos.deleteHostel(id);
  if (!deleted) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: "hostel_in_use",
          message: `${id} could not be deleted because it still has orders. Turn off Active instead to hide it from checkout.`,
        },
      },
      { status: 409 },
    );
  }
  await repos.appendAudit({
    actorId: guard.session.sub,
    actorRole: "admin",
    action: "hostel_deleted",
    targetType: "hostel",
    targetId: id,
    detail: current.name,
    ip: clientIp(request),
  });
  return NextResponse.json({ ok: true, data: { deleted: true } });
}
