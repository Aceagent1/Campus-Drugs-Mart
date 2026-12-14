import type {
  ActorKind,
  AdminChallenge,
  AdminSession,
  AdminUser,
  AuditLog,
  BlockedPhone,
  Category,
  Employee,
  Hostel,
  IdempotencyRecord,
  LiveLocation,
  NotificationLog,
  Order,
  OrderEvent,
  OrderItem,
  OrderStatus,
  PaymentMode,
  PaymentProvider,
  PaymentStatus,
  Prescription,
  Product,
  PushSubscriptionRecord,
  PushTopic,
  Referral,
  ReferralUse,
  Settings,
  Shift,
} from "@/types";

/**
 * The only contract the rest of the app knows about.
 * Both the mock adapter and the Supabase adapter must satisfy it.
 */

export interface NewOrderDraft {
  customerName: string;
  customerPhone: string;
  hostelId: string;
  handoff: "gate" | "room";
  floor: number | null;
  room: string | null;
  status: OrderStatus;
  trackingTokenHash: string;
  items: OrderItem[];
  subtotal: number;
  deliveryFee: number;
  total: number;
  paymentMode: PaymentMode;
  paymentStatus: PaymentStatus;
  paymentProvider: PaymentProvider | null;
  paymentRef: string | null;
  otpHash: string;
  otpSealed: string;
  prescriptionId: string | null;
  idempotencyKey: string;
  /**
   * Consent recorded by the order service. The service always stamps these
   * itself: `termsAcceptedAt` is server time, never a client value.
   */
  termsVersion: string;
  termsAcceptedAt: string;
  referralCodeUsed: string | null;
  referralDiscount: number;
  referralCreditUsed: number;
  actor: ActorKind;
  actorId: string | null;
  note: string | null;
}

export type CreateOrderOutcome =
  | { kind: "created"; order: Order }
  | { kind: "duplicate"; order: Order }
  | { kind: "conflict" }
  /** The cart or prescription became invalid between the read and the write. */
  | { kind: "unavailable"; message: string };

export interface NewPrescriptionInput {
  orderId: string | null;
  storagePath: string;
  mimeType: string;
  sizeBytes: number;
  /** Binds the upload to the checkout attempt that requested a signed token. */
  uploadKey: string | null;
}

export interface NewNotificationLog {
  orderId: string | null;
  channel: NotificationLog["channel"];
  dedupeKey: string;
  status: NotificationLog["status"];
  payload: string;
  lastError?: string | null;
}

export interface NewEmployeeInput {
  name: string;
  phone: string;
  whatsappNumber: string;
  pinHash: string;
}

export interface NewHostelInput {
  id: string;
  name: string;
  gender: Hostel["gender"];
  floors: number;
  roomMin: number;
  roomMax: number;
  roomDeliveryEnabled: boolean;
  /**
   * Accepted for form compatibility but normalised by the repository:
   * a new hostel is always active, and its handoff follows room delivery.
   */
  active?: boolean;
  defaultHandoff?: Hostel["defaultHandoff"];
}

export interface NewProductInput {
  name: string;
  slug: string;
  categoryId: string;
  description: string;
  price: number;
  mrp: number;
  unit: string;
  inStock: boolean;
  stockQty: number;
  isBestseller: boolean;
  rxRequired: boolean;
  imageUrl?: string | null;
  imageFit?: Product["imageFit"];
  imagePosition?: string;
}

export interface NewAuditInput {
  actorId: string;
  actorRole: AuditLog["actorRole"];
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  detail?: string;
  ip?: string | null;
}

export interface NewReferralUseInput {
  code: string;
  friendPhone: string;
  orderId: string;
  discountPaise: number;
  creditPaise: number;
}

export interface PushSubscriptionInput {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  orderId?: string | null;
  topics?: PushTopic[];
  userAgent?: string | null;
}

export interface OrderFilter {
  status?: OrderStatus | OrderStatus[];
  employeeId?: string;
  /** Only orders placed by this customer (digits-only mobile). */
  customerPhone?: string;
  /** Hostels only; never expose all orders to a customer. */
  from?: string;
  to?: string;
  limit?: number;
}

export interface OrderPatch {
  status?: OrderStatus;
  employeeId?: string | null;
  etaMinutes?: number | null;
  etaSetAt?: string | null;
  etaDueAt?: string | null;
  lateAlertSentAt?: string | null;
  otpVerifiedAt?: string | null;
  otpAttempts?: number;
  otpLockedAt?: string | null;
  otpOverrideBy?: string | null;
  otpOverrideReason?: string | null;
  cashCollected?: number | null;
  cashCollectedAt?: string | null;
  cancelReason?: string | null;
  paymentStatus?: PaymentStatus;
  paymentProvider?: PaymentProvider | null;
  paymentRef?: string | null;
  paymentId?: string | null;
  paymentUtr?: string | null;
  paidAt?: string | null;
  refundedAt?: string | null;
  refundRef?: string | null;
  paymentPendingAt?: string | null;
  liveLocation?: LiveLocation | null;
}

/** Guarded transition: the adapter refuses if the current status is not `from`. */
export interface TransitionInput {
  orderId: string;
  from: OrderStatus;
  to: OrderStatus;
  actor: ActorKind;
  actorId: string | null;
  note?: string | null;
  patch?: OrderPatch;
}

export type TransitionOutcome =
  | { ok: true; order: Order }
  | { ok: false; reason: "not_found" | "conflict" };

export interface Repositories {
  readonly mode: "mock" | "supabase";

  // public catalogue
  listCategories(): Promise<Category[]>;
  createCategory(input: { slug: string; name: string; blurb: string; sortOrder: number }): Promise<Category>;
  updateCategory(id: string, patch: Partial<Category>): Promise<Category | null>;
  deleteCategory(id: string): Promise<boolean>;
  listProducts(includeArchived?: boolean): Promise<Product[]>;
  getProducts(ids: string[]): Promise<Product[]>;
  listHostels(): Promise<Hostel[]>;
  listAllHostels(): Promise<Hostel[]>;
  getSettings(): Promise<Settings>;
  isPhoneBlocked(phone: string): Promise<boolean>;

  // orders
  findOrderByTrackingHash(hash: string): Promise<Order | null>;
  findOrderByPaymentRef(ref: string): Promise<Order | null>;
  getOrderById(id: string): Promise<Order | null>;
  listOrders(filter?: OrderFilter): Promise<Order[]>;
  /** Atomically attach an accepted, unassigned order to an employee. */
  assignOrder(orderId: string, employeeId: string): Promise<Order | null>;
  createOrder(
    draft: NewOrderDraft,
    idempotency: { key: string; requestHash: string; trackingTokenSealed: string },
  ): Promise<CreateOrderOutcome>;
  transitionOrder(input: TransitionInput): Promise<TransitionOutcome>;
  updateOrder(orderId: string, patch: OrderPatch): Promise<Order | null>;
  /**
   * Atomically claims the one-time late alert for an order. Returns true only
   * for the caller that set the marker, so two dashboard loads (or a dashboard
   * and a cron) can never send the same alert twice. An order that is no longer
   * late (delivered/cancelled/rejected) is never claimed.
   */
  claimLateAlert(orderId: string, now?: Date): Promise<boolean>;
  /**
   * Atomically count one wrong delivery code. When the stored count is already
   * at the cap it returns `locked: true` without incrementing, so concurrent
   * guesses can never push the counter past `maxAttempts`.
   */
  recordDeliveryOtpFailure(
    orderId: string,
    maxAttempts: number,
    lockMs: number,
  ): Promise<{ attempts: number; locked: boolean } | null>;
  listOrderEvents(orderId: string): Promise<OrderEvent[]>;
  getIdempotency(scope: string, key: string): Promise<IdempotencyRecord | null>;

  // prescriptions
  createPrescription(input: NewPrescriptionInput): Promise<Prescription>;
  getPrescription(id: string): Promise<Prescription | null>;
  listPrescriptions(status?: Prescription["status"]): Promise<Prescription[]>;
  reviewPrescription(
    id: string,
    status: Prescription["status"],
    reviewerId: string,
    notes: string | null,
  ): Promise<Prescription | null>;

  // staff
  getEmployeeByPhone(phone: string): Promise<Employee | null>;
  getEmployee(id: string): Promise<Employee | null>;
  listEmployees(): Promise<Employee[]>;
  createEmployee(input: NewEmployeeInput): Promise<Employee>;
  updateEmployee(id: string, patch: Partial<Employee>): Promise<Employee | null>;
  updateLoginState(
    kind: "staff" | "admin",
    id: string,
    patch: { failedAttempts?: number; lockedUntil?: string | null; lastLoginAt?: string | null },
  ): Promise<void>;

  // admin
  getAdminByEmail(email: string): Promise<AdminUser | null>;
  getAdminByPhone(phone: string): Promise<AdminUser | null>;
  getAdmin(id: string): Promise<AdminUser | null>;
  listAdmins(): Promise<AdminUser[]>;
  /**
   * Creates the first admin only. Returns null when any admin already exists,
   * so two concurrent setup commands can never both succeed.
   */
  createAdminIfNone(admin: AdminUser): Promise<AdminUser | null>;
  updateAdmin(
    id: string,
    patch: Partial<AdminUser>,
  ): Promise<AdminUser | null>;
  /**
   * Atomically remove one recovery-code hash. Returns true only for the single
   * caller that consumed it, so a code can never be replayed concurrently.
   */
  consumeAdminRecoveryCode(adminId: string, hash: string): Promise<boolean>;

  // admin sessions (stateful so the owner can list and revoke devices)
  createAdminSession(input: AdminSession): Promise<AdminSession>;
  getAdminSession(id: string): Promise<AdminSession | null>;
  listAdminSessions(adminId: string): Promise<AdminSession[]>;
  /** Extends the sliding idle window; returns null if the record vanished. */
  touchAdminSession(id: string, lastSeenAt: string): Promise<AdminSession | null>;
  /** Returns false when the record does not belong to that admin. */
  revokeAdminSession(id: string, adminId: string): Promise<boolean>;
  /** Revokes every active record for the admin, optionally keeping one. */
  revokeOtherAdminSessions(adminId: string, keepId: string | null): Promise<number>;

  // admin login challenges (phone + password -> second-factor challenge)
  createAdminChallenge(input: Omit<AdminChallenge, "attempts" | "createdAt">): Promise<AdminChallenge>;
  getAdminChallenge(id: string): Promise<AdminChallenge | null>;
  updateAdminChallenge(id: string, patch: Partial<AdminChallenge>): Promise<AdminChallenge | null>;
  /**
   * Atomically count one wrong second-factor attempt. Once the stored count
   * reaches `maxAttempts` it returns `allowed: false` without incrementing.
   */
  incrementAdminChallengeAttempts(
    id: string,
    maxAttempts: number,
  ): Promise<{ attempts: number; allowed: boolean } | null>;

  // shifts
  activeShift(employeeId: string): Promise<Shift | null>;
  startShift(employeeId: string): Promise<Shift>;
  endShift(employeeId: string): Promise<Shift | null>;
  listShifts(employeeId?: string, limit?: number): Promise<Shift[]>;

  // admin configuration
  createProduct(input: NewProductInput): Promise<Product>;
  updateProduct(id: string, patch: Partial<Product>): Promise<Product | null>;
  deleteProduct(id: string): Promise<boolean>;
  getHostel(id: string): Promise<Hostel | null>;
  createHostel(input: NewHostelInput): Promise<Hostel>;
  /** Refuses (returns false) while any order still references the hostel. */
  deleteHostel(id: string): Promise<boolean>;
  updateHostel(id: string, patch: Partial<Hostel>): Promise<Hostel | null>;
  updateSettings(patch: Partial<Settings>): Promise<Settings>;
  listBlockedPhones(): Promise<BlockedPhone[]>;
  setPhoneBlocked(phone: string, blocked: boolean, reason?: string, by?: string): Promise<void>;

  // audit + notifications
  appendAudit(input: NewAuditInput): Promise<AuditLog>;
  listAudit(limit?: number): Promise<AuditLog[]>;
  appendNotificationLog(input: NewNotificationLog): Promise<NotificationLog>;
  listNotificationLogs(orderId?: string): Promise<NotificationLog[]>;

  // referrals
  getReferralByCode(code: string): Promise<Referral | null>;
  getReferralByPhone(phone: string): Promise<Referral | null>;
  createReferral(input: { code: string; ownerPhone: string; ownerName: string }): Promise<Referral>;
  listReferrals(): Promise<Referral[]>;
  listReferralUses(): Promise<ReferralUse[]>;
  hasReferralUseForPhone(phone: string): Promise<boolean>;
  settleReferralUse(input: NewReferralUseInput): Promise<{ referral: Referral; use: ReferralUse } | null>;
  /** Undo a referral reward when the friend's first order is cancelled. */
  reverseReferralUse(orderId: string): Promise<Referral | null>;
  adjustReferralCredit(phone: string, deltaPaise: number): Promise<Referral | null>;
  /** Idempotent per ISO week: grants credit once and records the awarded week. */
  awardStreakReward(
    phone: string,
    weekKey: string,
    amountPaise: number,
  ): Promise<Referral | null>;

  // web push
  upsertPushSubscription(input: PushSubscriptionInput): Promise<PushSubscriptionRecord>;
  removePushSubscription(endpoint: string): Promise<void>;
  listPushSubscriptions(): Promise<PushSubscriptionRecord[]>;
  markPushResult(id: string, ok: boolean): Promise<void>;

  /** Test helper: wipe and reseed. Refuses to run unless E2E_MODE=1. */
  resetForTests(): Promise<void>;
}
