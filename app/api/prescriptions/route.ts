import { randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { getRepositories } from "@/lib/adapters";
import { verifyPrescriptionUploadToken } from "@/lib/security/app-tokens";
import { clientIp, rateLimit } from "@/lib/security/rate-limit";
import { prescriptionDir } from "@/lib/storage/prescriptions";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MAX_BYTES = 5 * 1024 * 1024;

/** Sniff the real file type from magic bytes; never trust the browser's MIME type. */
function sniff(buffer: Buffer): { mime: string; ext: string } | null {
  if (buffer.length < 12) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { mime: "image/jpeg", ext: "jpg" };
  }
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    return { mime: "image/png", ext: "png" };
  }
  if (
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return { mime: "image/webp", ext: "webp" };
  }
  if (buffer.subarray(0, 5).toString("ascii") === "%PDF-") {
    return { mime: "application/pdf", ext: "pdf" };
  }
  return null;
}

export async function POST(request: Request) {
  const limit = await rateLimit(`rx:${clientIp(request)}`, 10, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { ok: false, error: { code: "rate_limited", message: "Too many uploads. Please wait a minute." } },
      { status: 429 },
    );
  }

  // A checkout page obtains this short-lived token first. Checking it before
  // parsing the multipart body means unauthenticated callers cannot make the
  // server buffer a 5 MB upload before being rejected.
  const uploadToken = verifyPrescriptionUploadToken(
    request.headers.get("x-rx-upload-token"),
  );
  const checkoutKey = request.headers.get("x-cdm-checkout-key")?.trim() ?? "";
  if (!uploadToken || !checkoutKey || uploadToken.key !== checkoutKey) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: "upload_unauthorized",
          message: "Reload the checkout page, then upload the prescription again.",
        },
      },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json(
      { ok: false, error: { code: "invalid_body", message: "Upload a prescription photo or PDF." } },
      { status: 400 },
    );
  }

  const file = form.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json(
      { ok: false, error: { code: "missing_file", message: "Choose a prescription photo or PDF." } },
      { status: 400 },
    );
  }
  if (file.size === 0) {
    return NextResponse.json(
      { ok: false, error: { code: "empty_file", message: "That file is empty." } },
      { status: 400 },
    );
  }
  if (file.size > MAX_BYTES) {
    return NextResponse.json(
      { ok: false, error: { code: "file_too_large", message: "Prescription must be 5 MB or smaller." } },
      { status: 413 },
    );
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const kind = sniff(buffer);
  if (!kind) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: "unsupported_type",
          message: "Upload a JPG, PNG, WebP photo or a PDF of your prescription.",
        },
      },
      { status: 415 },
    );
  }

  // Private local storage for mock mode. Supabase Storage (private bucket) in production.
  const fileName = `${randomBytes(12).toString("hex")}.${kind.ext}`;
  const directory = prescriptionDir();
  await fs.mkdir(/* turbopackIgnore: true */ directory, { recursive: true });
  await fs.writeFile(path.join(/* turbopackIgnore: true */ directory, fileName), buffer);

  const prescription = await getRepositories().createPrescription({
    orderId: null,
    uploadKey: uploadToken.key,
    storagePath: `local:${fileName}`,
    mimeType: kind.mime,
    sizeBytes: buffer.length,
  });

  return NextResponse.json(
    { ok: true, data: { id: prescription.id, mimeType: prescription.mimeType } },
    { status: 201, headers: { "Cache-Control": "no-store" } },
  );
}
