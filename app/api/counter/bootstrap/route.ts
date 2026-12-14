import { NextResponse } from "next/server";
import { withCounter, counterJson } from "../_shared";
import { getCounterServices } from "@/lib/inventory/services";
import { enrollDevice } from "@/lib/security/counter/device";
import { createCashier } from "@/lib/security/counter/pin";
import { financialYearFor } from "@/lib/billing/invoice-number";

export const dynamic = "force-dynamic";

interface BootstrapBody {
  deviceName?: string;
  invoicePrefix?: string;
  cashierName?: string;
  cashierRole?: "manager" | "cashier";
  pin?: string;
}

/**
 * Owner-only first-time setup: enrols one device, creates one cashier and
 * reserves the device's first invoice block. Returns the device secret ONCE.
 */
export async function POST(request: Request): Promise<NextResponse> {
  return withCounter(
    request,
    "counter:device_enroll",
    // D-034: bootstrap returns a device secret once and creates the first
    // cashier PIN — owner-level, so a recent step-up is required.
    { bucket: "counter-bootstrap", limit: 10, requireSameOrigin: true, requireStepUp: true },
    async ({ body }) => {
      const input = await body<BootstrapBody>();
      const services = getCounterServices();

      const { device, secret } = await enrollDevice(services.devices, {
        name: input.deviceName ?? "Counter 1",
        invoicePrefix: input.invoicePrefix ?? "C1",
      });

      const cashier = await createCashier({
        name: input.cashierName ?? "Cashier 1",
        role: input.cashierRole === "manager" ? "manager" : "cashier",
        pin: input.pin ?? "",
      });
      await services.cashiers.save(cashier);

      const fy = financialYearFor(new Date()).label;
      const block = await services.repo.allocateInvoiceBlock(device.id, fy, 100, device.invoicePrefix);

      return counterJson(
        {
          device: { id: device.id, name: device.name, invoicePrefix: device.invoicePrefix },
          deviceSecret: secret,
          cashier: { id: cashier.id, name: cashier.name, role: cashier.role },
          invoiceBlock: { fy, startSeq: block.startSeq, endSeq: block.endSeq },
        },
        201
      );
    }
  );
}
