import { NextResponse } from "next/server";
import { getRepositories } from "@/lib/adapters";
import { clearSessionCookie, readSession } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export async function POST() {
  const session = await readSession();
  if (session?.role === "staff") {
    const repos = getRepositories();
    const employee = await repos.getEmployee(session.sub);
    if (employee) {
      await repos.updateEmployee(employee.id, { sessionVersion: employee.sessionVersion + 1 });
    }
  }
  await clearSessionCookie();
  return NextResponse.json({ ok: true, data: { signedOut: true } });
}
