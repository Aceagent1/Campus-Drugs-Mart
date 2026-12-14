import type { Metadata } from "next";
import { LegalDocument } from "@/components/customer/legal-document";
import { getRepositories } from "@/lib/adapters";
import {
  getLegalDetailRows,
  getLegalHoursLabel,
  getRefundSections,
  LEGAL_NO_REFUND_STATEMENT,
  REFUND_SUMMARY,
} from "@/lib/domain/legal";
import { getShopLegalInfo } from "@/lib/domain/shop-details";

// See the note on the terms page: settings are runtime data for this shop.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "No refund & no cancellation",
  description:
    "Why Campus Drugs Mart does not offer refunds or cancellations, and what to check at the door before paying cash.",
};

export default async function RefundCancellationPage() {
  const settings = await getRepositories().getSettings();
  const info = { ...getShopLegalInfo(settings), hoursLabel: settings.hoursLabel };

  return (
    <LegalDocument
      title="No refund & no cancellation"
      lead="We keep this simple: check your order at the door, pay only for what is right, and know exactly where you stand."
      notice={LEGAL_NO_REFUND_STATEMENT}
      summary={REFUND_SUMMARY}
      sections={getRefundSections(info)}
      details={getLegalDetailRows(info)}
      hoursLabel={getLegalHoursLabel(info)}
    />
  );
}
