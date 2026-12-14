import type { Metadata } from "next";
import { SettingsScreen } from "@/components/team/settings/SettingsScreen";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Shop settings",
  robots: { index: false, follow: false },
};

/**
 * Owner-only shop settings (sibling of /team setup).
 *
 * This page is only the shell: the client screen reads/writes through the
 * existing owner APIs (GET/PATCH /api/admin/settings), which enforce the
 * admin session server-side, and shows a calm forbidden state otherwise.
 * The remembered-devices section uses /team/settings/devices, which
 * additionally needs COUNTER_ENABLED (withCounter returns 404 when the
 * counter service is off — the screen explains that instead of failing).
 */
export default function TeamSettingsPage() {
  return <SettingsScreen />;
}
