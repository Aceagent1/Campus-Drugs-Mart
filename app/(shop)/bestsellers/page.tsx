import { getRepositories } from "@/lib/adapters";
import { CatalogueView } from "@/components/shop/catalogue-view";
import { BackButton } from "@/components/ui/back-button";

export const dynamic = "force-dynamic";

export default async function BestsellersPage() {
  const repos = getRepositories();
  const [products, categories] = await Promise.all([repos.listProducts(), repos.listCategories()]);
  return (
    <div className="flex flex-col gap-1">
      <BackButton href="/" variant="compact" className="self-start" />
      <CatalogueView
        products={products}
        categories={categories}
        onlyBestsellers
        title="Bestsellers"
        subtitle="What hostels order most"
        emptyTitle="No bestsellers yet"
        emptyBody="New shop — most-ordered items will appear here after the first deliveries."
      />
    </div>
  );
}
