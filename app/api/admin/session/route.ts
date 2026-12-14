import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/guard";

export const dynamic = "force-dynamic";

export async function GET() {
  const guard = await requireAuth("admin");
  if (guard.error) return guard.error;
  return NextResponse.json({ ok: true, data: guard.session });
}
