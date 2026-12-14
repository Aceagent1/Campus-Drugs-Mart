import type { Metadata } from "next";
import { LegalDocument } from "@/components/customer/legal-document";
import { getRepositories } from "@/lib/adapters";
import {
  getLegalDetailRows,
  getLegalHoursLabel,
  getPrivacySections,
  PRIVACY_SUMMARY,
} from "@/lib/domain/legal";
import { getShopLegalInfo } from "@/lib/domain/shop-details";

// See the note on the terms page: settings are runtime data for this shop.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Privacy policy",
  description:
    "What Campus Drugs Mart collects, why, who can see it, how long it stays, and how to ask for deletion.",
};

export default async function PrivacyPage() {
  const settings = await getRepositories().getSettings();
  const info = { ...getShopLegalInfo(settings), hoursLabel: settings.hoursLabel };

  return (
    <LegalDocument
      title="Privacy policy"
      lead="A plain-English look at what we keep, why we need it, who can see it, and how to ask us to delete it. No customer login, no analytics, no ad trackers."
      summary={PRIVACY_SUMMARY}
      sections={getPrivacySections(info)}
      details={getLegalDetailRows(info)}
      hoursLabel={getLegalHoursLabel(info)}
    />
  );
}
