import { NextResponse } from "next/server";
import { withCounter, counterJson, NO_STORE } from "../../_shared";
import { getCounterServices } from "@/lib/inventory/services";
import { flags } from "@/lib/inventory/flags";
import { InventoryError } from "@/lib/inventory/types";
import {
  assertMedicineModuleEnabled,
  classifyBatchesByExpiry,
  validateBatchInput,
} from "@/lib/inventory/medicine";
import { buildMedicineRegister, medicineRegisterCsv } from "@/lib/inventory/medicine-register";

export const dynamic = "force-dynamic";

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

interface ReceiveBatchBody {
  itemId?: string;
  barcode?: string;
  batchNo?: string;
  expiryDate?: string;
  quantity?: number;
  costPaise?: number;
  supplierId?: string | null;
  allowExpired?: boolean;
}

/** The medicine surface does not exist while MEDICINE_MODULE is off. */
function medicineDisabled(): NextResponse {
  return counterJson({ error: "Not found.", code: "NOT_FOUND" }, 404);
}

/**
 * GET /api/counter/owner/batches
 *  - default: batch list with item names and expiry status (permission
 *    counter:stock_adjust)
 *  - ?register=1&from=YYYY-MM-DD&to=YYYY-MM-DD: Schedule H/H1 register CSV
 *    (permission counter:reports)
 */
export async function GET(request: Request): Promise<NextResponse> {
  if (!flags.medicineModule) return medicineDisabled();
  const params = new URL(request.url).searchParams;
  const wantsRegister = params.get("register") === "1";

  return withCounter(
    request,
    wantsRegister ? "counter:reports" : "counter:stock_adjust",
    // D-034: the register CSV is a download/export — step-up gated; the
    // plain batch list read is not.
    { bucket: "owner-batches", limit: 120, requireStepUp: wantsRegister },
    async () => {
      assertMedicineModuleEnabled();
      const services = getCounterServices();

      if (wantsRegister) {
        const from = params.get("from") ?? undefined;
        const to = params.get("to") ?? undefined;
        for (const [label, value] of [["from", from], ["to", to]] as const) {
          if (value && !DATE_ONLY.test(value)) {
            throw new InventoryError("VALIDATION_ERROR", 400, `${label} must be YYYY-MM-DD.`);
          }
        }

        const [sales, items, batches] = await Promise.all([
          services.repo.listSales(),
          services.repo.listItems(),
          services.repo.listBatches(),
        ]);

        let csv: string;
        try {
          csv = medicineRegisterCsv(buildMedicineRegister({ sales, items, batches, from, to }));
        } catch (err) {
          if (err instanceof RangeError) {
            throw new InventoryError("VALIDATION_ERROR", 400, err.message);
          }
          throw err;
        }
        const range = `${from ?? "all"}_${to ?? "all"}`;
        return new NextResponse(csv, {
          status: 200,
          headers: {
            ...NO_STORE,
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition": `attachment; filename="schedule-h-register-${range}.csv"`,
          },
        });
      }

      const itemId = params.get("itemId") ?? undefined;
      const [batches, items] = await Promise.all([
        services.repo.listBatches(itemId),
        services.repo.listItems(),
      ]);
      const itemNames = new Map(items.map((item) => [item.id, item.name] as const));
      const expiry = classifyBatchesByExpiry(batches, { itemNames });
      return counterJson({ expiry });
    }
  );
}

/**
 * POST /api/counter/owner/batches – receive one medicine batch.
 * Body: itemId or barcode, batchNo, expiryDate (YYYY-MM-DD), quantity,
 * costPaise, supplierId, allowExpired. The repository posts the matching
 * goods_received ledger movement together with the batch (append-only).
 */
export async function POST(request: Request): Promise<NextResponse> {
  if (!flags.medicineModule) return medicineDisabled();

  return withCounter(
    request,
    "counter:stock_adjust",
    { bucket: "owner-batches-write", limit: 60, requireSameOrigin: true },
    async ({ actor, body }) => {
      assertMedicineModuleEnabled();
      const input = await body<ReceiveBatchBody>();
      const services = getCounterServices();

      const item = input.itemId
        ? await services.repo.getItem(input.itemId)
        : input.barcode
          ? await services.repo.getItemByBarcode(input.barcode)
          : null;
      if (!item) {
        throw new InventoryError("ITEM_NOT_FOUND", 404, "Item not found for that id/barcode.");
      }

      const validated = validateBatchInput(
        {
          batchNo: input.batchNo ?? "",
          expiryDate: input.expiryDate ?? "",
          quantity: input.quantity ?? 0,
          costPaise: input.costPaise,
        },
        { allowExpired: input.allowExpired === true }
      );

      const batch = await services.repo.receiveBatch({
        itemId: item.id,
        batchNo: validated.batchNo,
        expiryDate: validated.expiryDate,
        quantity: validated.quantity,
        costPaise: validated.costPaise ?? item.costPaise,
        supplierId: input.supplierId ?? null,
        actorId: actor.actorId,
      });
      return counterJson({ batch, item: { id: item.id, name: item.name } }, 201);
    }
  );
}
