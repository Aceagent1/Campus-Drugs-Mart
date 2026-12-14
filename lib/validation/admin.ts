import { z } from "zod";
import { THEME_IDS } from "@/lib/domain/themes";

export function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

const productBaseSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    slug: z.string().regex(/^[a-z0-9-]+$/).optional(),
    categoryId: z.string().min(1),
    description: z.string().trim().max(500).optional().default(""),
    price: z.number().int().min(0),
    mrp: z.number().int().min(0),
    unit: z.string().trim().max(60).optional().default(""),
    inStock: z.boolean().optional().default(true),
    stockQty: z.number().int().min(0),
    isBestseller: z.boolean().optional().default(false),
    rxRequired: z.boolean().optional().default(false),
    imageUrl: z
      .string()
      .regex(
        /^(\/products\/[a-z0-9-]+\.(jpg|png|webp|svg)|https:\/\/[^\s"']+\.(jpg|jpeg|png|webp))$/i,
        "Image must be a local product file or an https image URL.",
      )
      .nullable()
      .optional(),
    tags: z.array(z.string().trim().min(1).max(40)).max(40).optional(),
  });

export const productInputSchema = productBaseSchema.refine((value) => value.price <= value.mrp, {
  message: "Selling price cannot be higher than MRP.",
  path: ["price"],
});

export const productPatchSchema = productBaseSchema
  .partial()
  .omit({ slug: true })
  .extend({
    // `.partial()` does not strip `.default()` in Zod, so a PATCH that omits
    // these fields would otherwise reset them (for example isBestseller to
    // false). Re-declare them as truly optional for partial updates.
    description: z.string().trim().max(500).optional(),
    unit: z.string().trim().max(60).optional(),
    inStock: z.boolean().optional(),
    isBestseller: z.boolean().optional(),
    rxRequired: z.boolean().optional(),
    archived: z.boolean().optional(),
  });

export const employeeInputSchema = z.object({
  name: z.string().trim().min(2).max(80),
  phone: z.string().trim().regex(/^[6-9]\d{9}$/, "Enter a 10-digit Indian mobile number."),
  whatsappNumber: z.string().trim().regex(/^\d{10,15}$/, "Enter a WhatsApp number with country code."),
  pin: z.string().regex(/^\d{6}$/, "PIN must be exactly 6 digits."),
});

export const employeePatchSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  active: z.boolean().optional(),
  whatsappNumber: z.string().trim().regex(/^\d{10,15}$/).optional(),
  pin: z.string().regex(/^\d{6}$/).optional(),
});

export const hostelPatchSchema = z.object({
  active: z.boolean().optional(),
  roomDeliveryEnabled: z.boolean().optional(),
  defaultHandoff: z.enum(["gate", "room"]).optional(),
  floors: z.number().int().min(1).max(12).optional(),
  roomMin: z.number().int().min(1).max(9999).optional(),
  roomMax: z.number().int().min(1).max(9999).optional(),
});

export const hostelInputSchema = z
  .object({
    id: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9-]{1,12}$/, "Use 1–12 letters, numbers or dashes for the short code."),
    name: z.string().trim().min(2).max(80),
    gender: z.enum(["boys", "girls"]),
    floors: z.number().int().min(1).max(12),
    roomMin: z.number().int().min(1).max(9999),
    roomMax: z.number().int().min(1).max(9999),
    roomDeliveryEnabled: z.boolean(),
    active: z.boolean().optional(),
  })
  .superRefine((value, ctx) => {
    if (value.roomMin > value.roomMax) {
      ctx.addIssue({
        code: "custom",
        path: ["roomMax"],
        message: "Minimum room cannot exceed maximum.",
      });
    }
  })
  .transform((value) => ({
    ...value,
    // A default of room only makes sense where room delivery is enabled.
    defaultHandoff: value.roomDeliveryEnabled ? ("room" as const) : ("gate" as const),
  }));

const storefrontCopySchema = z
  .object({
    heroTitle: z.string().trim().max(80).optional(),
    heroAccent: z.string().trim().max(80).optional(),
    heroSubtitle: z.string().trim().max(220).optional(),
    heroPrimaryCta: z.string().trim().max(32).optional(),
    heroSecondaryCta: z.string().trim().max(32).optional(),
    trustPaymentTitle: z.string().trim().max(40).optional(),
    trustPaymentHint: z.string().trim().max(40).optional(),
    trustDeliveryTitle: z.string().trim().max(40).optional(),
    trustDeliveryHint: z.string().trim().max(40).optional(),
    trustWindowTitle: z.string().trim().max(40).optional(),
    trustWindowHint: z.string().trim().max(40).optional(),
    categoriesTitle: z.string().trim().max(60).optional(),
    categoriesSubtitle: z.string().trim().max(120).optional(),
    recentlyViewedTitle: z.string().trim().max(60).optional(),
    dealsTitle: z.string().trim().max(60).optional(),
    bestsellersTitle: z.string().trim().max(60).optional(),
    supportTitle: z.string().trim().max(80).optional(),
    supportSubtitle: z.string().trim().max(220).optional(),
    footerNote: z.string().trim().max(220).optional(),
  })
  .partial();

export const settingsPatchSchema = z
  .object({
    shopName: z.string().trim().min(2).max(80).optional(),
    tagline: z.string().trim().max(120).optional(),
    address: z.string().trim().max(200).optional(),
    hoursLabel: z.string().trim().max(60).optional(),
    storefrontCopy: storefrontCopySchema.optional(),
    themeId: z
      .string()
      .refine((value) => THEME_IDS.includes(value), "Choose one of the built-in themes.")
      .optional(),
    /** curated home-hero products: 16–20 unique catalogue ids */
    heroProductIds: z
      .array(z.string().trim().min(1).max(120))
      .min(16, "Choose at least 16 products for the hero showcase.")
      .max(20, "Choose at most 20 products for the hero showcase.")
      .refine(
        (ids) => new Set(ids).size === ids.length,
        "Each product can only appear once in the hero showcase.",
      )
      .optional(),
    deliveryStartHour: z.number().int().min(0).max(23).optional(),
    deliveryEndHour: z.number().int().min(0).max(23).optional(),
    phone: z.string().trim().max(20).optional(),
    whatsapp: z.string().trim().max(20).optional(),
    pharmacistPhone: z.string().trim().max(20).optional(),
    /** Legal display values: blank is a valid owner choice (falls back to SHOP_* env). */
    legalName: z.string().trim().max(120).optional(),
    pharmacistName: z.string().trim().max(80).optional(),
    pharmacistRegistrationNumber: z.string().trim().max(40).optional(),
    pharmacistContact: z.string().trim().max(30).optional(),
    drugLicenceNumber: z.string().trim().max(40).optional(),
    drugLicenceNumber2: z.string().trim().max(40).optional(),
    fssaiNumber: z.string().trim().max(30).optional(),
    gstin: z.string().trim().max(20).optional(),
    shopsEstablishmentNumber: z.string().trim().max(40).optional(),
    grievanceOfficer: z.string().trim().max(80).optional(),
    grievancePhone: z.string().trim().max(30).optional(),
    grievanceEmail: z
      .string()
      .trim()
      .max(120)
      .refine(
        (value) => value === "" || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value),
        "Enter a valid email address, or leave it empty.",
      )
      .optional(),
    retentionPeriodLabel: z.string().trim().max(80).optional(),
    retentionPeriod: z.string().trim().max(80).optional(),
    supportNote: z.string().trim().max(200).optional(),
    /** flat delivery charge in paise (₹20 = 2000) */
    deliveryFee: z.number().int().min(0).max(100_000).optional(),
    codEnabled: z.boolean().optional(),
    /** require the 4-digit delivery code before completion; off by default */
    requireDeliveryOtp: z.boolean().optional(),
    /** require a delivery partner to accept a paid order; off by default */
    requireDeliveryAcceptance: z.boolean().optional(),
    /** block counter sales of GST-unverified items; absent = ON (D-038) */
    blockTaxUnverifiedSales: z.boolean().optional(),
    paymentNote: z.string().trim().max(200).optional(),
    orderingOpen: z.boolean().optional(),
    maintenanceMode: z.boolean().optional(),
    announcement: z.string().trim().max(300).optional(),
    /** Optional ISO datetime bounds for the announcement; ""/absent = open bound. */
    announcementStartAt: z
      .string()
      .trim()
      .max(40)
      .refine((value) => value === "" || !Number.isNaN(Date.parse(value)), "Enter a valid date and time, or leave it empty.")
      .optional(),
    announcementEndAt: z
      .string()
      .trim()
      .max(40)
      .refine((value) => value === "" || !Number.isNaN(Date.parse(value)), "Enter a valid date and time, or leave it empty.")
      .optional(),
    /** fastest delivery promise, in minutes */
    minEtaMinutes: z.number().int().min(1).max(240).optional(),
    etaOptions: z.array(z.number().int().min(1).max(240)).min(1).max(8).optional(),
    prescriptionSlaMinutes: z.number().int().min(1).max(240).optional(),
  })
  .superRefine((value, ctx) => {
    const start = value.announcementStartAt ? Date.parse(value.announcementStartAt) : NaN;
    const end = value.announcementEndAt ? Date.parse(value.announcementEndAt) : NaN;
    if (!Number.isNaN(start) && !Number.isNaN(end) && start > end) {
      ctx.addIssue({
        code: "custom",
        path: ["announcementEndAt"],
        message: "Announcement end must be after its start.",
      });
    }
    if (!value.etaOptions || value.minEtaMinutes === undefined) return;
    const minimum = value.minEtaMinutes;
    if (value.etaOptions.some((minutes) => minutes < minimum)) {
      ctx.addIssue({
        code: "custom",
        path: ["etaOptions"],
        message: `Every ETA option must be at least ${minimum} minutes.`,
      });
    }
  });

export const reviewSchema = z.object({
  status: z.enum(["approved", "rejected"]),
  notes: z.string().trim().max(300).optional(),
});

export const blockSchema = z.object({
  phone: z.string().trim().regex(/^[6-9]\d{9}$/, "Enter a 10-digit Indian mobile number."),
  blocked: z.boolean(),
  reason: z.string().trim().max(200).optional(),
});
