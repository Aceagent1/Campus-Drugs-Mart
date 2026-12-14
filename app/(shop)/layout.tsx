import { getRepositories } from "@/lib/adapters";
import { FirstVisitNote } from "@/components/customer/first-visit-note";
import { ShopShell } from "@/components/shop/shop-shell";
import { HubPreviewBar } from "@/components/shop/hub-preview-bar";

export const dynamic = "force-dynamic";

export default async function ShopLayout({ children }: { children: React.ReactNode }) {
  const repos = getRepositories();
  const settings = await repos.getSettings();

  return (
    <>
      <HubPreviewBar />
      <ShopShell settings={settings}>
        {children}
      </ShopShell>
      {/*
        No analytics, advertising or third-party trackers are loaded today.
        Any future tracker must be gated behind an explicit opt-in consent
        banner before its first request, and documented in docs/PRIVACY-DATA.md.
      */}
      <FirstVisitNote />
    </>
  );
}
