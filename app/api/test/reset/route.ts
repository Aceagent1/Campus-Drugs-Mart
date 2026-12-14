import { NextResponse } from "next/server";
import { getRepositories } from "@/lib/adapters";
import { resetRateLimits } from "@/lib/security/rate-limit";

export const dynamic = "force-dynamic";

/**
 * Test-only endpoint used by tests/flow.mjs to start from seed data.
 * Returns 404 unless E2E_MODE=1, so it is invisible in production.
 */
export async function POST() {
  if (process.env.E2E_MODE !== "1") {
    return NextResponse.json({ ok: false, error: { code: "not_found", message: "Not found." } }, { status: 404 });
  }
  await getRepositories().resetForTests();
  await resetRateLimits();
  return NextResponse.json({ ok: true, data: { reset: true } });
}
