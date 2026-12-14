import type { Metadata } from "next";
import { LegalDocument } from "@/components/customer/legal-document";
import { getRepositories } from "@/lib/adapters";
import {
  getLegalDetailRows,
  getLegalHoursLabel,
  getPrescriptionSections,
  PRESCRIPTION_SUMMARY,
} from "@/lib/domain/legal";
import { getShopLegalInfo } from "@/lib/domain/shop-details";

// See the note on the terms page: settings are runtime data for this shop.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Prescription uploads",
  description:
    "When you need to upload a prescription, what files are accepted, how the pharmacist check works, and who can see your prescription.",
};

export default async function PrescriptionPage() {
  const settings = await getRepositories().getSettings();
  const info = { ...getShopLegalInfo(settings), hoursLabel: settings.hoursLabel };

  return (
    <LegalDocument
      title="Prescription uploads"
      lead="When checkout needs a prescription, what to upload, how the pharmacist check works, and what happens if a prescription is rejected."
      summary={PRESCRIPTION_SUMMARY}
      sections={getPrescriptionSections(info)}
      details={getLegalDetailRows(info)}
      hoursLabel={getLegalHoursLabel(info)}
    />
  );
}
