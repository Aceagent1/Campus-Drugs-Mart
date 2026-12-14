import { deliveryWindowLabel, resolveDeliveryWindow } from "@/lib/domain/delivery-window";
import { formatPaise } from "@/lib/money";
import type { Settings, StorefrontCopy } from "@/types";

/** Shipped copy. Any missing owner override falls back to this exact text. */
export const DEFAULT_STOREFRONT_COPY: StorefrontCopy = {
  heroTitle: "Everything you need,",
  heroAccent: "under one roof.",
  heroSubtitle:
    "Snacks, skincare, daily essentials and wellness, delivered to your hostel through the night.",
  heroPrimaryCta: "Browse the shop",
  heroSecondaryCta: "Pharmacist",
  trustPaymentTitle: "At your hostel gate",
  trustPaymentHint: "pay at checkout",
  trustDeliveryTitle: "₹20 flat",
  trustDeliveryHint: "every hostel",
  trustWindowTitle: "8 PM – 6 AM",
  trustWindowHint: "ordering window",
  categoriesTitle: "Shop by category",
  categoriesSubtitle: "Six aisles, one shop",
  recentlyViewedTitle: "Recently viewed",
  dealsTitle: "Deals of the Day",
  bestsellersTitle: "Best Sellers",
  supportTitle: "Talk to our pharmacist",
  supportSubtitle: "Not sure what you need? Give us a call — no charge, no appointment.",
  footerNote: "Flat ₹20 delivery to every hostel. Order window: 8:00 PM – 6:00 AM.",
};

/**
 * Merge the owner's partial overrides over the shipped copy.
 *
 * The delivery-fee and delivery-window trust tiles are derived from Settings
 * whenever the owner has not typed something intentionally different from the
 * shipped defaults, so the storefront can never contradict the live fee or
 * window. A customised tile (different wording from the default) is kept as-is.
 */
export function resolveStorefrontCopy(
  settings: Pick<Settings, "storefrontCopy" | "deliveryFee" | "deliveryStartHour" | "deliveryEndHour">,
): StorefrontCopy {
  const overrides = settings.storefrontCopy ?? {};
  const copy: StorefrontCopy = { ...DEFAULT_STOREFRONT_COPY, ...overrides };

  const deliveryTitle = overrides.trustDeliveryTitle?.trim();
  if (
    (!deliveryTitle || deliveryTitle === DEFAULT_STOREFRONT_COPY.trustDeliveryTitle) &&
    typeof settings.deliveryFee === "number" &&
    Number.isFinite(settings.deliveryFee)
  ) {
    copy.trustDeliveryTitle = `${formatPaise(settings.deliveryFee)} flat`;
  }

  const windowTitle = overrides.trustWindowTitle?.trim();
  if (!windowTitle || windowTitle === DEFAULT_STOREFRONT_COPY.trustWindowTitle) {
    // deliveryWindowLabel gives clock times ("8:00 PM – 6:00 AM"); the tile
    // drops the zero minutes so the shipped default stays "8 PM – 6 AM".
    copy.trustWindowTitle = deliveryWindowLabel(resolveDeliveryWindow(settings)).replace(/:00 /g, " ");
  }

  return copy;
}
