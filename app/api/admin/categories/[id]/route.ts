import { NextResponse } from "next/server";
import { z } from "zod";
import { getRepositories } from "@/lib/adapters";
import { requireAuth } from "@/lib/auth/guard";
import { clientIp } from "@/lib/security/rate-limit";

export const dynamic = "force-dynamic";

const schema = z.object({
  name: z.string().trim().min(2).max(60).optional(),
  slug: z.string().trim().min(2).max(80).regex(/^[a-z0-9-]+$/).optional(),
  blurb: z.string().trim().max(160).optional(),
  sortOrder: z.number().int().min(0).max(99).optional(),
  active: z.boolean().optional(),
});

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Ctx) {
  const guard = await requireAuth("admin");
  if (guard.error) return guard.error;
  const { id } = await params;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: { code: "invalid_input", message: "Check the category fields." } }, { status: 400 });
  }
  const repos = getRepositories();
  if (parsed.data.slug) {
    // listCategories() is the active catalogue; inactive rows are not returned
    // by the current repository contract, so this guard only covers live slugs.
    const duplicate = (await repos.listCategories()).find(
      (category) => category.slug === parsed.data.slug && category.id !== id,
    );
    if (duplicate) {
      return NextResponse.json(
        { ok: false, error: { code: "duplicate_slug", message: "Another category already uses that URL." } },
        { status: 409 },
      );
    }
  }
  const category = await repos.updateCategory(id, parsed.data);
  if (!category) {
    return NextResponse.json({ ok: false, error: { code: "not_found", message: "Category not found." } }, { status: 404 });
  }
  await repos.appendAudit({
    actorId: guard.session.sub,
    actorRole: "admin",
    action: "category_updated",
    targetType: "category",
    targetId: id,
    detail: JSON.stringify(parsed.data),
    ip: clientIp(request),
  });
  return NextResponse.json({ ok: true, data: { category } });
}

export async function DELETE(request: Request, { params }: Ctx) {
  const guard = await requireAuth("admin");
  if (guard.error) return guard.error;
  const { id } = await params;
  const repos = getRepositories();
  const current = (await repos.listCategories()).find((category) => category.id === id);
  const removed = await repos.deleteCategory(id);
  if (!removed) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: "in_use",
          message: current
            ? `“${current.name}” still has products. Move or delete its products first.`
            : "Category not found, or it still has products. Move or delete its products first.",
        },
      },
      { status: 409 },
    );
  }
  await repos.appendAudit({
    actorId: guard.session.sub,
    actorRole: "admin",
    action: "category_deleted",
    targetType: "category",
    targetId: id,
    detail: current?.name ?? id,
    ip: clientIp(request),
  });
  return NextResponse.json({ ok: true, data: { deleted: true } });
}
