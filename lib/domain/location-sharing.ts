import type { OrderStatus } from "@/types";

/**
 * Live GPS is only useful while the employee is actually on the way to the
 * hostel. Preparation statuses must not offer or accept location sharing.
 */
export const SHAREABLE_LOCATION_STATUSES: readonly OrderStatus[] = [
  "out_for_delivery",
  "arrived",
];

export function canShareLiveLocation(status: OrderStatus): boolean {
  return SHAREABLE_LOCATION_STATUSES.includes(status);
}
