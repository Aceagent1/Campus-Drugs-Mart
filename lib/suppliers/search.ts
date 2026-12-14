/**
 * Supplier directory search. Case-insensitive over name, phone digits,
 * email and address; blank query returns the directory sorted by name.
 */

import type { Supplier } from "@/lib/inventory/types";

export function searchSuppliers(suppliers: Supplier[], query: string): Supplier[] {
  const q = query.trim().toLowerCase();
  const digits = q.replace(/\D/g, "");
  const sorted = [...suppliers].sort((a, b) => a.name.localeCompare(b.name));
  if (!q) return sorted;
  return sorted.filter((supplier) => {
    if (supplier.name.toLowerCase().includes(q)) return true;
    if (supplier.email?.toLowerCase().includes(q)) return true;
    if (supplier.address?.toLowerCase().includes(q)) return true;
    if (digits && supplier.phone?.replace(/\D/g, "").includes(digits)) return true;
    return false;
  });
}
