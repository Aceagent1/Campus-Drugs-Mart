import { promises as fs } from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { getRepositories } from "@/lib/adapters";
import { requireAuth } from "@/lib/auth/guard";
import { clientIp } from "@/lib/security/rate-limit";
import { resolvePrescriptionFile } from "@/lib/storage/prescriptions";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const ALLOWED_MIME = new Set(["image/jpeg", "image/png", "image/webp", "application/pdf"]);

/** Stream a private prescription file to an authenticated admin and audit the view. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireAuth("admin");
  if (guard.error) return guard.error;

  const { id } = await params;
  const repos = getRepositories();
  const prescription = await repos.getPrescription(id);
  if (!prescription) {
    return NextResponse.json(
      { ok: false, error: { code: "not_found", message: "Prescription not found." } },
      { status: 404 },
    );
  }

  const filePath = resolvePrescriptionFile(prescription.storagePath);
  if (!filePath) {
    return NextResponse.json(
      { ok: false, error: { code: "file_unavailable", message: "This prescription file is not stored locally." } },
      { status: 404 },
    );
  }

  let file: Buffer;
  try {
    file = await fs.readFile(/* turbopackIgnore: true */ filePath);
  } catch {
    return NextResponse.json(
      { ok: false, error: { code: "file_missing", message: "The prescription file is missing from storage." } },
      { status: 404 },
    );
  }

  await repos
    .appendAudit({
      actorId: guard.session.sub,
      actorRole: "admin",
      action: "prescription_viewed",
      targetType: "prescription",
      targetId: id,
      ip: clientIp(request),
    })
    .catch(() => undefined);

  const mimeType = ALLOWED_MIME.has(prescription.mimeType)
    ? prescription.mimeType
    : "application/octet-stream";
  const extension = path.extname(filePath).replace(".", "") || "bin";

  return new Response(new Uint8Array(file), {
    headers: {
      "Content-Type": mimeType,
      "Content-Disposition": `inline; filename="prescription-${id}.${extension}"`,
      "Content-Length": String(file.length),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
