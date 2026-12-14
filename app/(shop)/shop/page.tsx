import { getRepositories } from "@/lib/adapters";
import { CatalogueView } from "@/components/shop/catalogue-view";

export const dynamic = "force-dynamic";

export default async function ShopPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; category?: string }>;
}) {
  const params = await searchParams;
  const repos = getRepositories();
  const [products, categories] = await Promise.all([repos.listProducts(), repos.listCategories()]);
  const category = categories.find((item) => item.slug === params.category);
  const query = params.q ?? "";

  return (
    <CatalogueView
      // Header/recent-search links perform soft navigations to /shop?q=... .
      // Remount when the URL query changes so the local search + category
      // state is re-seeded from the new params, exactly like a hard load.
      key={`${query}|${params.category ?? ""}`}
      products={products}
      categories={categories}
      initialCategoryId={category?.id ?? "all"}
      initialQuery={query}
      title={query ? `Results for “${query}”` : category?.name ?? "All products"}
      subtitle={category?.blurb}
    />
  );
}
