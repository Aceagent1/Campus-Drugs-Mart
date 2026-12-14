import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/guard";
import { getRepositories } from "@/lib/adapters";
import { publicEmployee } from "@/lib/services/auth";

export const dynamic = "force-dynamic";

export async function GET() {
  const guard = await requireAuth("staff");
  if (guard.error) return guard.error;
  const employee = await getRepositories().getEmployee(guard.session.sub);
  if (!employee) {
    return NextResponse.json({ ok: false, error: { code: "not_found", message: "Staff account not found." } }, { status: 404 });
  }
  return NextResponse.json({ ok: true, data: { session: guard.session, employee: publicEmployee(employee) } });
}
