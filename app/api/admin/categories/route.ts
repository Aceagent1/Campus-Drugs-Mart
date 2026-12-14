import { NextResponse } from "next/server";
import { z } from "zod";
import { getRepositories } from "@/lib/adapters";
import { requireAuth } from "@/lib/auth/guard";
import { clientIp } from "@/lib/security/rate-limit";
import { slugify } from "@/lib/validation/admin";

export const dynamic = "force-dynamic";

const schema = z.object({
  name: z.string().trim().min(2).max(60),
  slug: z.string().trim().min(2).max(80).regex(/^[a-z0-9-]+$/).optional(),
  blurb: z.string().trim().max(160).optional(),
  sortOrder: z.number().int().min(0).max(99).optional(),
});

export async function GET() {
  const guard = await requireAuth("admin");
  if (guard.error) return guard.error;
  const categories = await getRepositories().listCategories();
  return NextResponse.json({ ok: true, data: { categories } });
}

export async function POST(request: Request) {
  const guard = await requireAuth("admin");
  if (guard.error) return guard.error;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: { code: "invalid_input", message: "Check the category fields." } }, { status: 400 });
  }
  const repos = getRepositories();
  const slug = parsed.data.slug ?? slugify(parsed.data.name);
  if ((await repos.listCategories()).some((category) => category.slug === slug)) {
    return NextResponse.json({ ok: false, error: { code: "duplicate_slug", message: "That URL already exists." } }, { status: 409 });
  }
  const category = await repos.createCategory({
    slug,
    name: parsed.data.name,
    blurb: parsed.data.blurb ?? "",
    sortOrder: parsed.data.sortOrder ?? 99,
  });
  await repos.appendAudit({
    actorId: guard.session.sub,
    actorRole: "admin",
    action: "category_created",
    targetType: "category",
    targetId: category.id,
    detail: category.name,
    ip: clientIp(request),
  });
  return NextResponse.json({ ok: true, data: { category } }, { status: 201 });
}
