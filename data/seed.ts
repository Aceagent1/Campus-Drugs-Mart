/**
 * Seed data for mock mode.
 *
 * Products come only from the owner's submitted price list (data/pdf-products.json).
 * No sample/placeholder products are generated. Product photos are mapped in data/product-images.json.
 *
 * No Schedule X or habit-forming medicines are included. Prescription medicines
 * require an upload + pharmacist approval before the order is accepted.
 */
import { hashPassword, hashPin } from "@/lib/auth/credentials";
import { hashRecoveryCode, normaliseRecoveryCode } from "@/lib/auth/recovery";
import { sealTotpSecret } from "@/lib/security/crypto";
import { tagsForProduct } from "@/lib/search";
import { DEFAULT_THEME_ID } from "@/lib/domain/themes";
import { DEFAULT_STOREFRONT_COPY } from "@/lib/domain/storefront-copy";
import imageMap from "./product-images.json";
import pdfProducts from "./pdf-products.json";
import type {
  AdminChallenge,
  AdminSession,
  AdminUser,
  AuditLog,
  BlockedPhone,
  Category,
  Employee,
  Hostel,
  IdempotencyRecord,
  NotificationLog,
  Order,
  OrderEvent,
  Prescription,
  Product,
  PushSubscriptionRecord,
  Referral,
  ReferralUse,
  Settings,
  Shift,
} from "@/types";

export interface MockDb {
  version: number;
  categories: Category[];
  products: Product[];
  hostels: Hostel[];
  settings: Settings;
  orders: Order[];
  orderEvents: OrderEvent[];
  notificationLogs: NotificationLog[];
  referrals: Referral[];
  referralUses: ReferralUse[];
  pushSubscriptions: PushSubscriptionRecord[];
  blockedPhones: BlockedPhone[];
  prescriptions: Prescription[];
  employees: Employee[];
  adminUsers: AdminUser[];
  adminChallenges: AdminChallenge[];
  adminSessions: AdminSession[];
  shifts: Shift[];
  auditLogs: AuditLog[];
  idempotency: IdempotencyRecord[];
  rateLimits: Record<string, { count: number; resetAt: number }>;
  lastRetentionRun?: string;
  orderSeq: number;
}

const BASE = Date.UTC(2026, 10, 1, 6, 0, 0);

const CATEGORY_DEFS: { slug: string; name: string; blurb: string }[] = [
  { slug: "medicines-otc", name: "Medicines", blurb: "Everyday relief, no prescription needed" },
  { slug: "health-wellness", name: "Health & Wellness", blurb: "Vitamins, recovery, daily strength" },
  { slug: "skincare", name: "Skincare", blurb: "Sun, spots and simple routines" },
  { slug: "personal-care", name: "Personal Care", blurb: "Hygiene, hair and grooming" },
  { slug: "snacks-drinks", name: "Snacks & Drinks", blurb: "Late-night fuel for hostel life" },
  { slug: "daily-needs", name: "Daily Needs", blurb: "Stationery, cleaning, small stuff" },
];

type Seed = [
  name: string,
  categorySlug: string,
  pricePaise: number,
  mrpPaise: number,
  unit: string,
  description: string,
  opts?: { rx?: boolean; best?: boolean; out?: boolean; stock?: number; placeholder?: boolean; slug?: string },
];

/**
 * The shop owner's price list supplies the selling price. We never invent an
 * MRP or a discount: the MRP is only set by the owner (or by real supplier data),
 * so the Offers page shows genuine savings only.
 */

const PDF_SEEDS: Seed[] = pdfProducts.map((item) => [
  item.name,
  item.categorySlug,
  item.price * 100,
  // No invented MRP: an offer exists only when the owner records a real one.
  item.price * 100,
  item.size,
  `${item.group} item. ${item.size}. Price as listed by the shop owner.`,
  { placeholder: false, stock: 30, slug: item.slug },
]);

const ALL_SEEDS = [...PDF_SEEDS];

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

export { hashRecoveryCode, normaliseRecoveryCode } from "@/lib/auth/recovery";

/**
 * Curated hero default: round-robin across categories so the home hero shows a
 * varied mix instead of a single aisle. Only sellable, non-archived products
 * are eligible, and the result keeps the catalogue's order inside each group.
 */
export function pickDefaultHeroProductIds(products: Product[], limit = 20): string[] {
  const buckets = new Map<string, Product[]>();
  for (const product of products) {
    if (product.archived || !product.inStock || product.stockQty <= 0) continue;
    const bucket = buckets.get(product.categoryId);
    if (bucket) bucket.push(product);
    else buckets.set(product.categoryId, [product]);
  }

  const groups = [...buckets.values()].map((items) => ({ items, cursor: 0 }));
  const picked: string[] = [];
  let added = true;
  while (picked.length < limit && added) {
    added = false;
    for (const group of groups) {
      if (picked.length >= limit) break;
      const next = group.items[group.cursor];
      if (!next) continue;
      group.cursor += 1;
      picked.push(next.id);
      added = true;
    }
  }
  return picked;
}

export function createSeedDb(): MockDb {
  // Never ship known credentials in production. Local development keeps the
  // documented demo values; a production first boot must supply its own.
  const isProduction = process.env.NODE_ENV === "production";
  // `npm run admin:setup` initialises an empty shop and creates the owner
  // itself. The app never sets this flag, so normal first boot is unchanged.
  // Deployment uploads: when ADMIN_SETUP_CODE is set, the owner creates the
  // first admin once through /hub/admin/setup instead (see README.txt), so
  // an empty admin list is the correct seed in that mode too.
  const setupMode =
    process.env.ADMIN_SETUP_MODE === "1" || Boolean(process.env.ADMIN_SETUP_CODE?.trim());
  const adminPhone = process.env.ADMIN_PHONE?.trim() || (isProduction ? "" : "8485828689");
  const adminPassword = process.env.ADMIN_INITIAL_PASSWORD || (isProduction ? "" : "CampusMart#2026");
  // Demo staff accounts are a local-development convenience only. In
  // production the owner creates staff accounts from the admin dashboard, so
  // STAFF_PIN_1/STAFF_PIN_2 are deliberately ignored there.
  const staffPin1 = isProduction ? "" : process.env.STAFF_PIN_1 || "246810";
  const staffPin2 = isProduction ? "" : process.env.STAFF_PIN_2 || "135790";
  // Never invent recovery codes. A production first boot must supply at least
  // one so a lost authenticator cannot lock the owner out permanently.
  const recoveryCodeHashes = setupMode
    ? []
    : [
        ...new Set(
          (process.env.ADMIN_RECOVERY_CODES ?? "")
            .split(",")
            .map(normaliseRecoveryCode)
            .filter(Boolean)
            .map(hashRecoveryCode),
        ),
      ];
  if (!setupMode && (!adminPhone || !adminPassword)) {
    throw new Error(
      "Refusing to seed production with demo credentials. Set ADMIN_PHONE and ADMIN_INITIAL_PASSWORD before the first boot, or run `npm run admin:setup` first.",
    );
  }
  if (isProduction && !setupMode && recoveryCodeHashes.length === 0) {
    throw new Error(
      "Refusing to seed production without recovery codes. Set ADMIN_RECOVERY_CODES before the first boot.",
    );
  }

  const categories: Category[] = CATEGORY_DEFS.map((c, index) => ({
    id: `cat_${c.slug}`,
    slug: c.slug,
    name: c.name,
    blurb: c.blurb,
    sortOrder: index,
    active: true,
  }));
  const catBySlug = new Map(categories.map((c) => [c.slug, c]));

  const products: Product[] = ALL_SEEDS.map((seed, index) => {
    const [name, categorySlug, price, mrp, unit, description, opts] = seed;
    const category = catBySlug.get(categorySlug);
    if (!category) throw new Error(`Unknown category in seed: ${categorySlug}`);
    const slug = opts?.slug ?? slugify(name);
    const images = imageMap as Record<string, string>;
    return {
      id: `prd_${slug}`,
      slug,
      name,
      categoryId: category.id,
      description,
      price,
      mrp,
      imageUrl: images[slug] ?? null,
      imageFit: "contain",
      imagePosition: "center",
      tags: tagsForProduct(name, categorySlug),
      unit,
      inStock: !opts?.out,
      stockQty: opts?.out ? 0 : (opts?.stock ?? 40 - (index % 17)),
      // Bestsellers are derived from real order volume, never pinned by seed.
      isBestseller: false,
      rxRequired: Boolean(opts?.rx),
      isPlaceholder: opts?.placeholder ?? false,
      archived: false,
      createdAt: new Date(BASE + index * 3_600_000).toISOString(),
    };
  });

  const hostels: Hostel[] = [
    { id: "B1", name: "Boys Hostel B1", gender: "boys", active: true, roomDeliveryEnabled: true, defaultHandoff: "room", floors: 5, roomMin: 101, roomMax: 520, sortOrder: 1 },
    { id: "B2", name: "Boys Hostel B2", gender: "boys", active: true, roomDeliveryEnabled: true, defaultHandoff: "room", floors: 5, roomMin: 101, roomMax: 520, sortOrder: 2 },
    { id: "B3", name: "Boys Hostel B3", gender: "boys", active: true, roomDeliveryEnabled: true, defaultHandoff: "room", floors: 5, roomMin: 101, roomMax: 520, sortOrder: 3 },
    { id: "B4", name: "Boys Hostel B4", gender: "boys", active: true, roomDeliveryEnabled: true, defaultHandoff: "room", floors: 5, roomMin: 101, roomMax: 520, sortOrder: 4 },
    { id: "G1", name: "Girls Hostel G1", gender: "girls", active: true, roomDeliveryEnabled: false, defaultHandoff: "gate", floors: 4, roomMin: 101, roomMax: 420, sortOrder: 5 },
    { id: "G2", name: "Girls Hostel G2", gender: "girls", active: true, roomDeliveryEnabled: false, defaultHandoff: "gate", floors: 4, roomMin: 101, roomMax: 420, sortOrder: 6 },
    { id: "G3", name: "Girls Hostel G3", gender: "girls", active: true, roomDeliveryEnabled: false, defaultHandoff: "gate", floors: 4, roomMin: 101, roomMax: 420, sortOrder: 7 },
  ];

  const settings: Settings = {
    shopName: "Campus Drugs Mart",
    tagline: "Chemist & Druggist · Food · Wellness · Personal Care",
    address: "Sandip University, Mahiravani, Nashik, Maharashtra, India",
    hoursLabel: "Delivery 8:00 PM – 6:00 AM",
    storefrontCopy: DEFAULT_STOREFRONT_COPY,
    themeId: DEFAULT_THEME_ID,
    heroProductIds: pickDefaultHeroProductIds(products),
    deliveryStartHour: 20,
    deliveryEndHour: 6,
    phone: "+918485828689",
    whatsapp: "+918485828689",
    pharmacistPhone: "+918485828689",
    supportNote: "Free health-care support for students",
    deliveryFee: 2000,
    codEnabled: true,
    // Pilot decision: delivery OTP is on unless the owner turns it off.
    requireDeliveryOtp: true,
    requireDeliveryAcceptance: false,
    paymentNote: "Pay the delivery partner when your order arrives.",
    orderingOpen: true,
    maintenanceMode: false,
    announcement: "Flat ₹20 delivery to every hostel. Order window: 8:00 PM – 6:00 AM.",
    etaOptions: [30, 45, 60, 90],
    minEtaMinutes: 30,
    prescriptionSlaMinutes: 15,
  };

  const createdAt = new Date(BASE).toISOString();
  const employees: Employee[] = [];
  if (staffPin1 && staffPin2) {
    employees.push(
      { id: "emp_amit", name: "Amit (delivery)", phone: "9987012345", whatsappNumber: "919987012345", email: "", active: true, pinHash: hashPin(staffPin1), pinUpdatedAt: createdAt, failedAttempts: 0, lockedUntil: null, lastLoginAt: null, sessionVersion: 0, createdAt },
      { id: "emp_ravi", name: "Ravi (delivery)", phone: "9987012346", whatsappNumber: "919987012346", email: "", active: true, pinHash: hashPin(staffPin2), pinUpdatedAt: createdAt, failedAttempts: 0, lockedUntil: null, lastLoginAt: null, sessionVersion: 0, createdAt },
    );
  }

  const adminUsers: AdminUser[] = setupMode
    ? []
    : [
        {
          id: "adm_1",
          email: "admin@campusdrugsmart.local",
          name: "Shop owner",
          phone: adminPhone,
          passwordHash: hashPassword(adminPassword),
          totpSecret: sealTotpSecret(process.env.ADMIN_TOTP_SECRET ?? "JBSWY3DPEHPK3PXP"),
          totpEnabled: true,
          recoveryCodeHashes,
          failedAttempts: 0,
          lockedUntil: null,
          lastLoginAt: null,
          sessionVersion: 0,
          createdAt,
        },
      ];

  return {
    version: 4,
    categories,
    products,
    hostels,
    settings,
    orders: [],
    orderEvents: [],
    notificationLogs: [],
    // New referral codes are created with creditPaise: 0 and streakAwardedWeeks: [].
    referrals: [],
    referralUses: [],
    pushSubscriptions: [],
    blockedPhones: [
      { phone: "9000000000", reason: "Sample block used by tests - repeated fake orders.", blockedBy: "seed", createdAt },
    ],
    prescriptions: [],
    employees,
    adminUsers,
    adminChallenges: [],
    adminSessions: [],
    shifts: [],
    auditLogs: [],
    idempotency: [],
    rateLimits: {},
    orderSeq: 0,
  };
}

export const PRODUCT_COUNT = ALL_SEEDS.length;
