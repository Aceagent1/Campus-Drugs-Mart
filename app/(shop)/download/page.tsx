import type { Metadata } from "next";
import { permanentRedirect } from "next/navigation";

export const metadata: Metadata = { title: "Get the app" };

export default function DownloadPage() {
  permanentRedirect("/install");
}
