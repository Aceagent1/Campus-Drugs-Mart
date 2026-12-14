import { NextResponse } from "next/server";
import { getRepositories } from "@/lib/adapters";
import { requireAuth } from "@/lib/auth/guard";
import { clientIp } from "@/lib/security/rate-limit";
import { productPatchSchema } from "@/lib/validation/admin";
import type { Product } from "@/types";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Ctx) {
  const guard = await requireAuth("admin");
  if (guard.error) return guard.error;
  const { id } = await params;
  const raw: unknown = await request.json().catch(() => null);
  const parsed = productPatchSchema.safeParse(raw);
  if (!parsed.success) {
    const detail = parsed.error.issues
      .slice(0, 3)
      .map((issue) => `${issue.path.join(".") || "product"}: ${issue.message}`)
      .join("; ");
    return NextResponse.json({ ok: false, error: { code: "invalid_input", message: detail || "Check the product fields." } }, { status: 400 });
  }
  const repos = getRepositories();
  const current = (await repos.getProducts([id]))[0];
  if (!current) {
    return NextResponse.json({ ok: false, error: { code: "not_found", message: "Product not found." } }, { status: 404 });
  }

  const patch: Partial<Product> = { ...parsed.data };
  // The storefront card is a fixed square. The editor has no fit/position
  // controls, so every photo write is normalised here instead of trusting
  // hidden client fields that could crop or shift the image out of frame.
  if (patch.imageUrl !== undefined) {
    patch.imageFit = "contain";
    patch.imagePosition = "center";
  }

  // A product can keep its current category even while that category is
  // inactive (the public listCategories() only returns active rows). Moving a
  // product to a different category still requires an active destination.
  const categoryChanged = patch.categoryId !== undefined && patch.categoryId !== current.categoryId;
  if (categoryChanged && !(await repos.listCategories()).some((c) => c.id === patch.categoryId)) {
    return NextResponse.json({ ok: false, error: { code: "invalid_category", message: "Choose a valid category." } }, { status: 400 });
  }
  const price = patch.price ?? current.price;
  const mrp = patch.mrp ?? current.mrp;
  if (price > mrp) {
    return NextResponse.json({ ok: false, error: { code: "invalid_price", message: "Price cannot exceed MRP." } }, { status: 400 });
  }
  const product = await repos.updateProduct(id, patch);
  await repos.appendAudit({
    actorId: guard.session.sub,
    actorRole: "admin",
    action: "product_updated",
    targetType: "product",
    targetId: id,
    detail: JSON.stringify(patch).slice(0, 400),
    ip: clientIp(request),
  });
  return NextResponse.json({ ok: true, data: { product } });
}

export async function DELETE(request: Request, { params }: Ctx) {
  const guard = await requireAuth("admin");
  if (guard.error) return guard.error;
  const { id } = await params;
  const repos = getRepositories();
  const current = (await repos.getProducts([id]))[0];
  const removed = await repos.deleteProduct(id);
  if (!removed) {
    return NextResponse.json({ ok: false, error: { code: "not_found", message: "Product not found." } }, { status: 404 });
  }
  await repos.appendAudit({
    actorId: guard.session.sub,
    actorRole: "admin",
    action: "product_deleted",
    targetType: "product",
    targetId: id,
    detail: current?.name ?? id,
    ip: clientIp(request),
  });
  return NextResponse.json({ ok: true, data: { deleted: true } });
}
