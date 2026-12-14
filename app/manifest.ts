import type { MetadataRoute } from "next";
import { getRepositories } from "@/lib/adapters";
import { getTheme } from "@/lib/domain/themes";

export const dynamic = "force-dynamic";

/**
 * The installable app identity follows the owner's live settings, so renaming
 * the shop or updating its tagline never leaves a stale manifest behind.
 */
export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const settings = await getRepositories().getSettings();
  // Follow the same theme the document renders, so the install splash and
  // browser chrome never flash white around the shipped dark storefront.
  const theme = getTheme(settings.themeId);
  const description =
    settings.tagline.trim() ||
    `Essentials delivered to every hostel. Flat delivery, live order tracking, ${settings.hoursLabel}.`;

  return {
    name: settings.shopName,
    short_name: settings.shopName.length > 12 ? settings.shopName.slice(0, 12) : settings.shopName,
    description,
    start_url: "/",
    display: "standalone",
    background_color: theme.colors.bg,
    theme_color: theme.colors.bg,
    orientation: "portrait",
    icons: [
      { src: "/brand/v4/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/brand/v4/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/brand/v4/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
