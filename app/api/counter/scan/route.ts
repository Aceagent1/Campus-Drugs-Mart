import { NextResponse } from "next/server";
import { withCounter, counterJson } from "../_shared";
import { getCounterServices } from "@/lib/inventory/services";

export const dynamic = "force-dynamic";

/** Barcode lookup for the counter scanner. */
export async function GET(request: Request): Promise<NextResponse> {
  return withCounter(request, "counter:bill", { bucket: "counter-scan", limit: 600 }, async () => {
    const code = new URL(request.url).searchParams.get("code")?.trim() ?? "";
    if (!code) {
      return counterJson({ error: "code is required.", code: "VALIDATION_ERROR" }, 400);
    }
    const services = getCounterServices();
    const item = await services.repo.getItemByBarcode(code);
    if (!item) return counterJson({ found: false, code });
    const stock = await services.repo.getStock(item.id);
    return counterJson({ found: true, item, stock });
  });
}
