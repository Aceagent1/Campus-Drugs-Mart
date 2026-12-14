/**
 * Returns and credit notes. A sale is never edited: a return posts a credit
 * note plus a "return" stock movement (rule 7). Quantities returned per line
 * can never exceed what was sold on the original invoice.
 */

import { computeGstLine, type GstLineResult } from "./gst";
import { assertPaise, type Paise } from "./money";

export interface SoldLine {
  itemId: string;
  quantity: number;
  unitPricePaise: Paise;
  gstRateBps: number;
  /** Discount given on the sold line, paise. */
  discountPaise?: Paise;
}

export interface ReturnLineRequest {
  itemId: string;
  quantity: number;
}

export interface CreditNoteLine {
  itemId: string;
  quantity: number;
  amountPaise: Paise;
  gst: GstLineResult;
}

export interface CreditNoteDraft {
  lines: CreditNoteLine[];
  amountPaise: Paise;
  taxablePaise: Paise;
  cgstPaise: Paise;
  sgstPaise: Paise;
}

export function buildCreditNote(
  soldLines: SoldLine[],
  returns: ReturnLineRequest[]
): CreditNoteDraft {
  const soldByItem = new Map<string, SoldLine[]>();
  for (const line of soldLines) {
    const list = soldByItem.get(line.itemId) ?? [];
    list.push(line);
    soldByItem.set(line.itemId, list);
  }

  const requested = new Map<string, number>();
  for (const ret of returns) {
    if (!Number.isInteger(ret.quantity) || ret.quantity <= 0) {
      throw new RangeError(`Return quantity must be a positive integer for ${ret.itemId}`);
    }
    const next = (requested.get(ret.itemId) ?? 0) + ret.quantity;
    requested.set(ret.itemId, next);
  }

  const lines: CreditNoteLine[] = [];
  for (const [itemId, quantity] of requested) {
    const sold = soldByItem.get(itemId);
    if (!sold) throw new RangeError(`Item ${itemId} was not sold on this invoice`);
    const soldQty = sold.reduce((sum, line) => sum + line.quantity, 0);
    if (quantity > soldQty) {
      throw new RangeError(`Cannot return ${quantity} of ${itemId}: only ${soldQty} sold`);
    }

    let remaining = quantity;
    for (const line of sold) {
      if (remaining <= 0) break;
      const take = Math.min(remaining, line.quantity);
      const perUnitDiscount = Math.floor((line.discountPaise ?? 0) / line.quantity);
      const gst = computeGstLine({
        mrpPaise: line.unitPricePaise,
        quantity: take,
        gstRateBps: line.gstRateBps,
        lineDiscountPaise: perUnitDiscount * take,
      });
      lines.push({ itemId, quantity: take, amountPaise: gst.lineTotalPaise, gst });
      remaining -= take;
    }
  }

  assertPaise(lines.reduce((sum, line) => sum + line.amountPaise, 0), "credit total");
  return {
    lines,
    amountPaise: lines.reduce((sum, line) => sum + line.amountPaise, 0),
    taxablePaise: lines.reduce((sum, line) => sum + line.gst.taxablePaise, 0),
    cgstPaise: lines.reduce((sum, line) => sum + line.gst.cgstPaise, 0),
    sgstPaise: lines.reduce((sum, line) => sum + line.gst.sgstPaise, 0),
  };
}
