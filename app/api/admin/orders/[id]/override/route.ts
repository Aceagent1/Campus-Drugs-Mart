import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/guard";
import { clientIp } from "@/lib/security/rate-limit";
import { overrideOtp } from "@/lib/services/staff";

export const dynamic = "force-dynamic";

/** Admin escape hatch when the customer cannot supply the delivery code. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireAuth("admin");
  if (guard.error) return guard.error;
  const { id } = await params;
  const body = (await request.json().catch(() => ({}))) as { reason?: string };
  const result = await overrideOtp(id, body.reason ?? "", guard.session.sub, clientIp(request));
  if (!result.ok) {
    const status = result.error.code === "not_found" ? 404 : result.error.code === "conflict" ? 409 : 400;
    return NextResponse.json(result, { status });
  }
  return NextResponse.json(result);
}
