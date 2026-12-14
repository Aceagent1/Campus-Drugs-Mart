/**
 * GET /inventory/products/export - CSV download of every counter item.
 *
 * The only new API route for the products admin screen; all writes still go
 * through the existing /api/counter/owner/items. Auth/flags/rate-limiting
 * reuse the counter plumbing (withCounter): 404 while COUNTER_ENABLED is
 * off, owner/manager only ("counter:reports", same gate as the bridge
 * status route), no-store. Rows are counter items joined with ledger
 * stock in one listStock() call; catalog extras (sourceProductId/image)
 * are included when the repository returns them at runtime.
 */

import { NextResponse } from "next/server";
import { withCounter } from "@/app/api/counter/_shared";
import { getCounterServices } from "@/lib/inventory/services";
import {
  buildProductsCsv,
  csvRowFromItem,
  productsCsvFileName,
} from "@/lib/products-admin/csv-export";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request): Promise<NextResponse> {
  return withCounter(
    request,
    "counter:reports",
    { bucket: "products-export", limit: 30 },
    async () => {
      const repo = getCounterServices().repo;
      const [items, stockLevels] = await Promise.all([
        repo.listItems({ activeOnly: false }),
        repo.listStock(),
      ]);
      const stockById = new Map(stockLevels.map((level) => [level.itemId, level]));
      const csv = buildProductsCsv(
        items.map((item) => csvRowFromItem(item, stockById.get(item.id) ?? null))
      );
      return new NextResponse(csv, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${productsCsvFileName()}"`,
          "Cache-Control": "no-store",
        },
      });
    }
  );
}
