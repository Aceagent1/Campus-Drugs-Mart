import type { Metadata } from "next";
import { AccountView } from "@/components/customer/account-view";
import { getRepositories } from "@/lib/adapters";
import type { Product } from "@/types";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "My account",
  robots: { index: false, follow: false },
};

/** A small, photo-ready set the account dashboard can show before history exists. */
function recommendedProducts(products: Product[]): Product[] {
  return products
    .filter(
      (product) =>
        !product.archived &&
        product.inStock &&
        product.stockQty > 0 &&
        Boolean(product.imageUrl),
    )
    .sort(
      (a, b) =>
        Number(b.isBestseller) - Number(a.isBestseller) ||
        (b.salesCount ?? 0) - (a.salesCount ?? 0),
    )
    .slice(0, 8);
}

export default async function AccountPage() {
  const repos = getRepositories();
  const [settings, products] = await Promise.all([repos.getSettings(), repos.listProducts()]);
  const supportPhone = settings.pharmacistPhone || settings.phone;

  return (
    <AccountView
      supportPhone={supportPhone}
      hoursLabel={settings.hoursLabel}
      deliveryFee={settings.deliveryFee}
      recommendedProducts={recommendedProducts(products)}
    />
  );
}
