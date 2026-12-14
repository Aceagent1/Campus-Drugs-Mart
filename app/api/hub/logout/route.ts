import { NextResponse } from "next/server";
import { clearHubSessionCookie } from "@/lib/security/business/hub-session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * POST /api/hub/logout — clear ONLY the hub gate cookie (`cdm_hub_session`).
 *
 * The underlying shop session (`cdm_session`), counter session and
 * remember-device cookie are deliberately left untouched: each console has
 * its own logout. Same-origin/CSRF follows the project proxy (already
 * global), mirroring the other login routes.
 */
export async function POST() {
  const response = NextResponse.json({ ok: true, data: { authenticated: false } });
  response.headers.append("Set-Cookie", clearHubSessionCookie());
  return response;
}
