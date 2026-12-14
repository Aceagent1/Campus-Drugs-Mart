/**
 * Owner website-bridge status: GET /api/counter/owner/bridge
 *
 * Returns the COUNTER_ENABLED flag state, the storefront safety buffer and
 * the list of storefront products with no counter mapping (the owner fixes
 * those by running the catalogue sync or linking a barcode). Permission:
 * counter:reports (same gate as the other owner report routes). Like every
 * counter route this 404s while COUNTER_ENABLED is off (withCounter).
 */

import { getRepositories } from "@/lib/adapters";
import { summarizeBridge, type BridgeCounterItemLike } from "@/lib/inventory/bridge";
import { getCounterServices } from "@/lib/inventory/services";
import { counterJson, withCounter } from "../../_shared";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request): Promise<Response> {
  return withCounter(request, "counter:reports", { bucket: "owner-bridge", limit: 60 }, async () => {
    const repos = getRepositories();
    // Raw sellable catalogue (archived rows and hidden aisles excluded),
    // independent of bridge visibility so mapped-but-inactive/low items
    // still count as mapped rather than vanishing from the report.
    const [allProducts, categories, counterItems] = await Promise.all([
      repos.listProducts(true),
      repos.listCategories(),
      getCounterServices().repo.listItems(),
    ]);
    const activeCategoryIds = new Set(categories.map((category) => category.id));
    const storefrontProducts = allProducts.filter(
      (product) => !product.archived && activeCategoryIds.has(product.categoryId)
    );

    const summary = summarizeBridge(
      storefrontProducts,
      counterItems as BridgeCounterItemLike[]
    );
    return counterJson(summary);
  });
}
