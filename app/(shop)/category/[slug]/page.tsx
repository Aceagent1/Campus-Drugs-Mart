import { notFound } from "next/navigation";
import { getRepositories } from "@/lib/adapters";
import { CatalogueView } from "@/components/shop/catalogue-view";

export const dynamic = "force-dynamic";

export default async function CategoryPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const repos = getRepositories();
  const [products, categories] = await Promise.all([repos.listProducts(), repos.listCategories()]);
  const category = categories.find((item) => item.slug === slug);
  if (!category) notFound();

  return (
    <div className="flex flex-col gap-1">
      {/* Back affordance lives integrated in the catalogue header (H5). */}
      <CatalogueView
        products={products}
        categories={categories}
        initialCategoryId={category.id}
        title={category.name}
        subtitle={category.blurb}
      />
    </div>
  );
}
