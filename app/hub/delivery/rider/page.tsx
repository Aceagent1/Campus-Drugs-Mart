import type { Metadata } from "next";
import { RiderScreen } from "@/components/delivery/RiderScreen";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Delivery",
  robots: { index: false, follow: false },
};

/**
 * Rider-simple view over the existing staff APIs (see RiderScreen).
 * Auth is enforced by those APIs (requireAuth("staff")); the screen shows
 * a staff sign-in link when there is no staff session.
 */
export default function DeliveryPage() {
  return (
    <main>
      <RiderScreen />
    </main>
  );
}
