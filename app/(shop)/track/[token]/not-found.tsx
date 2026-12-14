import Link from "next/link";
import { getRepositories } from "@/lib/adapters";
import { ErrorState } from "@/components/ui/states";

export default async function TrackNotFound() {
  const settings = await getRepositories().getSettings();

  return (
    <div className="mx-auto flex max-w-lg flex-col gap-4 pt-8">
      <ErrorState
        title="Order not found"
        body="This tracking link is not valid, or the order no longer exists. Check the link from your order history, or call the shop."
      />
      <div className="flex flex-wrap gap-3 text-sm">
        <Link href="/orders" className="text-accent underline">
          Go to my orders
        </Link>
        <a href={`tel:${settings.phone}`} className="text-accent underline">
          Call the shop
        </a>
      </div>
    </div>
  );
}
