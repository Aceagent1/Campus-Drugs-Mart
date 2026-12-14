import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { InstallAction, InstallSteps } from "@/components/pwa/install-button";
import { DownloadIcon, ShareIcon } from "@/components/ui/icons";

export const metadata: Metadata = { title: "Get the app" };

function PhoneMock() {
  return (
    <div
      aria-hidden="true"
      className="mx-auto w-[220px] rounded-[2rem] border border-line bg-surface2 p-2"
    >
      <div className="rounded-[1.6rem] border border-line/70 bg-surface px-3 pb-4 pt-3 text-left">
        <div className="mx-auto h-1.5 w-10 rounded-full bg-line" />
        <div className="mt-3 flex items-center gap-2">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-accent/15 text-accent">
            <ShareIcon size={15} />
          </span>
          <span className="min-w-0">
            <span className="block h-2 w-24 rounded-full bg-text/20" />
            <span className="mt-1.5 block h-2 w-16 rounded-full bg-text/10" />
          </span>
        </div>

        <div className="mt-3 rounded-xl bg-surface2 px-3 py-2 text-[10px] font-medium text-muted">
          campus-drugs-mart
        </div>

        <div className="mt-3 flex flex-col gap-2">
          <div className="flex items-center gap-2 rounded-xl border border-line/70 px-2.5 py-2">
            <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-accent/15 text-accent">
              <ShareIcon size={14} />
            </span>
            <span className="text-[11px] font-semibold text-text">Tap Share</span>
          </div>

          <div className="flex justify-center text-[10px] font-bold text-accent">↓</div>

          <div className="flex items-center gap-2 rounded-xl border border-accent/40 bg-accent/10 px-2.5 py-2">
            <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-accent text-accent-text">
              <DownloadIcon size={14} />
            </span>
            <span className="text-[11px] font-semibold text-text">Add to Home Screen</span>
          </div>

          <div className="flex justify-center text-[10px] font-bold text-accent">↓</div>

          <div className="flex items-center gap-2 rounded-xl border border-line/70 px-2.5 py-2">
            <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-accent/15 text-[10px] font-bold text-accent">
              ✓
            </span>
            <span className="text-[11px] font-semibold text-text">App on your home screen</span>
          </div>
        </div>
      </div>
      <p className="px-1 pb-1 pt-2 text-center text-[10px] leading-relaxed text-muted">
        Share → Add to Home Screen (iPhone) · Install app (Android/Chrome)
      </p>
    </div>
  );
}

export default function InstallPage() {
  const configured = process.env.APP_DOWNLOAD_URL?.trim() ?? "";
  const downloadUrl = /^https?:\/\//i.test(configured) ? configured : null;

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col items-center gap-5 py-6 text-center">
      <Image
        src="/brand/v4/logo-master.png"
        alt="Campus Drugs Mart"
        width={112}
        height={112}
        sizes="(min-width: 640px) 112px, 80px"
        className="h-20 w-20 rounded-xl object-contain sm:h-28 sm:w-28"
      />

      <div className="max-w-sm">
        <h1 className="font-display text-2xl font-bold tracking-tight">Get the app</h1>
        <p className="mt-1 text-sm text-muted">
          Works like an app on your phone. At your hostel gate.
        </p>
      </div>

      <div className="grid w-full items-start gap-6 sm:grid-cols-[minmax(0,1fr)_220px]">
        <div className="flex min-w-0 flex-col items-center gap-5">
          <InstallAction downloadUrl={downloadUrl} />

          {/* On a phone the QR would point at the phone itself, so hide it there. */}
          <div className="pointer-coarse:hidden rounded-2xl border border-line bg-surface p-4">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/api/qr"
              alt="QR code to open the app"
              width={256}
              height={256}
              className="mx-auto h-56 w-56 max-w-full sm:h-64 sm:w-64"
            />
            <p className="mt-2 text-xs text-muted">Scan with your phone camera</p>
          </div>

          <InstallSteps />
        </div>

        <PhoneMock />
      </div>

      <p className="max-w-md text-xs leading-relaxed text-muted">
        This is an installable web app (PWA). It runs from the browser and updates itself; this
        deployment does not ship a separate APK.
      </p>

      <Link href="/shop" className="text-sm font-semibold text-accent underline">
        Back to the shop
      </Link>
    </div>
  );
}
