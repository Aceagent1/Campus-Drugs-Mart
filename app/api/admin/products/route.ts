import { NextResponse } from "next/server";
import { getRepositories } from "@/lib/adapters";
import { requireAuth } from "@/lib/auth/guard";
import { clientIp } from "@/lib/security/rate-limit";
import { productInputSchema, slugify } from "@/lib/validation/admin";

export const dynamic = "force-dynamic";

export async function GET() {
  const guard = await requireAuth("admin");
  if (guard.error) return guard.error;
  const repos = getRepositories();
  const [products, categories] = await Promise.all([repos.listProducts(true), repos.listCategories()]);
  return NextResponse.json({ ok: true, data: { products, categories } });
}

export async function POST(request: Request) {
  const guard = await requireAuth("admin");
  if (guard.error) return guard.error;
  const parsed = productInputSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    const detail = parsed.error.issues
      .slice(0, 3)
      .map((issue) => `${issue.path.join(".") || "product"}: ${issue.message}`)
      .join("; ");
    return NextResponse.json({ ok: false, error: { code: "invalid_input", message: detail || "Check the product fields." } }, { status: 400 });
  }
  const value = parsed.data;
  const repos = getRepositories();
  const categories = await repos.listCategories();
  if (!categories.some((category) => category.id === value.categoryId)) {
    return NextResponse.json({ ok: false, error: { code: "invalid_category", message: "Choose a category." } }, { status: 400 });
  }
  const slug = value.slug ?? slugify(value.name);
  // The image upload route uses the slug in a filename, so keep the generated
  // slug inside the same safe alphabet. This also avoids an unreachable
  // /product/<slug> page when a name has no Latin letters or digits.
  if (!/^[a-z0-9-]{2,80}$/.test(slug)) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: "invalid_slug",
          message: "The product name needs at least two letters or numbers so it can get a URL.",
        },
      },
      { status: 400 },
    );
  }
  const existing = await repos.listProducts(true);
  if (existing.some((item) => item.slug === slug)) {
    return NextResponse.json(
      { ok: false, error: { code: "duplicate_slug", message: "A product with that URL already exists." } },
      { status: 409 },
    );
  }

  const product = await repos.createProduct({ ...value, slug });
  await repos.appendAudit({
    actorId: guard.session.sub,
    actorRole: "admin",
    action: "product_created",
    targetType: "product",
    targetId: product.id,
    detail: product.name,
    ip: clientIp(request),
  });
  return NextResponse.json({ ok: true, data: { product } }, { status: 201 });
}
