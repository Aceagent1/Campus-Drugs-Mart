/**
 * Shared domain types. Everything here is plain JSON-serialisable so it can cross
 * the server/client boundary and be stored in either the mock store or Postgres.
 *
 * Money is ALWAYS an integer number of paise (1 rupee = 100 paise).
 * Never use floating point rupees anywhere in the codebase.
 */

export type Gender = "boys" | "girls";
export type Handoff = "gate" | "room";
export type PaymentMode = "online" | "cod";
export type PaymentStatus = "pending" | "paid" | "failed" | "refunded" | "cod_due";
export type PaymentProvider = "razorpay" | "upi" | "mock";

export const ORDER_STATUSES = [
  "payment_pending",
  "prescription_review",
  "placed",
  "accepted",
  "packing",
  "out_for_delivery",
  "arrived",
  "delivered",
  "cancelled",
  "rejected",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export interface Category {
  id: string;
  slug: string;
  name: string;
  blurb: string;
  sortOrder: number;
  active: boolean;
}

export interface Product {
  id: string;
  slug: string;
  name: string;
  categoryId: string;
  description: string;
  /** selling price in paise */
  price: number;
  /** printed MRP in paise */
  mrp: number;
  /** local product photo path, or null until the owner uploads one */
  imageUrl: string | null;
  /** how the photo fills its frame; absent means "cover" */
  imageFit?: "cover" | "contain";
  /** CSS object-position for the photo (e.g. "center 30%"); absent means "center" */
  imagePosition?: string;
  /** search tags + synonyms so “chocolate” finds every chocolate, not just exact names */
  tags: string[];
  unit: string;
  inStock: boolean;
  stockQty: number;
  isBestseller: boolean;
  /**
   * Units sold, computed on read from order history. Optional because it is a
   * derived field, never persisted on the product itself.
   */
  salesCount?: number;
  rxRequired: boolean;
  /** true while the catalogue is still sample data supplied by the build */
  isPlaceholder: boolean;
  archived: boolean;
  createdAt: string;
}

export interface Hostel {
  id: string;
  name: string;
  gender: Gender;
  active: boolean;
  roomDeliveryEnabled: boolean;
  defaultHandoff: Handoff;
  floors: number;
  roomMin: number;
  roomMax: number;
  sortOrder: number;
}

export interface StorefrontCopy {
  heroTitle: string;
  heroAccent: string;
  heroSubtitle: string;
  heroPrimaryCta: string;
  heroSecondaryCta: string;
  trustPaymentTitle: string;
  trustPaymentHint: string;
  trustDeliveryTitle: string;
  trustDeliveryHint: string;
  trustWindowTitle: string;
  trustWindowHint: string;
  categoriesTitle: string;
  categoriesSubtitle: string;
  recentlyViewedTitle: string;
  dealsTitle: string;
  bestsellersTitle: string;
  supportTitle: string;
  supportSubtitle: string;
  footerNote: string;
}

export interface Settings {
  shopName: string;
  tagline: string;
  address: string;
  hoursLabel: string;
  /** Owner-editable copy for the storefront. Missing keys fall back to the shipped defaults. */
  storefrontCopy?: Partial<StorefrontCopy>;
  /** Delivery window start hour in IST, 0–23. Defaults to 20 (8:00 PM). */
  deliveryStartHour: number;
  /** Delivery window end hour in IST, 0–23. Defaults to 6 (6:00 AM). */
  deliveryEndHour: number;
  /** Built-in theme id shared by every visitor; controlled from the admin panel. */
  themeId?: string;
  /** 16–20 curated product ids used by the home-hero showcase. */
  heroProductIds?: string[];
  phone: string;
  whatsapp: string;
  pharmacistPhone: string;
  /**
   * Legal display values, editable by the owner in Admin -> Settings.
   * A non-blank DB value wins over the matching SHOP_* env fallback
   * (see lib/domain/shop-details.ts); blank means not configured, never invented.
   */
  legalName?: string;
  pharmacistName?: string;
  pharmacistRegistrationNumber?: string;
  pharmacistContact?: string;
  drugLicenceNumber?: string;
  drugLicenceNumber2?: string;
  fssaiNumber?: string;
  gstin?: string;
  shopsEstablishmentNumber?: string;
  grievanceOfficer?: string;
  grievancePhone?: string;
  grievanceEmail?: string;
  retentionPeriodLabel?: string;
  /** Alias for retentionPeriodLabel kept for shop-details naming compatibility. */
  retentionPeriod?: string;
  supportNote: string;
  /** flat delivery charge in paise, charged once per order */
  deliveryFee: number;
  /** @deprecated legacy percentage field; ignored by pricing and kept for old data */
  deliveryFeePercent?: number;
  /** cash on delivery; the shop's only payment method */
  codEnabled: boolean;
  /** require the 4-digit delivery code before completion; off by default */
  requireDeliveryOtp: boolean;
  /**
   * Require a delivery partner to accept a paid order before it is confirmed.
   * Off by default: orders are confirmed automatically and the ETA starts.
   */
  requireDeliveryAcceptance: boolean;
  /**
   * Block counter sales of items whose GST is unverified (D-038).
   * Absent = ON (blocked); only an explicit false (CA approval) allows them.
   */
  blockTaxUnverifiedSales?: boolean;
  paymentNote: string;
  orderingOpen: boolean;
  maintenanceMode: boolean;
  announcement: string;
  /** Optional ISO datetime; announcement shows from this time. Empty/absent = no start bound (open). */
  announcementStartAt?: string;
  /** Optional ISO datetime; announcement shows until this time. Empty/absent = no end bound (open). */
  announcementEndAt?: string;
  etaOptions: number[];
  /** minimum delivery ETA in minutes (default 30) */
  minEtaMinutes: number;
  prescriptionSlaMinutes: number;
}

export interface OrderItem {
  productId: string;
  name: string;
  unit: string;
  /** price snapshot in paise */
  unitPrice: number;
  /** MRP snapshot in paise */
  mrp: number;
  qty: number;
  /** unitPrice * qty in paise */
  lineTotal: number;
  rxRequired: boolean;
}

export interface LiveLocation {
  lat: number;
  lng: number;
  /** metres, when the browser reports it */
  accuracy: number | null;
  at: string;
  employeeId: string | null;
}

export interface Order {
  id: string;
  ref: string;
  /** sha256 of the tracking token; the raw token is never stored */
  trackingTokenHash: string;
  customerName: string;
  customerPhone: string;
  hostelId: string;
  handoff: Handoff;
  floor: number | null;
  room: string | null;
  status: OrderStatus;
  items: OrderItem[];
  subtotal: number;
  deliveryFee: number;
  total: number;
  paymentMode: PaymentMode;
  paymentStatus: PaymentStatus;
  paymentProvider: PaymentProvider | null;
  /** gateway order/intent id (Razorpay order id) */
  paymentRef: string | null;
  /** gateway payment id after capture */
  paymentId: string | null;
  /** UTR/reference entered by the customer for a direct-UPI payment */
  paymentUtr: string | null;
  paidAt: string | null;
  refundedAt: string | null;
  refundRef: string | null;
  /** scrypt hash used for verification - never leaves the server */
  otpHash: string;
  /** AES-GCM sealed copy, only opened for the holder of the tracking token */
  otpSealed: string;
  otpAttempts: number;
  otpLockedAt: string | null;
  otpVerifiedAt: string | null;
  otpOverrideBy: string | null;
  otpOverrideReason: string | null;
  prescriptionId: string | null;
  etaMinutes: number | null;
  etaSetAt: string | null;
  etaDueAt: string | null;
  /**
   * Set once when the one-time admin late-order alert was claimed. The alert
   * is never sent twice for the same order, even after a failed delivery.
   */
  lateAlertSentAt?: string | null;
  employeeId: string | null;
  cashCollected: number | null;
  cashCollectedAt: string | null;
  idempotencyKey: string;
  /**
   * Version of the Terms/Privacy/No-refund copy the customer accepted at
   * checkout. Absent on historical orders placed before consent was recorded.
   */
  termsVersion?: string | null;
  /**
   * Server time when the customer ticked the checkout consent box. This is
   * NOT delivery acceptance - `acceptedAt` below is when the shop accepted the
   * order for delivery. Optional for the same historical-order reason.
   */
  termsAcceptedAt?: string | null;
  /** referral code this customer used at checkout, if any */
  referralCodeUsed: string | null;
  /** paise taken off this order because of a referral code */
  referralDiscount: number;
  /** paise of the customer's own referral credit spent on this order */
  referralCreditUsed: number;
  createdAt: string;
  updatedAt: string;
  paymentPendingAt: string | null;
  placedAt: string | null;
  acceptedAt: string | null;
  packingAt: string | null;
  outForDeliveryAt: string | null;
  arrivedAt: string | null;
  deliveredAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  /** set once when a cancelled/rejected order returns its reserved stock */
  stockRestoredAt?: string | null;
  /** last GPS ping from the assigned delivery employee */
  liveLocation: LiveLocation | null;
}

export interface OrderEvent {
  id: string;
  orderId: string;
  fromStatus: OrderStatus | null;
  toStatus: OrderStatus;
  actor: ActorKind;
  actorId: string | null;
  note: string | null;
  createdAt: string;
}

export type ActorKind = "customer" | "staff" | "admin" | "system";

export interface NotificationLog {
  id: string;
  orderId: string | null;
  channel: "whatsapp" | "web_push" | "in_app" | "sms";
  /** dedupe key, unique per order+channel+purpose */
  dedupeKey: string;
  status: "pending" | "sent" | "failed" | "skipped";
  attempts: number;
  lastError: string | null;
  payload: string;
  createdAt: string;
  updatedAt: string;
}

export interface Referral {
  code: string;
  /** 10-digit owner mobile number */
  ownerPhone: string;
  ownerName: string;
  /** earned credit in paise, available for the owner's next order */
  creditPaise: number;
  /** number of friends whose first order was delivered with this code */
  uses: number;
  /** ISO week keys (e.g. "2026-W48") where the 3-week streak reward was granted */
  streakAwardedWeeks: string[];
  createdAt: string;
  updatedAt: string;
}

export interface ReferralUse {
  id: string;
  code: string;
  friendPhone: string;
  orderId: string;
  discountPaise: number;
  creditPaise: number;
  createdAt: string;
}

/**
 * Who a push subscription is for: `order` = that device's own orders,
 * `deals` = shop offers, `admin` = owner/admin operational alerts.
 */
export type PushTopic = "order" | "deals" | "admin";

export interface PushSubscriptionRecord {
  id: string;
  endpoint: string;
  keys: { p256dh: string; auth: string };
  /** orders this device asked to be alerted about */
  orderIds: string[];
  topics: PushTopic[];
  userAgent: string | null;
  createdAt: string;
  updatedAt: string;
  lastSuccessAt: string | null;
  failureCount: number;
}

export interface BlockedPhone {
  phone: string;
  reason: string;
  blockedBy: string;
  createdAt: string;
}

export interface IdempotencyRecord {
  scope: string;
  key: string;
  requestHash: string;
  orderId: string;
  createdAt: string;
  /**
   * AES-GCM sealed copy of this order's tracking token, so a retry with the
   * same key returns the ORIGINAL tracking link instead of a dead new one.
   * Optional because records written before this field existed have none.
   */
  trackingTokenSealed?: string;
}

export interface Prescription {
  id: string;
  orderId: string | null;
  /** Checkout attempt that uploaded it; null for legacy uploads. */
  uploadKey: string | null;
  storagePath: string;
  mimeType: string;
  sizeBytes: number;
  status: "pending" | "approved" | "rejected";
  reviewedBy: string | null;
  reviewNotes: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

export interface Employee {
  id: string;
  name: string;
  phone: string;
  whatsappNumber: string;
  email: string;
  active: boolean;
  /** scrypt hash of the 6-digit PIN. Never serialised to staff/admin clients. */
  pinHash: string;
  pinUpdatedAt: string;
  failedAttempts: number;
  lockedUntil: string | null;
  lastLoginAt: string | null;
  /** incremented on sign-out to revoke every older session token */
  sessionVersion: number;
  createdAt: string;
}

/** Server-only admin record; never sent to a browser. */
export interface AdminUser {
  id: string;
  email: string;
  /** registered mobile for sign-in */
  phone: string;
  name: string;
  passwordHash: string;
  totpSecret: string;
  totpEnabled: boolean;
  /** SHA-256 hashes of one-time recovery codes; plaintext is never stored. */
  recoveryCodeHashes: string[];
  failedAttempts: number;
  lockedUntil: string | null;
  lastLoginAt: string | null;
  /** incremented on sign-out to revoke every older session token */
  sessionVersion: number;
  createdAt: string;
}

/**
 * Short-lived admin login challenge created after a correct phone + password.
 * It carries no second-factor secret: step 2 checks the authenticator TOTP or
 * a recovery code against the admin record.
 */
export interface AdminChallenge {
  id: string;
  phone: string;
  expiresAt: string;
  attempts: number;
  createdAt: string;
}

/**
 * Server-side record for one signed-in admin device. The cookie carries only
 * the signed session plus this id; the record can be revoked or allowed to
 * idle out without invalidating every other admin session.
 */
export interface AdminSession {
  id: string;
  adminId: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  revokedAt: string | null;
  ip: string | null;
  userAgent: string | null;
}

export interface Shift {
  id: string;
  employeeId: string;
  startedAt: string;
  endedAt: string | null;
  note: string | null;
  createdAt: string;
}

export interface AuditLog {
  id: string;
  actorId: string;
  actorRole: "admin" | "staff" | "system";
  action: string;
  targetType: string | null;
  targetId: string | null;
  detail: string;
  ip: string | null;
  createdAt: string;
}

/** Staff-safe employee projection (no PIN hash). */
export type PublicEmployee = Omit<Employee, "pinHash">;

/** Staff can never receive the OTP itself or the hashes - only verification state. */
export type StaffOrder = Omit<Order, "otpHash" | "otpSealed" | "trackingTokenHash"> & {
  otpVerified: boolean;
  isLate: boolean;
};

/** Public, customer-safe projection returned by /api/orders/[token]. */
export interface PublicOrder {
  ref: string;
  customerName: string;
  customerPhoneMasked: string;
  hostelId: string;
  hostelName: string;
  handoff: Handoff;
  floor: number | null;
  room: string | null;
  status: OrderStatus;
  items: OrderItem[];
  subtotal: number;
  deliveryFee: number;
  total: number;
  paymentMode: PaymentMode;
  paymentStatus: PaymentStatus;
  paymentProvider: PaymentProvider | null;
  paidAt: string | null;
  /** this customer's own share code, never the code they used */
  referralShareCode: string | null;
  referralCreditPaise: number;
  referralUses: number;
  referralDiscount: number;
  referralCreditUsed: number;
  etaMinutes: number | null;
  etaSetAt: string | null;
  etaDueAt: string | null;
  isLate: boolean;
  otp: string | null;
  prescriptionStatus: Prescription["status"] | null;
  createdAt: string;
  placedAt: string | null;
  acceptedAt: string | null;
  packingAt: string | null;
  outForDeliveryAt: string | null;
  arrivedAt: string | null;
  deliveredAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  liveLocation: LiveLocation | null;
  timeline: { status: OrderStatus; at: string }[];
}

export type ApiOk<T> = { ok: true; data: T };export type ApiErr = {
  ok: false;
  error: { code: string; message: string; fields?: Record<string, string> };
};
export type ApiResult<T> = ApiOk<T> | ApiErr;
