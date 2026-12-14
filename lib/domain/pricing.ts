import type { OrderItem, Product, Settings } from "@/types";

export interface CartLineInput {
  productId: string;
  qty: number;
}

export interface PricingIssue {
  productId: string;
  code: "unknown_product" | "unavailable" | "out_of_stock" | "bad_quantity" | "too_many_lines";
  message: string;
}

export interface PriceResult {
  lines: OrderItem[];
  subtotal: number;
  deliveryFee: number;
  total: number;
  issues: PricingIssue[];
}

export const MAX_QTY_PER_LINE = 20;
export const MAX_LINES = 40;

/**
 * Delivery is a flat charge per order, regardless of basket size.
 * Stored in paise (₹20 = 2000). Defaults to ₹20 when an old record has no fee.
 */
export const DEFAULT_DELIVERY_FEE_PAISE = 2000;

export function computeDeliveryFee(subtotalPaise: number, settings: Settings): number {
  if (subtotalPaise <= 0) return 0;
  const fee = Number(settings.deliveryFee);
  if (!Number.isFinite(fee) || fee < 0) return DEFAULT_DELIVERY_FEE_PAISE;
  return Math.round(fee);
}

/**
 * The single source of truth for money. Runs on the server only.
 * The client may show its own estimate, but only this result is ever charged.
 */
export function priceCart(
  input: CartLineInput[],
  products: Product[],
  settings: Settings,
): PriceResult {
  const issues: PricingIssue[] = [];
  const lines: OrderItem[] = [];
  const byId = new Map(products.map((p) => [p.id, p]));

  if (input.length === 0) {
    return {
      lines: [],
      subtotal: 0,
      deliveryFee: 0,
      total: 0,
      issues: [{ productId: "", code: "bad_quantity", message: "Your cart is empty." }],
    };
  }

  if (input.length > MAX_LINES) {
    return {
      lines: [],
      subtotal: 0,
      deliveryFee: 0,
      total: 0,
      issues: [
        {
          productId: "",
          code: "too_many_lines",
          message: `An order can contain at most ${MAX_LINES} different products.`,
        },
      ],
    };
  }

  // Merge duplicate lines and reject nonsense quantities.
  const merged = new Map<string, number>();
  for (const line of input) {
    if (!line || typeof line.productId !== "string" || line.productId.length === 0) {
      issues.push({ productId: "", code: "unknown_product", message: "Unknown product in cart." });
      continue;
    }
    if (!Number.isInteger(line.qty) || line.qty < 1 || line.qty > MAX_QTY_PER_LINE) {
      issues.push({
        productId: line.productId,
        code: "bad_quantity",
        message: `Quantity must be a whole number between 1 and ${MAX_QTY_PER_LINE}.`,
      });
      continue;
    }
    merged.set(line.productId, (merged.get(line.productId) ?? 0) + line.qty);
  }

  for (const [productId, qty] of merged) {
    const product = byId.get(productId);
    if (!product || product.archived) {
      issues.push({
        productId,
        code: "unknown_product",
        message: "A product in your cart is no longer available.",
      });
      continue;
    }
    if (!product.inStock || product.stockQty < qty) {
      issues.push({
        productId,
        code: "out_of_stock",
        message:
          product.stockQty <= 0
            ? `${product.name} is out of stock.`
            : `Only ${product.stockQty} × ${product.name} left in the shop.`,
      });
      continue;
    }
    if (qty > MAX_QTY_PER_LINE) {
      issues.push({
        productId,
        code: "bad_quantity",
        message: `You can order at most ${MAX_QTY_PER_LINE} × ${product.name}.`,
      });
      continue;
    }
    const lineTotal = product.price * qty;
    lines.push({
      productId: product.id,
      name: product.name,
      unit: product.unit,
      unitPrice: product.price,
      mrp: product.mrp,
      qty,
      lineTotal,
      rxRequired: product.rxRequired,
    });
  }

  const subtotal = lines.reduce((sum, line) => sum + line.lineTotal, 0);
  const deliveryFee = lines.length > 0 ? computeDeliveryFee(subtotal, settings) : 0;

  return { lines, subtotal, deliveryFee, total: subtotal + deliveryFee, issues };
}
