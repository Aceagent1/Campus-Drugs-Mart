import type { Metadata } from "next";
import { getRepositories } from "@/lib/adapters";
import { PrivacySettings } from "@/components/customer/privacy-settings";
import { ShieldIcon } from "@/components/ui/icons";

export const metadata: Metadata = {
  title: "Settings and privacy",
  robots: { index: false, follow: true },
};

export default async function PrivacySettingsPage() {
  const settings = await getRepositories().getSettings();
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-3">
      <header className="flex items-start gap-2 px-1 pt-1 sm:gap-3">
        <div className="flex min-w-0 flex-col gap-1.5">
          <p className="flex items-center gap-1.5 text-[9px] font-semibold uppercase tracking-[0.18em] text-muted sm:text-[10px] sm:tracking-[0.2em]">
            <ShieldIcon size={12} /> Privacy & settings
          </p>
          <h1 className="font-display text-[1.7rem] font-bold leading-none tracking-[-0.04em] sm:text-4xl">
            Settings and privacy
          </h1>
          <p className="max-w-xl text-xs leading-relaxed text-muted sm:text-sm">
            Order alerts and what stays on this device.
          </p>
        </div>
      </header>

      <PrivacySettings shopPhone={settings.phone} shopWhatsapp={settings.whatsapp} />
    </div>
  );
}
