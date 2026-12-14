/**
 * Audit-log search over `InventoryRepository.listAudit()` entries.
 *
 * Filters combine with AND. `actorId` / `entityType` are exact matches,
 * `action` is a case-insensitive exact match (e.g. "sale_completed" finds
 * "SALE_COMPLETED"), and `from` / `to` are inclusive IST calendar dates using
 * the same fixed +05:30 business-day boundaries as every other report.
 * Input order is preserved (the repository returns newest first).
 */

import type { CounterAuditEntry } from "@/lib/inventory/types";
import { inIstRange, type IstDateRange } from "./ist";

export interface AuditSearchFilter extends IstDateRange {
  actorId?: string;
  /** Case-insensitive exact action match. */
  action?: string;
  entityType?: string;
}

/** Filter audit entries by actor, action, entity type and IST date range. */
export function searchAudit(
  entries: readonly CounterAuditEntry[],
  filter: AuditSearchFilter = {}
): CounterAuditEntry[] {
  const action = filter.action?.toUpperCase();
  return entries.filter((entry) => {
    if (filter.actorId && entry.actorId !== filter.actorId) return false;
    if (action && entry.action.toUpperCase() !== action) return false;
    if (filter.entityType && entry.entityType !== filter.entityType) return false;
    return inIstRange(entry.createdAt, { from: filter.from, to: filter.to });
  });
}
