/**
 * GST math for MRP-inclusive retail billing (India).
 *
 * RULES (documented for the CA review):
 * - MRP is tax-inclusive. For one line:
 *     gross      = MRP × qty − line discount            (paise, integer)
 *     taxable    = round(gross × 10000 / (10000 + rateBps))
 *     tax        = gross − taxable
 *     CGST/SGST  = floor(tax / 2) and tax − CGST  (odd paise go to SGST)
 * - Intra-state supply only (CGST + SGST). No IGST in this build.
 * - A bill-level discount is allocated across lines by gross amount using the
 *   largest-remainder method (exact paise), then each line is recomputed.
 * - Line values are summed; the invoice total is rounded to the nearest rupee
 *   (half up) and the difference is stored as `roundOffPaise`.
 * - Nothing is ever recomputed from a rounded taxable value: tax = gross −
 *   taxable per line, so Σ(line totals) always equals the bill subtotal.
 */

import { assertPaise, allocateProportional, roundHalfUp, type Paise } from "./money";

export interface GstLineInput {
  /** Tax-inclusive unit price, paise. */
  mrpPaise: Paise;
  quantity: number;
  /** GST rate in basis points (500 = 5%). */
  gstRateBps: number;
  lineDiscountPaise?: Paise;
}

export interface GstLineResult {
  grossPaise: Paise;
  taxablePaise: Paise;
  cgstPaise: Paise;
  sgstPaise: Paise;
  taxPaise: Paise;
  lineTotalPaise: Paise;
}

export interface GstBillTotals {
  subtotalPaise: Paise;
  taxablePaise: Paise;
  cgstPaise: Paise;
  sgstPaise: Paise;
  totalTaxPaise: Paise;
  roundOffPaise: Paise;
  totalPaise: Paise;
}

export function assertGstRateBps(rateBps: number): number {
  if (!Number.isInteger(rateBps) || rateBps < 0 || rateBps > 2800) {
    throw new RangeError(`GST rate must be integer basis points 0..2800, got ${rateBps}`);
  }
  return rateBps;
}

export function assertQuantity(quantity: number): number {
  if (!Number.isInteger(quantity) || quantity <= 0 || quantity > 10_000) {
    throw new RangeError(`Quantity must be an integer 1..10000, got ${quantity}`);
  }
  return quantity;
}

export function computeGstLine(input: GstLineInput): GstLineResult {
  const { mrpPaise, quantity, gstRateBps } = input;
  assertPaise(mrpPaise, "mrpPaise");
  assertQuantity(quantity);
  assertGstRateBps(gstRateBps);
  const discount = input.lineDiscountPaise ?? 0;
  assertPaise(discount, "lineDiscountPaise");
  if (discount < 0) throw new RangeError("line discount cannot be negative");

  const gross = mrpPaise * quantity - discount;
  if (gross < 0) throw new RangeError("line discount exceeds line value");

  const taxable = roundHalfUp((gross * 10_000) / (10_000 + gstRateBps));
  const tax = gross - taxable;
  const cgst = Math.floor(tax / 2);
  const sgst = tax - cgst;

  return {
    grossPaise: gross,
    taxablePaise: taxable,
    cgstPaise: cgst,
    sgstPaise: sgst,
    taxPaise: tax,
    lineTotalPaise: gross,
  };
}

export interface GstBillLine extends GstLineInput {
  /** Weight used for bill-discount allocation; defaults to gross. */
  weightPaise?: Paise;
}

export interface GstBillResult {
  lines: GstLineResult[];
  /** Bill discount actually allocated per line. */
  allocatedDiscountPaise: Paise[];
  totals: GstBillTotals;
}

export function computeGstBill(lines: GstBillLine[], billDiscountPaise = 0): GstBillResult {
  assertPaise(billDiscountPaise, "billDiscountPaise");
  if (billDiscountPaise < 0) throw new RangeError("bill discount cannot be negative");

  const grosses = lines.map((line) => {
    assertPaise(line.mrpPaise, "mrpPaise");
    assertQuantity(line.quantity);
    const lineDiscount = line.lineDiscountPaise ?? 0;
    const gross = line.mrpPaise * line.quantity - lineDiscount;
    if (gross < 0) throw new RangeError("line discount exceeds line value");
    return gross;
  });

  const totalGross = grosses.reduce((sum, g) => sum + g, 0);
  if (billDiscountPaise > totalGross) {
    throw new RangeError("bill discount exceeds bill value");
  }

  const weights: number[] = lines.map((line, index) => line.weightPaise ?? grosses[index] ?? 0);
  const allocated =
    billDiscountPaise === 0 ? lines.map(() => 0) : allocateProportional(billDiscountPaise, weights);

  const results = lines.map((line, index) =>
    computeGstLine({
      mrpPaise: line.mrpPaise,
      quantity: line.quantity,
      gstRateBps: line.gstRateBps,
      lineDiscountPaise: (line.lineDiscountPaise ?? 0) + (allocated[index] ?? 0),
    })
  );

  const subtotal = results.reduce((sum, r) => sum + r.lineTotalPaise, 0);
  const taxable = results.reduce((sum, r) => sum + r.taxablePaise, 0);
  const cgst = results.reduce((sum, r) => sum + r.cgstPaise, 0);
  const sgst = results.reduce((sum, r) => sum + r.sgstPaise, 0);
  const exact = subtotal;
  const rounded = roundHalfUp(exact / 100) * 100;
  const roundOff = rounded - exact;

  return {
    lines: results,
    allocatedDiscountPaise: allocated,
    totals: {
      subtotalPaise: subtotal,
      taxablePaise: taxable,
      cgstPaise: cgst,
      sgstPaise: sgst,
      totalTaxPaise: cgst + sgst,
      roundOffPaise: roundOff,
      totalPaise: rounded,
    },
  };
}
