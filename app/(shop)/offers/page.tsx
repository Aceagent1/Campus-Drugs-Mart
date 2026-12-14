import { getRepositories } from "@/lib/adapters";
import { CatalogueView } from "@/components/shop/catalogue-view";
import { BackButton } from "@/components/ui/back-button";

export const dynamic = "force-dynamic";

export default async function OffersPage() {
  const repos = getRepositories();
  const [products, categories] = await Promise.all([repos.listProducts(), repos.listCategories()]);
  return (
    <div className="flex flex-col gap-1">
      <BackButton href="/" variant="compact" className="self-start" />
      <CatalogueView
        products={products}
        categories={categories}
        onlyOffers
        title="Offers"
        subtitle="Every discounted item, highest savings first"
        emptyTitle="No offers right now"
        emptyBody="When the shop lowers a price, deals will show up here."
      />
    </div>
  );
}
