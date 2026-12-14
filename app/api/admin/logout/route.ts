import { NextResponse } from "next/server";
import { getRepositories } from "@/lib/adapters";
import { clearSessionCookie, readSession } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

/**
 * Sign out this device only. Other admin sessions stay listed in Security so
 * the owner can deliberately revoke them there instead of being signed out
 * everywhere by accident.
 */
export async function POST() {
  const session = await readSession();
  if (session?.role === "admin" && session.sid) {
    await getRepositories().revokeAdminSession(session.sid, session.sub);
  }
  await clearSessionCookie();
  return NextResponse.json({ ok: true, data: { signedOut: true } });
}
