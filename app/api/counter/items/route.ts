import { NextResponse } from "next/server";
import { withCounter, counterJson } from "../_shared";
import { getCounterServices } from "@/lib/inventory/services";
import type { Item } from "@/lib/inventory/types";

export const dynamic = "force-dynamic";

/**
 * Item lookup for the counter UI.
 *  ?ids=a,b,c  – resolve cart/held-bill items by id (max 100)
 *  ?q=text     – search name/barcode (max 50)
 *  ?all=true   – full catalogue for the offline cache (max 2000)
 * Every returned item includes its stock level.
 */
export async function GET(request: Request): Promise<NextResponse> {
  return withCounter(request, "counter:bill", { bucket: "counter-items", limit: 120 }, async () => {
    const params = new URL(request.url).searchParams;
    const services = getCounterServices();
    const ids = params.get("ids");
    const query = params.get("q");
    const all = params.get("all") === "true";

    let items: Item[];
    if (ids) {
      const wanted = ids.split(",").map((id) => id.trim()).filter(Boolean).slice(0, 100);
      items = (await Promise.all(wanted.map((id) => services.repo.getItem(id)))).filter(
        (item): item is Item => item !== null
      );
    } else if (query?.trim()) {
      items = (await services.repo.listItems({ query: query.trim(), activeOnly: true })).slice(0, 50);
    } else if (all) {
      items = (await services.repo.listItems({ activeOnly: true })).slice(0, 2000);
    } else {
      return counterJson({ error: "Provide ids, q or all=true.", code: "VALIDATION_ERROR" }, 400);
    }

    const withStock = await Promise.all(
      items.map(async (item) => ({ item, stock: await services.repo.getStock(item.id) }))
    );
    return counterJson({ items: withStock });
  });
}
