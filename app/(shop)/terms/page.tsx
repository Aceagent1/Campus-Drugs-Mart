import type { Metadata } from "next";
import { LegalDocument } from "@/components/customer/legal-document";
import { getRepositories } from "@/lib/adapters";
import {
  getLegalDetailRows,
  getLegalHoursLabel,
  getLicenceStatusSection,
  getTermsSections,
  TERMS_SUMMARY,
} from "@/lib/domain/legal";
import { getShopLegalInfo } from "@/lib/domain/shop-details";

// Owner settings are read from the shared repository on each request so price,
// hours and contact changes appear immediately. A fully static export would
// freeze those settings at build time, so the current dynamic behaviour stays.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Terms of service",
  description:
    "How ordering, campus delivery, prescriptions and payments work at Campus Drugs Mart.",
};

export default async function TermsPage() {
  const settings = await getRepositories().getSettings();
  const info = { ...getShopLegalInfo(settings), hoursLabel: settings.hoursLabel };

  return (
    <LegalDocument
      title="Terms of service"
      lead="The practical bits: where we deliver, when, how payments work, and what we need from you for prescription medicines."
      summary={TERMS_SUMMARY}
      sections={[...getTermsSections(info), getLicenceStatusSection(info)]}
      details={getLegalDetailRows(info)}
      hoursLabel={getLegalHoursLabel(info)}
    />
  );
}
