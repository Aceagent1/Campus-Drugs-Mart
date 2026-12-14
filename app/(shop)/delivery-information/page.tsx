import type { Metadata } from "next";
import { LegalDocument } from "@/components/customer/legal-document";
import { getRepositories } from "@/lib/adapters";
import {
  DELIVERY_SUMMARY,
  getDeliverySections,
  getLegalDetailRows,
  getLegalHoursLabel,
} from "@/lib/domain/legal";
import { getShopLegalInfo } from "@/lib/domain/shop-details";

// See the note on the terms page: settings are runtime data for this shop.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Delivery information",
  description:
    "Where Campus Drugs Mart delivers, the delivery window, handover, cash payment and tracking.",
};

export default async function DeliveryInformationPage() {
  const settings = await getRepositories().getSettings();
  const info = { ...getShopLegalInfo(settings), hoursLabel: settings.hoursLabel };

  return (
    <LegalDocument
      title="Delivery information"
      lead="The practical bits: which hostels we deliver to, when, how handover and cash payment work, and how to follow your order."
      summary={DELIVERY_SUMMARY}
      sections={getDeliverySections(info)}
      details={getLegalDetailRows(info)}
      hoursLabel={getLegalHoursLabel(info)}
    />
  );
}
