import { randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { getRepositories } from "@/lib/adapters";
import { requireAuth } from "@/lib/auth/guard";
import { clientIp, rateLimit } from "@/lib/security/rate-limit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MAX_BYTES = 5 * 1024 * 1024;

function sniff(buffer: Buffer): { ext: string; mime: string } | null {
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return { ext: "jpg", mime: "image/jpeg" };
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return { ext: "png", mime: "image/png" };
  if (buffer.subarray(0, 4).toString("ascii") === "RIFF" && buffer.subarray(8, 12).toString("ascii") === "WEBP") return { ext: "webp", mime: "image/webp" };
  return null;
}

export async function POST(request: Request) {
  const guard = await requireAuth("admin");
  if (guard.error) return guard.error;

  const limit = await rateLimit(`admin-upload:${guard.session.sub}`, 10, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { ok: false, error: { code: "rate_limited", message: "Too many uploads. Please wait a moment and try again." } },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } },
    );
  }

  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  const slugValue = form?.get("slug");
  if (!(file instanceof File) || typeof slugValue !== "string") {
    return NextResponse.json({ ok: false, error: { code: "invalid_upload", message: "Choose an image and a product." } }, { status: 400 });
  }
  if (!/^[a-z0-9-]{2,80}$/.test(slugValue)) {
    return NextResponse.json({ ok: false, error: { code: "invalid_slug", message: "Invalid product slug." } }, { status: 400 });
  }
  if (file.size === 0 || file.size > MAX_BYTES) {
    return NextResponse.json({ ok: false, error: { code: "invalid_size", message: "Image must be between 1 byte and 5 MB." } }, { status: 413 });
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const kind = sniff(buffer);
  if (!kind) {
    return NextResponse.json({ ok: false, error: { code: "unsupported_type", message: "Upload a JPG, PNG or WebP image." } }, { status: 415 });
  }

  const repos = getRepositories();
  const product = (await repos.listProducts(true)).find((item) => item.slug === slugValue);
  if (!product) {
    return NextResponse.json(
      { ok: false, error: { code: "not_found", message: "Save the product before uploading its photo." } },
      { status: 404 },
    );
  }

  // Unique per upload so browsers/CDNs never serve a stale cached photo.
  const fileName = `${slugValue}-${randomBytes(5).toString("hex")}.${kind.ext}`;
  let publicUrl: string;

  if (repos.mode === "supabase") {
    // Serverless-safe path: Netlify (and similar hosts) have no durable
    // local disk, so photos go to Supabase Storage instead of public/.
    const supabaseUrl = (process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").replace(/\/$/, "");
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
    if (!supabaseUrl || !serviceKey) {
      return NextResponse.json(
        { ok: false, error: { code: "storage_not_configured", message: "Photo storage is not configured on the server." } },
        { status: 503 },
      );
    }
    const uploadRes = await fetch(`${supabaseUrl}/storage/v1/object/product-images/${fileName}`, {
      method: "POST",
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        "Content-Type": kind.mime,
        "x-upsert": "true",
      },
      body: buffer,
    }).catch(() => null);
    if (!uploadRes?.ok) {
      return NextResponse.json(
        { ok: false, error: { code: "storage_upload_failed", message: "Photo upload failed. Please try again." } },
        { status: 502 },
      );
    }
    publicUrl = `${supabaseUrl}/storage/v1/object/public/product-images/${fileName}`;
  } else {
    const publicUrlLocal = `/products/${fileName}`;
    const directory = path.join(process.cwd(), "public", "products");
    await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(path.join(directory, fileName), buffer);
    publicUrl = publicUrlLocal;
  }

  // The editor treats an upload as part of its unsaved draft. Returning the URL
  // here (without touching the product row) keeps Cancel truly cancel and lets
  // the normal PATCH validation decide whether the new photo is saved.
  await repos.appendAudit({
    actorId: guard.session.sub,
    actorRole: "admin",
    action: "product_image_uploaded",
    targetType: "product",
    targetId: product.id,
    detail: fileName,
    ip: clientIp(request),
  });

  return NextResponse.json({ ok: true, data: { url: publicUrl, imageUrl: publicUrl } }, { status: 201 });
}
