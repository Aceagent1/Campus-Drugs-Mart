import { NextResponse } from "next/server";
import { getRepositories } from "@/lib/adapters";

export const dynamic = "force-dynamic";

export async function GET() {
  const repos = getRepositories();
  const [categories, products, hostels, settings] = await Promise.all([
    repos.listCategories(),
    repos.listProducts(),
    repos.listHostels(),
    repos.getSettings(),
  ]);

  return NextResponse.json(
    {
      ok: true,
      data: {
        categories,
        products,
        hostels,
        settings,
        mode: repos.mode,
        // Cash on delivery is the only payment method.
        paymentMethods: { cod: settings.codEnabled },
      },
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
