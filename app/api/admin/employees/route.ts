import { NextResponse } from "next/server";
import { getRepositories } from "@/lib/adapters";
import { requireAuth } from "@/lib/auth/guard";
import { hashPin } from "@/lib/auth/credentials";
import { clientIp } from "@/lib/security/rate-limit";
import { employeeInputSchema } from "@/lib/validation/admin";
import { publicEmployee } from "@/lib/services/auth";

export const dynamic = "force-dynamic";

export async function GET() {
  const guard = await requireAuth("admin");
  if (guard.error) return guard.error;
  const employees = await getRepositories().listEmployees();
  return NextResponse.json({ ok: true, data: { employees: employees.map(publicEmployee) } });
}

export async function POST(request: Request) {
  const guard = await requireAuth("admin");
  if (guard.error) return guard.error;
  const parsed = employeeInputSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: { code: "invalid_input", message: "Check the employee details." } }, { status: 400 });
  }
  const repos = getRepositories();
  // One phone, one account: an admin number must not also become a staff login.
  const adminWithPhone = await repos.getAdminByPhone(parsed.data.phone);
  if (adminWithPhone) {
    return NextResponse.json({ ok: false, error: { code: "duplicate_phone", message: "That phone already belongs to an admin account." } }, { status: 409 });
  }
  const existing = await repos.getEmployeeByPhone(parsed.data.phone);
  if (existing) {
    return NextResponse.json({ ok: false, error: { code: "duplicate_phone", message: "That phone already belongs to a staff account." } }, { status: 409 });
  }
  const employee = await repos.createEmployee({
    name: parsed.data.name,
    phone: parsed.data.phone,
    whatsappNumber: parsed.data.whatsappNumber,
    pinHash: hashPin(parsed.data.pin),
  });
  await repos.appendAudit({
    actorId: guard.session.sub,
    actorRole: "admin",
    action: "employee_created",
    targetType: "employee",
    targetId: employee.id,
    detail: employee.name,
    ip: clientIp(request),
  });
  return NextResponse.json({ ok: true, data: { employee: publicEmployee(employee) } }, { status: 201 });
}
