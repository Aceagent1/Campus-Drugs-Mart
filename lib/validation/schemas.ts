import { z } from "zod";

export const phoneSchema = z
  .string()
  .trim()
  .regex(/^[6-9]\d{9}$/, "Enter a valid 10-digit Indian mobile number.");

export const cartLineSchema = z.object({
  productId: z.string().min(1).max(80),
  qty: z.number().int().min(1).max(20),
});

/**
 * The shared order shape. Room fields are kept nullable/optional so historical
 * orders (created before gate-only delivery) still parse when read.
 */
const orderFieldsSchema = z.object({
  customerName: z
    .string()
    .trim()
    .min(2, "Please enter your full name.")
    .max(60, "Name is too long."),
  customerPhone: phoneSchema,
  // Matches the admin hostel short-code limit (1–12 characters).
  hostelId: z.string().trim().min(1, "Choose your hostel.").max(12),
  handoff: z.enum(["gate", "room"]),
  floor: z.number().int().min(0).max(9).nullable().optional(),
  room: z
    .string()
    .trim()
    .regex(/^\d{3,4}$/, "Room number must be 3 or 4 digits.")
    .nullable()
    .optional(),
  items: z.array(cartLineSchema).min(1, "Your cart is empty.").max(40),
  paymentMode: z.literal("cod").default("cod"),
  prescriptionId: z.string().min(1).max(80).nullable().optional(),
  notes: z.string().trim().max(200).optional(),
  referralCode: z.string().trim().max(20).optional().nullable(),
});

type OrderFields = z.infer<typeof orderFieldsSchema>;

/** Legacy room details were required on older orders. */
function requireRoomDetails(value: OrderFields, ctx: z.RefinementCtx): void {
  if (value.floor === null || value.floor === undefined) {
    ctx.addIssue({ code: "custom", path: ["floor"], message: "Choose your floor." });
  }
  if (!value.room) {
    ctx.addIssue({ code: "custom", path: ["room"], message: "Enter your room number." });
  }
}

/**
 * Use this for reading historical order records. It still accepts a room
 * handoff, so old orders never fail to parse.
 */
export const legacyOrderSchema = orderFieldsSchema.superRefine((value, ctx) => {
  if (value.handoff === "room") requireRoomDetails(value, ctx);
});

/**
 * New orders are collected at the hostel gate only. The handoff issue always
 * blocks a room request; the legacy field checks above only keep older clients
 * pointed at the fields they would otherwise be missing.
 *
 * The explicit consent flag is required for new orders. It lives here rather
 * than on the shared order shape because historical orders were placed before
 * checkout consent existed and must still parse through `legacyOrderSchema`.
 */
export const createOrderSchema = orderFieldsSchema
  .extend({
    termsAccepted: z.literal(
      true,
      "Please tick the box to agree to the Terms, Privacy and No-refund policy.",
    ),
  })
  .superRefine((value, ctx) => {
    if (value.handoff !== "gate") {
      requireRoomDetails(value, ctx);
      ctx.addIssue({
        code: "custom",
        path: ["handoff"],
        message: "Orders are now collected at the hostel gate.",
      });
    }
  });

export type CreateOrderInput = z.infer<typeof createOrderSchema>;

export function fieldErrorsFromZod(error: z.ZodError): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.length > 0 ? issue.path.join(".") : "form";
    if (!fields[key]) fields[key] = issue.message;
  }
  return fields;
}

/**
 * Stable hash of the meaningful parts of a checkout request, used for
 * idempotency.
 *
 * `termsAccepted` is deliberately left out: it is always true on a valid new
 * order, and leaving it out keeps fingerprints written before consent existed
 * matching, so an in-flight retry still returns its original order.
 */
export function requestFingerprint(input: CreateOrderInput): string {
  const normalised = {
    customerName: input.customerName.trim(),
    customerPhone: input.customerPhone.trim(),
    hostelId: input.hostelId,
    handoff: input.handoff,
    // Kept for historical room orders so their fingerprints stay stable.
    floor: input.handoff === "room" ? (input.floor ?? null) : null,
    room: input.handoff === "room" ? (input.room ?? null) : null,
    paymentMode: input.paymentMode,
    prescriptionId: input.prescriptionId ?? null,
    referralCode: input.referralCode ?? null,
    items: [...input.items]
      .map((line) => `${line.productId}:${line.qty}`)
      .sort()
      .join("|"),
  };
  return JSON.stringify(normalised);
}
