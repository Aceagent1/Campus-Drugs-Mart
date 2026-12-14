import { getRepositories } from "@/lib/adapters";
import { notifyOrderStatus } from "@/lib/notifications/web-push";
import type { Order } from "@/types";

/**
 * Confirms a freshly placed order when the owner has not required a delivery
 * partner to accept it first.
 *
 * Default behaviour: the order moves from "placed" to "accepted" immediately,
 * the ETA starts, and the delivery team only has to pack and deliver it. When
 * `requireDeliveryAcceptance` is on, the order waits in the unassigned queue
 * exactly as before.
 */
export async function confirmOrderIfNeeded(orderId: string): Promise<Order | null> {
  const repos = getRepositories();
  const [order, settings] = await Promise.all([repos.getOrderById(orderId), repos.getSettings()]);
  if (!order || order.status !== "placed" || settings.requireDeliveryAcceptance) return order;

  const minutes = Math.max(1, Math.round(Number(settings.minEtaMinutes) || 30));
  const now = new Date();
  const outcome = await repos.transitionOrder({
    orderId,
    from: "placed",
    to: "accepted",
    actor: "system",
    actorId: null,
    note: "Order confirmed automatically",
    patch: {
      etaMinutes: minutes,
      etaSetAt: now.toISOString(),
      etaDueAt: new Date(now.getTime() + minutes * 60_000).toISOString(),
    },
  });

  if (!outcome.ok) {
    // Another actor moved it first (or it vanished); return the current row.
    return repos.getOrderById(orderId);
  }
  void notifyOrderStatus(outcome.order).catch((error) =>
    console.error("[orders] auto-confirm alert failed", error),
  );
  return outcome.order;
}
