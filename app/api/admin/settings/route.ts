import { NextResponse } from "next/server";
import { getRepositories } from "@/lib/adapters";
import { requireAuth } from "@/lib/auth/guard";
import { clientIp } from "@/lib/security/rate-limit";
import { settingsPatchSchema } from "@/lib/validation/admin";

export const dynamic = "force-dynamic";

export async function GET() {
  const guard = await requireAuth("admin");
  if (guard.error) return guard.error;
  return NextResponse.json({ ok: true, data: { settings: await getRepositories().getSettings() } });
}

export async function PATCH(request: Request) {
  const guard = await requireAuth("admin");
  if (guard.error) return guard.error;
  const parsed = settingsPatchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: "invalid_input",
          message: parsed.error.issues[0]?.message ?? "Check the settings.",
        },
      },
      { status: 400 },
    );
  }
  const repos = getRepositories();
  if (parsed.data.heroProductIds) {
    const catalogue = await repos.listProducts(true);
    const known = new Set(catalogue.map((product) => product.id));
    const missing = parsed.data.heroProductIds.filter((id) => !known.has(id));
    if (missing.length > 0) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "invalid_hero_products",
            message: `${missing.length === 1 ? "One product" : `${missing.length} products`} in the hero showcase no longer exist in the catalogue. Remove them and try again.`,
          },
        },
        { status: 400 },
      );
    }
  }
  // A partial patch can raise the minimum ETA without sending etaOptions (or
  // vice versa). Validate the merged result so old options can never fall
  // below the new minimum.
  const current = await repos.getSettings();
  const minimumEta = parsed.data.minEtaMinutes ?? current.minEtaMinutes;
  const etaOptions = parsed.data.etaOptions ?? current.etaOptions;
  if (etaOptions.some((minutes) => minutes < minimumEta)) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: "invalid_input",
          message: `ETA options must be at least ${minimumEta} minutes. Lower the minimum or update the options.`,
        },
      },
      { status: 400 },
    );
  }
  const settings = await repos.updateSettings(parsed.data);
  await repos.appendAudit({
    actorId: guard.session.sub,
    actorRole: "admin",
    action: "settings_updated",
    targetType: "settings",
    detail: JSON.stringify(parsed.data).slice(0, 400),
    ip: clientIp(request),
  });
  return NextResponse.json({ ok: true, data: { settings } });
}
