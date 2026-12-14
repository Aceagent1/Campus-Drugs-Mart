import type { MetadataRoute } from "next";
import { getRepositories } from "@/lib/adapters";

export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = (process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000").replace(/\/$/, "");
  const repos = getRepositories();
  const [products, categories] = await Promise.all([repos.listProducts(), repos.listCategories()]);
  const now = new Date();

  const pages: MetadataRoute.Sitemap = [
    { url: `${base}/`, lastModified: now, changeFrequency: "daily", priority: 1 },
    { url: `${base}/shop`, lastModified: now, changeFrequency: "daily", priority: 0.9 },
    { url: `${base}/offers`, lastModified: now, changeFrequency: "daily", priority: 0.8 },
    { url: `${base}/bestsellers`, lastModified: now, changeFrequency: "weekly", priority: 0.7 },
    { url: `${base}/download`, lastModified: now, changeFrequency: "monthly", priority: 0.5 },
    { url: `${base}/install`, lastModified: now, changeFrequency: "monthly", priority: 0.5 },
    { url: `${base}/refer`, lastModified: now, changeFrequency: "monthly", priority: 0.4 },
    { url: `${base}/terms`, lastModified: now, changeFrequency: "yearly", priority: 0.3 },
    { url: `${base}/privacy`, lastModified: now, changeFrequency: "yearly", priority: 0.3 },
    {
      url: `${base}/refund-cancellation`,
      lastModified: now,
      changeFrequency: "yearly",
      priority: 0.3,
    },
  ];

  const categoryPages: MetadataRoute.Sitemap = categories.map((category) => ({
    url: `${base}/category/${category.slug}`,
    lastModified: now,
    changeFrequency: "weekly",
    priority: 0.7,
  }));

  const productPages: MetadataRoute.Sitemap = products.map((product) => ({
    url: `${base}/product/${product.slug}`,
    lastModified: new Date(product.createdAt),
    changeFrequency: "weekly",
    priority: 0.6,
  }));

  return [...pages, ...categoryPages, ...productPages];
}
