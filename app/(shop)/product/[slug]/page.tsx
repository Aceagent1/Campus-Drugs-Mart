import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getRepositories } from "@/lib/adapters";
import { BuyBox, type BuyBoxInfo } from "@/components/shop/buy-box";
import { ProductCardRail } from "@/components/customer/product-card";
import { MarkViewed } from "@/components/customer/mark-viewed";
import { Badge } from "@/components/ui/badge";
import { FavoriteButton } from "@/components/ui/favorite-button";
import { ProductImage } from "@/components/ui/product-image";
import { deliveryWindowLabel, resolveDeliveryWindow } from "@/lib/domain/delivery-window";
import { discountPercent, formatPaise } from "@/lib/money";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const products = await getRepositories().listProducts();
  return { title: products.find((p) => p.slug === slug)?.name ?? "Product" };
}

export default async function ProductPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const repos = getRepositories();
  const [products, categories, settings] = await Promise.all([
    repos.listProducts(),
    repos.listCategories(),
    repos.getSettings(),
  ]);
  const product = products.find((item) => item.slug === slug);
  if (!product) notFound();

  const category = categories.find((item) => item.id === product.categoryId);
  const off = discountPercent(product.price, product.mrp);
  const inStock = product.inStock && product.stockQty > 0;
  const buyBoxInfo: BuyBoxInfo = {
    deliveryWindowLabel: deliveryWindowLabel(resolveDeliveryWindow(settings)),
    deliveryFee: settings.deliveryFee,
    phone: settings.phone,
    codEnabled: settings.codEnabled,
  };
  const bySalesThenName = (a: typeof product, b: typeof product) =>
    (b.salesCount ?? 0) - (a.salesCount ?? 0) || a.name.localeCompare(b.name);
  const isAvailable = (item: typeof product) =>
    item.id !== product.id && !item.archived && item.inStock && item.stockQty > 0;
  const sameCategory = products
    .filter((item) => isAvailable(item) && item.categoryId === product.categoryId)
    .sort(bySalesThenName);
  const bestsellerFillers =
    sameCategory.length < 4
      ? products
          .filter(
            (item) =>
              isAvailable(item) && item.categoryId !== product.categoryId && item.isBestseller,
          )
          .sort(bySalesThenName)
      : [];
  const related = [...sameCategory, ...bestsellerFillers].slice(0, 8);

  return (
    <div className="flex flex-col gap-3 sm:gap-4">
      <MarkViewed product={product} />
      <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-[11px] text-muted sm:text-xs">
        <Link href="/" className="shrink-0 hover:text-text">Home</Link>
        <span aria-hidden="true">/</span>
        <Link href={category ? `/category/${category.slug}` : "/shop"} className="shrink-0 hover:text-text">{category?.name ?? "All products"}</Link>
        <span aria-hidden="true">/</span>
        <span className="truncate text-text">{product.name}</span>
      </nav>

      <section className="flex flex-col gap-3 sm:grid sm:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] sm:gap-4">
        {/* Mobile: compact thumbnail with the key facts beside it. Desktop: the photo column. */}
        <div className="flex items-start gap-3 sm:block">
          <div className="w-28 shrink-0 sm:w-full">
            <ProductImage product={product} className="w-full" eager blurBackdrop naturalOnMobile />
          </div>

          <div className="flex min-w-0 flex-1 flex-col gap-1 sm:hidden">
            <div className="flex items-start justify-between gap-2">
              <h1 className="line-clamp-3 font-display text-[17px] font-bold leading-tight tracking-tight">
                {product.name}
              </h1>
              <FavoriteButton
                productId={product.id}
                productName={product.name}
                className="h-9 w-9 shrink-0"
                size={17}
              />
            </div>
            <p className="text-[11px] text-muted">{product.unit}</p>
            <div className="flex flex-wrap items-baseline gap-1.5">
              <span className="font-mono text-lg font-bold leading-none">{formatPaise(product.price)}</span>
              {product.mrp > product.price ? (
                <span className="font-mono text-[11px] text-muted line-through">{formatPaise(product.mrp)}</span>
              ) : null}
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[9px] font-semibold uppercase tracking-wide">
              {off > 0 ? <span className="rounded bg-coral/15 px-1.5 py-0.5 text-coral">{off}% off</span> : null}
              {product.rxRequired ? <span className="rounded bg-pine px-1.5 py-0.5 text-cream">Rx</span> : null}
              <span
                className={
                  inStock
                    ? "rounded bg-mint/15 px-1.5 py-0.5 text-mint"
                    : "rounded bg-surface2 px-1.5 py-0.5 text-muted"
                }
              >
                {inStock ? "In stock" : "Out of stock"}
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-3">
          {/* Desktop summary keeps the original roomy layout. */}
          <div className="hidden sm:flex sm:flex-col sm:gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {off > 0 ? <Badge tone="coral">{off}% OFF</Badge> : null}
              {product.rxRequired ? <Badge tone="pine">Prescription required</Badge> : null}
              {product.isPlaceholder ? <Badge tone="neutral">Sample item</Badge> : null}
              <Badge tone={inStock ? "mint" : "neutral"}>
                {inStock ? "In stock" : "Out of stock"}
              </Badge>
            </div>

            <div className="flex items-start justify-between gap-3">
              <div>
                <h1 className="font-display text-xl font-bold leading-tight tracking-tight">{product.name}</h1>
                <p className="mt-1 text-xs text-muted">{product.unit}</p>
              </div>
              <FavoriteButton productId={product.id} productName={product.name} className="h-11 w-11 shrink-0" size={19} />
            </div>

            <div className="flex items-baseline gap-2">
              <span className="font-mono text-2xl font-bold">{formatPaise(product.price)}</span>
              {product.mrp > product.price ? (
                <span className="font-mono text-sm text-muted line-through">{formatPaise(product.mrp)}</span>
              ) : null}
            </div>
          </div>

          {product.description ? (
            <p className="text-[12.5px] leading-relaxed text-muted sm:text-[13px]">{product.description}</p>
          ) : null}

          <BuyBox product={product} info={buyBoxInfo} />
        </div>
      </section>

      {related.length > 0 ? (
        <section className="flex flex-col gap-2 sm:gap-2.5">
          <h2 className="min-w-0 truncate font-display text-sm font-bold sm:text-base">You may also like</h2>
          <ProductCardRail products={related} />
        </section>
      ) : null}
    </div>
  );
}
