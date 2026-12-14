import { pickDefaultHeroProductIds } from "@/data/seed";
import { sealTotpSecret } from "@/lib/security/crypto";
import { deliveryWindowLabel, resolveDeliveryWindow } from "@/lib/domain/delivery-window";
import { DEFAULT_THEME_ID, getTheme } from "@/lib/domain/themes";
import { isValidIsoWeekKey, normalisePhone, REFERRAL_CREDIT_PAISE } from "@/lib/domain/referrals";
import { isLate, isTerminal, timestampFieldFor } from "@/lib/domain/order-state";
import { makeId, makeOrderRef } from "@/lib/domain/refs";
import { omit } from "@/lib/omit";
import { tagsForProduct } from "@/lib/search";
import { handleOrderTransition, withBridgeAvailability } from "@/lib/inventory/bridge";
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
import type {
  CreateOrderOutcome,
  NewAuditInput,
  NewEmployeeInput,
  NewHostelInput,
  NewNotificationLog,
  NewOrderDraft,
  NewPrescriptionInput,
  NewProductInput,
  NewReferralUseInput,
  OrderFilter,
  OrderPatch,
  PushSubscriptionInput,
  Repositories,
  TransitionInput,
  TransitionOutcome,
} from "../types";
import { mutateDb, readDb, resetDb } from "./store";

function nowIso(): string {
  return new Date().toISOString();
}

/** Databases written before Campus Coins existed have no streak field yet. */
function withStreakDefaults(referral: Referral): Referral {
  if (!Array.isArray(referral.streakAwardedWeeks)) referral.streakAwardedWeeks = [];
  return referral;
}

const SALES_COUNTED_STATUSES = new Set([
  "prescription_review",
  "placed",
  "accepted",
  "packing",
  "out_for_delivery",
  "arrived",
  "delivered",
]);

/** Units sold per product, from live + completed orders. Cancellations don't count. */
function unitsSoldByProduct(orders: Order[]): Map<string, number> {
  const units = new Map<string, number>();
  for (const order of orders) {
    if (!SALES_COUNTED_STATUSES.has(order.status)) continue;
    for (const item of order.items) {
      units.set(item.productId, (units.get(item.productId) ?? 0) + item.qty);
    }
  }
  return units;
}

/**
 * The owner's bestseller pin is authoritative. Sales volume is still exposed
 * as `salesCount` for ranking and reporting, but it never re-adds a product the
 * owner removed from the Bestsellers shelf.
 */
function withDerivedSales(products: Product[], orders: Order[]): Product[] {
  const units = unitsSoldByProduct(orders);
  return products.map((product) => ({
    ...product,
    salesCount: units.get(product.id) ?? 0,
  }));
}

/** Older JSON databases are missing settings added after their first boot. */
function normaliseSettings(settings: Settings): Settings {
  const window = resolveDeliveryWindow(settings);
  const fee = Number(settings.deliveryFee);
  const minEta = Number(settings.minEtaMinutes);
  const minEtaMinutes = Number.isFinite(minEta) && minEta >= 1 ? Math.round(minEta) : 30;
  const etaOptions = (Array.isArray(settings.etaOptions) ? settings.etaOptions : [])
    .map(Number)
    .filter((minutes) => Number.isFinite(minutes) && minutes >= minEtaMinutes)
    .map((minutes) => Math.round(minutes));
  const prescriptionSla = Number(settings.prescriptionSlaMinutes);
  return {
    ...settings,
    deliveryStartHour: window.startHour,
    deliveryEndHour: window.endHour,
    themeId: getTheme(settings.themeId ?? DEFAULT_THEME_ID).id,
    deliveryFee: Number.isFinite(fee) && fee >= 0 ? Math.round(fee) : 2000,
    // Cash on delivery is the only payment path. Delivery codes are opt-in.
    codEnabled: settings.codEnabled !== false,
    requireDeliveryOtp: settings.requireDeliveryOtp === true,
    requireDeliveryAcceptance: settings.requireDeliveryAcceptance === true,
    orderingOpen: settings.orderingOpen !== false,
    maintenanceMode: settings.maintenanceMode === true,
    minEtaMinutes,
    etaOptions: etaOptions.length > 0 ? etaOptions : [30, 45, 60, 90],
    prescriptionSlaMinutes:
      Number.isFinite(prescriptionSla) && prescriptionSla >= 1
        ? Math.round(prescriptionSla)
        : 15,
    // Text fields that older databases may not have. Empty strings are valid
    // owner choices (they hide the element), so only coerce missing values.
    tagline: settings.tagline ?? "",
    address: settings.address ?? "",
    supportNote: settings.supportNote ?? "",
    announcement: settings.announcement ?? "",
    hoursLabel:
      !settings.hoursLabel?.trim() || /^open\s+24\s*\/\s*7$/i.test(settings.hoursLabel.trim())
        ? `Delivery ${deliveryWindowLabel(window)}`
        : settings.hoursLabel,
    paymentNote: settings.paymentNote?.trim() || "Pay the delivery partner when your order arrives.",
  };
}

export const mockRepositories: Repositories = {
  mode: "mock",

  async listCategories(): Promise<Category[]> {
    return readDb((db) =>
      db.categories.filter((c) => c.active).sort((a, b) => a.sortOrder - b.sortOrder),
    );
  },

  async createCategory(input: { slug: string; name: string; blurb: string; sortOrder: number }): Promise<Category> {
    return mutateDb((db) => {
      const category: Category = {
        id: `cat_${input.slug}`,
        slug: input.slug,
        name: input.name,
        blurb: input.blurb,
        sortOrder: input.sortOrder,
        active: true,
      };
      db.categories.push(category);
      return category;
    });
  },

  async updateCategory(id: string, patch: Partial<Category>): Promise<Category | null> {
    return mutateDb((db) => {
      const category = db.categories.find((item) => item.id === id);
      if (!category) return null;
      Object.assign(category, omit(patch, ["id"]));
      return category;
    });
  },

  async deleteCategory(id: string): Promise<boolean> {
    return mutateDb((db) => {
      if (db.products.some((product) => product.categoryId === id)) return false;
      const before = db.categories.length;
      db.categories = db.categories.filter((category) => category.id !== id);
      return db.categories.length < before;
    });
  },

  async listProducts(includeArchived = false): Promise<Product[]> {
    const products = await readDb((db) => {
      if (includeArchived) return withDerivedSales(db.products, db.orders);
      // A deactivated category is a hidden aisle: its products must disappear
      // from the public catalogue, home rails, search and category pages too,
      // not just from the category navigation.
      const activeCategories = new Set(
        db.categories.filter((category) => category.active).map((category) => category.id),
      );
      const visible = db.products.filter(
        (product) => !product.archived && activeCategories.has(product.categoryId),
      );
      return withDerivedSales(visible, db.orders);
    });
    // Counter bridge (lib/inventory/bridge.ts): this is the smallest place
    // that already computes public product visibility, so mapped products
    // at/below the counter safety buffer are shown out of stock here (and
    // products mapped to inactive counter items are hidden). No-op while
    // COUNTER_ENABLED is off; admin catalogue reads (includeArchived) and
    // getProducts (checkout pricing) keep the raw storefront rows/prices.
    if (includeArchived) return products;
    return withBridgeAvailability(products);
  },

  async getProducts(ids: string[]): Promise<Product[]> {
    const wanted = new Set(ids);
    return readDb((db) => db.products.filter((p) => wanted.has(p.id)));
  },

  async listHostels(): Promise<Hostel[]> {
    return readDb((db) => db.hostels.filter((h) => h.active).sort((a, b) => a.sortOrder - b.sortOrder));
  },

  async getSettings(): Promise<Settings> {
    return readDb((db) => {
      // Defensive: a process that cached the database before this setting
      // existed still returns a usable curated default from memory.
      if (!Array.isArray(db.settings.heroProductIds) || db.settings.heroProductIds.length === 0) {
        db.settings.heroProductIds = pickDefaultHeroProductIds(db.products);
      }
      return normaliseSettings(db.settings);
    });
  },

  async isPhoneBlocked(phone: string): Promise<boolean> {
    const normalised = phone.replace(/\D/g, "").slice(-10);
    return readDb((db) => db.blockedPhones.some((b) => b.phone.slice(-10) === normalised));
  },

  async findOrderByTrackingHash(hash: string): Promise<Order | null> {
    return readDb((db) => db.orders.find((o) => o.trackingTokenHash === hash) ?? null);
  },

  async findOrderByPaymentRef(ref: string): Promise<Order | null> {
    return readDb((db) => db.orders.find((o) => o.paymentRef === ref) ?? null);
  },

  async getOrderById(id: string): Promise<Order | null> {
    return readDb((db) => db.orders.find((o) => o.id === id) ?? null);
  },

  async getIdempotency(scope: string, key: string): Promise<IdempotencyRecord | null> {
    return readDb(
      (db) => db.idempotency?.find((r) => r.scope === scope && r.key === key) ?? null,
    );
  },

  async createOrder(
    draft: NewOrderDraft,
    idempotency: { key: string; requestHash: string; trackingTokenSealed: string },
  ): Promise<CreateOrderOutcome> {
    return mutateDb((db) => {
      const existing = db.idempotency.find(
        (r) => r.scope === "order" && r.key === idempotency.key,
      );
      if (existing) {
        if (existing.requestHash !== idempotency.requestHash) {
          return { kind: "conflict" as const };
        }
        const order = db.orders.find((o) => o.id === existing.orderId);
        if (order) return { kind: "duplicate" as const, order };
      }

      // The service checks stock and prescriptions before calling us, but two
      // checkouts can interleave. Re-check inside the serialized mutation so
      // the last unit or a prescription can never be sold twice.
      for (const line of draft.items) {
        const product = db.products.find((p) => p.id === line.productId);
        if (!product || !product.inStock || product.stockQty < line.qty) {
          return {
            kind: "unavailable" as const,
            message: product
              ? `${line.name} just sold out. Remove it or lower the quantity and try again.`
              : `${line.name} is no longer available. Remove it from the cart and try again.`,
          };
        }
      }
      if (draft.prescriptionId) {
        const prescription = db.prescriptions.find((p) => p.id === draft.prescriptionId);
        if (!prescription || prescription.orderId || prescription.status !== "pending") {
          return {
            kind: "unavailable" as const,
            message: "That prescription is already attached to another order. Upload it again.",
          };
        }
      }

      const seq = db.orderSeq + 1;
      db.orderSeq = seq;
      const created = nowIso();

      const order: Order = {
        id: makeId("ord"),
        ref: makeOrderRef(seq),
        trackingTokenHash: draft.trackingTokenHash,
        customerName: draft.customerName,
        customerPhone: draft.customerPhone,
        hostelId: draft.hostelId,
        handoff: draft.handoff,
        floor: draft.floor,
        room: draft.room,
        status: draft.status,
        items: draft.items,
        subtotal: draft.subtotal,
        deliveryFee: draft.deliveryFee,
        total: draft.total,
        paymentMode: draft.paymentMode,
        paymentStatus: draft.paymentStatus,
        paymentProvider: draft.paymentProvider,
        paymentRef: draft.paymentRef,
        paymentId: null,
        paymentUtr: null,
        paidAt: null,
        refundedAt: null,
        refundRef: null,
        otpHash: draft.otpHash,
        otpSealed: draft.otpSealed,
        otpAttempts: 0,
        otpLockedAt: null,
        otpVerifiedAt: null,
        otpOverrideBy: null,
        otpOverrideReason: null,
        prescriptionId: draft.prescriptionId,
        etaMinutes: null,
        etaSetAt: null,
        etaDueAt: null,
        lateAlertSentAt: null,
        employeeId: null,
        cashCollected: null,
        cashCollectedAt: null,
        idempotencyKey: draft.idempotencyKey,
        termsVersion: draft.termsVersion,
        termsAcceptedAt: draft.termsAcceptedAt,
        referralCodeUsed: draft.referralCodeUsed,
        referralDiscount: draft.referralDiscount,
        referralCreditUsed: draft.referralCreditUsed,
        createdAt: created,
        updatedAt: created,
        paymentPendingAt: draft.status === "payment_pending" ? created : null,
        placedAt: null,
        acceptedAt: null,
        packingAt: null,
        outForDeliveryAt: null,
        arrivedAt: null,
        deliveredAt: null,
        cancelledAt: null,
        cancelReason: null,
        stockRestoredAt: null,
        liveLocation: null,
      };

      // "payment_pending", "placed" and "prescription_review" can be initial statuses.
      if (draft.status === "placed") {
        order.placedAt = created;
      }

      db.orders.push(order);

      const event: OrderEvent = {
        id: makeId("evt"),
        orderId: order.id,
        fromStatus: null,
        toStatus: draft.status,
        actor: draft.actor,
        actorId: draft.actorId,
        note: draft.note,
        createdAt: created,
      };
      db.orderEvents.push(event);

      db.idempotency.push({
        scope: "order",
        key: idempotency.key,
        requestHash: idempotency.requestHash,
        orderId: order.id,
        createdAt: created,
        // Sealed, never the raw tracking token: a retry unseals it to return
        // the original link instead of a fresh token that was never stored.
        trackingTokenSealed: idempotency.trackingTokenSealed,
      });

      // Reserve stock so the catalogue reflects reality immediately.
      for (const line of draft.items) {
        const product = db.products.find((p) => p.id === line.productId);
        if (!product) continue;
        product.stockQty = Math.max(0, product.stockQty - line.qty);
        if (product.stockQty === 0) product.inStock = false;
      }

      if (draft.prescriptionId) {
        const prescription = db.prescriptions.find((p) => p.id === draft.prescriptionId);
        if (prescription) prescription.orderId = order.id;
      }

      // Referral bookkeeping commits in the same transaction as the order, so
      // the coin balance and the order can never disagree.
      const friendPhone = normalisePhone(draft.customerPhone);

      if (draft.referralCreditUsed > 0) {
        const owner = db.referrals.find((item) => item.ownerPhone === friendPhone);
        if (owner) {
          owner.creditPaise = Math.max(0, owner.creditPaise - draft.referralCreditUsed);
          owner.updatedAt = created;
        }
      }

      if (draft.referralCodeUsed) {
        const code = draft.referralCodeUsed.trim().toUpperCase();
        const referrer = db.referrals.find((item) => item.code === code);
        const alreadySettled = db.referralUses.some(
          (use) => use.orderId === order.id || use.friendPhone === friendPhone,
        );
        if (referrer && referrer.ownerPhone !== friendPhone && !alreadySettled) {
          db.referralUses.push({
            id: makeId("ref"),
            code,
            friendPhone,
            orderId: order.id,
            discountPaise: draft.referralDiscount,
            creditPaise: REFERRAL_CREDIT_PAISE,
            createdAt: created,
          });
          referrer.uses += 1;
          referrer.creditPaise += REFERRAL_CREDIT_PAISE;
          referrer.updatedAt = created;
        }
      }

      return { kind: "created" as const, order };
    });
  },

  async listOrderEvents(orderId: string): Promise<OrderEvent[]> {
    return readDb((db) =>
      db.orderEvents
        .filter((e) => e.orderId === orderId)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    );
  },

  async createPrescription(input: NewPrescriptionInput): Promise<Prescription> {
    return mutateDb((db) => {
      const prescription: Prescription = {
        id: makeId("rx"),
        orderId: input.orderId,
        uploadKey: input.uploadKey,
        storagePath: input.storagePath,
        mimeType: input.mimeType,
        sizeBytes: input.sizeBytes,
        status: "pending",
        reviewedBy: null,
        reviewNotes: null,
        reviewedAt: null,
        createdAt: nowIso(),
      };
      db.prescriptions.push(prescription);
      return prescription;
    });
  },

  async getPrescription(id: string): Promise<Prescription | null> {
    return readDb((db) => db.prescriptions.find((p) => p.id === id) ?? null);
  },

  async appendNotificationLog(input: NewNotificationLog): Promise<NotificationLog> {
    return mutateDb((db) => {
      const existing = db.notificationLogs.find((n) => n.dedupeKey === input.dedupeKey);
      if (existing) return existing;
      const stamp = nowIso();
      const log: NotificationLog = {
        id: makeId("ntf"),
        orderId: input.orderId,
        channel: input.channel,
        dedupeKey: input.dedupeKey,
        status: input.status,
        attempts: 0,
        lastError: input.lastError ?? null,
        payload: input.payload,
        createdAt: stamp,
        updatedAt: stamp,
      };
      db.notificationLogs.push(log);
      return log;
    });
  },

  // ------------------------------------------------------------------ M2 ---

  async listAllHostels(): Promise<Hostel[]> {
    return readDb((db) => [...db.hostels].sort((a, b) => a.sortOrder - b.sortOrder));
  },

  async listOrders(filter: OrderFilter = {}): Promise<Order[]> {
    return readDb((db) => {
      const statuses = filter.status
        ? Array.isArray(filter.status)
          ? filter.status
          : [filter.status]
        : null;
      const rows = db.orders.filter((order) => {
        if (statuses && !statuses.includes(order.status)) return false;
        if (filter.employeeId && order.employeeId !== filter.employeeId) return false;
        if (filter.customerPhone && normalisePhone(order.customerPhone) !== normalisePhone(filter.customerPhone)) {
          return false;
        }
        if (filter.from && order.createdAt < filter.from) return false;
        if (filter.to && order.createdAt > filter.to) return false;
        return true;
      });
      rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      return filter.limit ? rows.slice(0, filter.limit) : rows;
    });
  },

  async transitionOrder(input: TransitionInput): Promise<TransitionOutcome> {
    const outcome = await mutateDb((db) => {
      const order = db.orders.find((candidate) => candidate.id === input.orderId);
      if (!order) return { ok: false as const, reason: "not_found" as const };
      if (order.status !== input.from) return { ok: false as const, reason: "conflict" as const };

      const stamp = nowIso();
      order.status = input.to;
      order.updatedAt = stamp;
      const field = timestampFieldFor(input.to);
      if (field) {
        const mutable = order as unknown as Record<string, unknown>;
        if (!mutable[field]) mutable[field] = stamp;
      }
      if (input.patch) {
        Object.assign(order, omit(input.patch, ["status"]));
      }

      // GPS is only for the active delivery. Clear it centrally on every
      // terminal transition so no caller can leave the last point behind.
      if (isTerminal(input.to)) order.liveLocation = null;

      // Cancelled/rejected orders return their reserved stock exactly once.
      if ((input.to === "cancelled" || input.to === "rejected") && !order.stockRestoredAt) {
        for (const line of order.items) {
          const product = db.products.find((candidate) => candidate.id === line.productId);
          if (!product) continue;
          product.stockQty += line.qty;
          if (product.stockQty > 0) product.inStock = true;
        }
        order.stockRestoredAt = stamp;
      }

      db.orderEvents.push({
        id: makeId("evt"),
        orderId: order.id,
        fromStatus: input.from,
        toStatus: input.to,
        actor: input.actor,
        actorId: input.actorId,
        note: input.note ?? null,
        createdAt: stamp,
      });
      return { ok: true as const, order };
    });
    // Counter bridge: every order transition (staff, admin, prescription
    // review, stale-order cleanup) passes through here, so release on
    // cancelled/rejected and convert-to-sale on delivered hook in once.
    // Flag-gated and failure-safe inside bridge.ts; never fails the order.
    if (
      outcome.ok &&
      (input.to === "cancelled" || input.to === "rejected" || input.to === "delivered")
    ) {
      await handleOrderTransition(outcome.order, input.to);
    }
    return outcome;
  },

  async assignOrder(orderId: string, employeeId: string): Promise<Order | null> {
    return mutateDb((db) => {
      const order = db.orders.find((candidate) => candidate.id === orderId);
      // Only an already-accepted order without an owner can be claimed. The
      // check happens inside the write lock, so two employees cannot both win.
      if (!order || order.status !== "accepted" || order.employeeId) return null;
      const stamp = nowIso();
      order.employeeId = employeeId;
      order.updatedAt = stamp;
      db.orderEvents.push({
        id: makeId("evt"),
        orderId: order.id,
        fromStatus: "accepted",
        toStatus: "accepted",
        actor: "staff",
        actorId: employeeId,
        note: "Delivery employee assigned",
        createdAt: stamp,
      });
      return order;
    });
  },

  async updateOrder(orderId: string, patch: OrderPatch): Promise<Order | null> {
    return mutateDb((db) => {
      const order = db.orders.find((candidate) => candidate.id === orderId);
      if (!order) return null;
      Object.assign(order, omit(patch, ["status"]));
      order.updatedAt = nowIso();
      return order;
    });
  },

  /**
   * One-time claim for the admin late alert. The read and the marker write
   * happen in the same serialised mutation, so concurrent dashboard loads
   * cannot both send.
   */
  async claimLateAlert(orderId: string, now: Date = new Date()): Promise<boolean> {
    return mutateDb((db) => {
      const order = db.orders.find((candidate) => candidate.id === orderId);
      if (!order || order.lateAlertSentAt || !isLate(order, now)) return false;
      const stamp = nowIso();
      order.lateAlertSentAt = stamp;
      order.updatedAt = stamp;
      return true;
    });
  },

  async recordDeliveryOtpFailure(
    orderId: string,
    maxAttempts: number,
    lockMs: number,
  ): Promise<{ attempts: number; locked: boolean } | null> {
    return mutateDb((db) => {
      const order = db.orders.find((candidate) => candidate.id === orderId);
      if (!order) return null;
      // The cap check and the increment happen in one serialised mutation, so
      // concurrent wrong guesses cannot lose increments or exceed the cap.
      if (order.otpAttempts >= maxAttempts) {
        // A stale/expired lock is refreshed on the next wrong try (matching the
        // old re-lock behaviour) without changing the attempt count.
        if (!order.otpLockedAt || Date.parse(order.otpLockedAt) <= Date.now()) {
          order.otpLockedAt = new Date(Date.now() + lockMs).toISOString();
          order.updatedAt = nowIso();
        }
        return { attempts: order.otpAttempts, locked: true };
      }
      order.otpAttempts += 1;
      const locked = order.otpAttempts >= maxAttempts;
      if (locked) {
        order.otpLockedAt = new Date(Date.now() + lockMs).toISOString();
      }
      order.updatedAt = nowIso();
      return { attempts: order.otpAttempts, locked };
    });
  },

  async listPrescriptions(status?: Prescription["status"]): Promise<Prescription[]> {
    return readDb((db) =>
      db.prescriptions
        .filter((item) => !status || item.status === status)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    );
  },

  async reviewPrescription(
    id: string,
    status: Prescription["status"],
    reviewerId: string,
    notes: string | null,
  ): Promise<Prescription | null> {
    return mutateDb((db) => {
      const prescription = db.prescriptions.find((item) => item.id === id);
      if (!prescription) return null;
      prescription.status = status;
      prescription.reviewedBy = reviewerId;
      prescription.reviewNotes = notes;
      prescription.reviewedAt = nowIso();
      return prescription;
    });
  },

  async getEmployeeByPhone(phone: string): Promise<Employee | null> {
    const digits = phone.replace(/\D/g, "").slice(-10);
    return readDb(
      (db) => db.employees.find((employee) => employee.phone.replace(/\D/g, "").slice(-10) === digits) ?? null,
    );
  },

  async getEmployee(id: string): Promise<Employee | null> {
    return readDb((db) => db.employees.find((employee) => employee.id === id) ?? null);
  },

  async listEmployees(): Promise<Employee[]> {
    return readDb((db) => db.employees);
  },

  async createEmployee(input: NewEmployeeInput): Promise<Employee> {
    return mutateDb((db) => {
      const stamp = nowIso();
      const employee: Employee = {
        id: makeId("emp"),
        name: input.name,
        phone: input.phone,
        whatsappNumber: input.whatsappNumber,
        email: "",
        active: true,
        pinHash: input.pinHash,
        pinUpdatedAt: stamp,
        failedAttempts: 0,
        lockedUntil: null,
        lastLoginAt: null,
        sessionVersion: 0,
        createdAt: stamp,
      };
      db.employees.push(employee);
      return employee;
    });
  },

  async updateEmployee(id: string, patch: Partial<Employee>): Promise<Employee | null> {
    return mutateDb((db) => {
      const employee = db.employees.find((item) => item.id === id);
      if (!employee) return null;
      Object.assign(employee, omit(patch, ["id", "createdAt"]));
      return employee;
    });
  },

  async updateLoginState(
    kind: "staff" | "admin",
    id: string,
    patch: { failedAttempts?: number; lockedUntil?: string | null; lastLoginAt?: string | null },
  ): Promise<void> {
    await mutateDb((db) => {
      const row =
        kind === "staff"
          ? db.employees.find((item) => item.id === id)
          : db.adminUsers.find((item) => item.id === id);
      if (row) Object.assign(row, patch);
    });
  },

  async getAdminByEmail(email: string): Promise<AdminUser | null> {
    const needle = email.trim().toLowerCase();
    return readDb((db) => db.adminUsers.find((admin) => admin.email.toLowerCase() === needle) ?? null);
  },

  async getAdminByPhone(phone: string): Promise<AdminUser | null> {
    const digits = phone.replace(/\D/g, "").slice(-10);
    return readDb(
      (db) => db.adminUsers.find((admin) => admin.phone.replace(/\D/g, "").slice(-10) === digits) ?? null,
    );
  },

  async createAdminChallenge(input: Omit<AdminChallenge, "attempts" | "createdAt">): Promise<AdminChallenge> {
    return mutateDb((db) => {
      const challenge: AdminChallenge = { ...input, attempts: 0, createdAt: nowIso() };
      db.adminChallenges.push(challenge);
      return challenge;
    });
  },

  async getAdminChallenge(id: string): Promise<AdminChallenge | null> {
    return readDb((db) => db.adminChallenges.find((item) => item.id === id) ?? null);
  },

  async updateAdminChallenge(id: string, patch: Partial<AdminChallenge>): Promise<AdminChallenge | null> {
    return mutateDb((db) => {
      const challenge = db.adminChallenges.find((item) => item.id === id);
      if (!challenge) return null;
      Object.assign(challenge, omit(patch, ["id", "createdAt"]));
      return challenge;
    });
  },

  async incrementAdminChallengeAttempts(
    id: string,
    maxAttempts: number,
  ): Promise<{ attempts: number; allowed: boolean } | null> {
    return mutateDb((db) => {
      const challenge = db.adminChallenges.find((item) => item.id === id);
      if (!challenge) return null;
      // Check + increment under the serialised write lock. Once the cap is
      // reached, later requests are rejected without changing the counter.
      if (challenge.attempts >= maxAttempts) {
        return { attempts: challenge.attempts, allowed: false };
      }
      challenge.attempts += 1;
      return { attempts: challenge.attempts, allowed: true };
    });
  },

  async getAdmin(id: string): Promise<AdminUser | null> {
    return readDb((db) => db.adminUsers.find((admin) => admin.id === id) ?? null);
  },

  async listAdmins(): Promise<AdminUser[]> {
    return readDb((db) => [...db.adminUsers]);
  },

  async createAdminIfNone(admin: AdminUser): Promise<AdminUser | null> {
    return mutateDb((db) => {
      // Check + insert under the serialised write lock: exactly one of two
      // concurrent setup commands can win.
      if (db.adminUsers.length > 0) return null;
      // Encrypt the authenticator seed before it reaches the JSON/Postgres
      // row. Return the caller's unsealed object so a setup flow can still use
      // the secret it just generated; every later read goes through getAdmin.
      db.adminUsers.push({ ...admin, totpSecret: sealTotpSecret(admin.totpSecret) });
      return admin;
    });
  },

  async updateAdmin(id: string, patch: Partial<AdminUser>): Promise<AdminUser | null> {
    return mutateDb((db) => {
      const admin = db.adminUsers.find((item) => item.id === id);
      if (!admin) return null;
      const next = omit(patch, ["id", "createdAt"]);
      if (typeof next.totpSecret === "string") {
        next.totpSecret = sealTotpSecret(next.totpSecret);
      }
      Object.assign(admin, next);
      return admin;
    });
  },

  async consumeAdminRecoveryCode(adminId: string, hash: string): Promise<boolean> {
    return mutateDb((db) => {
      const admin = db.adminUsers.find((item) => item.id === adminId);
      if (!admin) return false;
      const index = admin.recoveryCodeHashes.indexOf(hash);
      if (index < 0) return false;
      // Splice inside the write lock: exactly one concurrent request wins.
      admin.recoveryCodeHashes.splice(index, 1);
      return true;
    });
  },

  async createAdminSession(input: AdminSession): Promise<AdminSession> {
    return mutateDb((db) => {
      db.adminSessions.push(input);
      return input;
    });
  },

  async getAdminSession(id: string): Promise<AdminSession | null> {
    return readDb((db) => db.adminSessions.find((session) => session.id === id) ?? null);
  },

  async listAdminSessions(adminId: string): Promise<AdminSession[]> {
    return readDb((db) =>
      db.adminSessions
        .filter((session) => session.adminId === adminId)
        .sort((a, b) => Date.parse(b.lastSeenAt) - Date.parse(a.lastSeenAt)),
    );
  },

  async touchAdminSession(id: string, lastSeenAt: string): Promise<AdminSession | null> {
    return mutateDb((db) => {
      const session = db.adminSessions.find((item) => item.id === id);
      if (!session || session.revokedAt) return null;
      session.lastSeenAt = lastSeenAt;
      return session;
    });
  },

  async revokeAdminSession(id: string, adminId: string): Promise<boolean> {
    return mutateDb((db) => {
      const session = db.adminSessions.find(
        (item) => item.id === id && item.adminId === adminId,
      );
      if (!session || session.revokedAt) return false;
      session.revokedAt = nowIso();
      return true;
    });
  },

  async revokeOtherAdminSessions(adminId: string, keepId: string | null): Promise<number> {
    return mutateDb((db) => {
      const at = nowIso();
      let revoked = 0;
      for (const session of db.adminSessions) {
        if (session.adminId !== adminId || session.revokedAt) continue;
        if (keepId && session.id === keepId) continue;
        session.revokedAt = at;
        revoked += 1;
      }
      return revoked;
    });
  },

  async activeShift(employeeId: string): Promise<Shift | null> {
    return readDb(
      (db) =>
        db.shifts.find((shift) => shift.employeeId === employeeId && shift.endedAt === null) ?? null,
    );
  },

  async startShift(employeeId: string): Promise<Shift> {
    return mutateDb((db) => {
      const existing = db.shifts.find(
        (shift) => shift.employeeId === employeeId && shift.endedAt === null,
      );
      if (existing) return existing;
      const shift: Shift = {
        id: makeId("shift"),
        employeeId,
        startedAt: nowIso(),
        endedAt: null,
        note: null,
        createdAt: nowIso(),
      };
      db.shifts.push(shift);
      return shift;
    });
  },

  async endShift(employeeId: string): Promise<Shift | null> {
    return mutateDb((db) => {
      const shift = db.shifts.find(
        (item) => item.employeeId === employeeId && item.endedAt === null,
      );
      if (!shift) return null;
      shift.endedAt = nowIso();
      return shift;
    });
  },

  async listShifts(employeeId?: string, limit = 30): Promise<Shift[]> {
    return readDb((db) =>
      db.shifts
        .filter((shift) => !employeeId || shift.employeeId === employeeId)
        .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
        .slice(0, limit),
    );
  },

  async createProduct(input: NewProductInput): Promise<Product> {
    return mutateDb((db) => {
      const product: Product = {
        id: makeId("prd"),
        slug: input.slug,
        name: input.name,
        categoryId: input.categoryId,
        description: input.description,
        price: input.price,
        mrp: input.mrp,
        imageUrl: input.imageUrl ?? null,
        imageFit: input.imageFit ?? "contain",
        imagePosition: input.imagePosition ?? "center",
        tags: tagsForProduct(input.name, "shop"),
        unit: input.unit,
        inStock: input.inStock,
        stockQty: input.stockQty,
        isBestseller: input.isBestseller,
        rxRequired: input.rxRequired,
        isPlaceholder: false,
        archived: false,
        createdAt: nowIso(),
      };
      db.products.push(product);
      return product;
    });
  },

  async updateProduct(id: string, patch: Partial<Product>): Promise<Product | null> {
    return mutateDb((db) => {
      const product = db.products.find((item) => item.id === id);
      if (!product) return null;
      const safe = omit(patch, ["id", "createdAt"]);
      // Image display options travel with imageUrl. Object.assign persists them
      // verbatim; guard the values so a bad patch cannot write unsafe CSS.
      if (safe.imageFit !== undefined && safe.imageFit !== "cover" && safe.imageFit !== "contain") {
        delete safe.imageFit;
      }
      if (typeof safe.imagePosition === "string") {
        safe.imagePosition = safe.imagePosition.trim() || "center";
      }
      Object.assign(product, safe);
      if (Object.keys(safe).length > 0) product.isPlaceholder = false;
      // An archived product must not stay in the curated home hero, where it
      // would silently shrink the 2x2 showcase.
      if (safe.archived === true && Array.isArray(db.settings.heroProductIds)) {
        db.settings.heroProductIds = db.settings.heroProductIds.filter((heroId) => heroId !== id);
      }
      return product;
    });
  },

  async deleteProduct(id: string): Promise<boolean> {
    return mutateDb((db) => {
      const before = db.products.length;
      db.products = db.products.filter((product) => product.id !== id);
      if (Array.isArray(db.settings.heroProductIds)) {
        db.settings.heroProductIds = db.settings.heroProductIds.filter(
          (productId) => productId !== id,
        );
      }
      return db.products.length < before;
    });
  },

  async getHostel(id: string): Promise<Hostel | null> {
    return readDb((db) => db.hostels.find((hostel) => hostel.id === id) ?? null);
  },

  async createHostel(input: NewHostelInput): Promise<Hostel> {
    return mutateDb((db) => {
      const sortOrder = db.hostels.reduce((max, hostel) => Math.max(max, hostel.sortOrder), 0) + 1;
      const hostel: Hostel = {
        id: input.id,
        name: input.name,
        gender: input.gender,
        // New hostels go live immediately; owners hide one with active: false.
        active: true,
        roomDeliveryEnabled: input.roomDeliveryEnabled,
        // Room delivery and the default handoff must never contradict each other.
        defaultHandoff: input.roomDeliveryEnabled ? "room" : "gate",
        floors: input.floors,
        roomMin: input.roomMin,
        roomMax: input.roomMax,
        sortOrder,
      };
      db.hostels.push(hostel);
      return hostel;
    });
  },

  async deleteHostel(id: string): Promise<boolean> {
    return mutateDb((db) => {
      // Order history stores the hostel id as plain text. Removing a hostel that
      // orders still reference would orphan that history, so refuse instead.
      if (db.orders.some((order) => order.hostelId === id)) return false;
      const before = db.hostels.length;
      db.hostels = db.hostels.filter((hostel) => hostel.id !== id);
      return db.hostels.length < before;
    });
  },

  async updateHostel(id: string, patch: Partial<Hostel>): Promise<Hostel | null> {
    return mutateDb((db) => {
      const hostel = db.hostels.find((item) => item.id === id);
      if (!hostel) return null;
      const next: Partial<Hostel> = { ...patch };
      // Room delivery and the default handoff must never contradict each other.
      // Disabling room delivery always sends the customer to the gate; asking
      // for room delivery as the default re-enables it explicitly.
      if (next.roomDeliveryEnabled === false) next.defaultHandoff = "gate";
      if (next.defaultHandoff === "room" && next.roomDeliveryEnabled !== false) {
        next.roomDeliveryEnabled = true;
      }
      Object.assign(hostel, next);
      return hostel;
    });
  },

  async updateSettings(patch: Partial<Settings>): Promise<Settings> {
    return mutateDb((db) => {
      const next: Partial<Settings> = { ...patch };
      if (Array.isArray(patch.heroProductIds)) {
        // Route validation is the primary guard; keep the stored selection free
        // of duplicates and deleted products for older callers too.
        const known = new Set(db.products.map((product) => product.id));
        next.heroProductIds = [
          ...new Set(
            patch.heroProductIds
              .map((id) => id.trim())
              .filter((id) => id.length > 0 && known.has(id)),
          ),
        ];
      }
      if (patch.storefrontCopy) {
        next.storefrontCopy = { ...db.settings.storefrontCopy, ...patch.storefrontCopy };
      }
      Object.assign(db.settings, next);
      return normaliseSettings(db.settings);
    });
  },

  async listBlockedPhones(): Promise<BlockedPhone[]> {
    return readDb((db) => db.blockedPhones);
  },

  async setPhoneBlocked(phone: string, blocked: boolean, reason?: string, by?: string): Promise<void> {
    await mutateDb((db) => {
      const digits = phone.replace(/\D/g, "").slice(-10);
      db.blockedPhones = db.blockedPhones.filter((item) => item.phone.slice(-10) !== digits);
      if (blocked) {
        const entry: BlockedPhone = {
          phone: digits,
          reason: reason?.trim() || "Blocked by the shop owner.",
          blockedBy: by ?? "admin",
          createdAt: nowIso(),
        };
        db.blockedPhones.push(entry);
      }
    });
  },

  async appendAudit(input: NewAuditInput): Promise<AuditLog> {
    return mutateDb((db) => {
      const log: AuditLog = {
        id: makeId("aud"),
        actorId: input.actorId,
        actorRole: input.actorRole,
        action: input.action,
        targetType: input.targetType ?? null,
        targetId: input.targetId ?? null,
        detail: input.detail ?? "",
        ip: input.ip ?? null,
        createdAt: nowIso(),
      };
      db.auditLogs.push(log);
      return log;
    });
  },

  async listAudit(limit = 100): Promise<AuditLog[]> {
    return readDb((db) =>
      [...db.auditLogs].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit),
    );
  },

  async listNotificationLogs(orderId?: string): Promise<NotificationLog[]> {
    return readDb((db) =>
      db.notificationLogs
        .filter((log) => !orderId || log.orderId === orderId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    );
  },

  async getReferralByCode(code: string): Promise<Referral | null> {
    const wanted = code.trim().toUpperCase();
    return readDb((db) => {
      const referral = db.referrals.find((item) => item.code === wanted);
      return referral ? withStreakDefaults(referral) : null;
    });
  },

  async getReferralByPhone(phone: string): Promise<Referral | null> {
    const digits = normalisePhone(phone);
    return readDb((db) => {
      const referral = db.referrals.find((item) => item.ownerPhone === digits);
      return referral ? withStreakDefaults(referral) : null;
    });
  },

  async createReferral(input: { code: string; ownerPhone: string; ownerName: string }): Promise<Referral> {
    return mutateDb((db) => {
      const ownerPhone = input.ownerPhone.replace(/\D/g, "").slice(-10);
      const existing = db.referrals.find((item) => item.ownerPhone === ownerPhone);
      if (existing) return existing;
      const stamp = nowIso();
      const referral: Referral = {
        code: input.code.trim().toUpperCase(),
        ownerPhone,
        ownerName: input.ownerName.trim(),
        creditPaise: 0,
        uses: 0,
        streakAwardedWeeks: [],
        createdAt: stamp,
        updatedAt: stamp,
      };
      db.referrals.push(referral);
      return referral;
    });
  },

  async listReferrals(): Promise<Referral[]> {
    return readDb((db) =>
      [...db.referrals].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    );
  },

  async listReferralUses(): Promise<ReferralUse[]> {
    return readDb((db) =>
      [...db.referralUses].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    );
  },

  async hasReferralUseForPhone(phone: string): Promise<boolean> {
    const digits = phone.replace(/\D/g, "").slice(-10);
    return readDb((db) => db.referralUses.some((use) => use.friendPhone === digits));
  },

  async settleReferralUse(
    input: NewReferralUseInput,
  ): Promise<{ referral: Referral; use: ReferralUse } | null> {
    return mutateDb((db) => {
      const code = input.code.trim().toUpperCase();
      const referral = db.referrals.find((item) => item.code === code);
      if (!referral) return null;
      const friendPhone = input.friendPhone.replace(/\D/g, "").slice(-10);
      if (referral.ownerPhone === friendPhone) return null;

      const existing = db.referralUses.find((use) => use.orderId === input.orderId);
      if (existing) return { referral, use: existing };

      const stamp = nowIso();
      const use: ReferralUse = {
        id: makeId("ref"),
        code,
        friendPhone,
        orderId: input.orderId,
        discountPaise: input.discountPaise,
        creditPaise: input.creditPaise,
        createdAt: stamp,
      };
      db.referralUses.push(use);
      referral.uses += 1;
      referral.creditPaise += input.creditPaise;
      referral.updatedAt = stamp;
      return { referral, use };
    });
  },

  async reverseReferralUse(orderId: string): Promise<Referral | null> {
    return mutateDb((db) => {
      const index = db.referralUses.findIndex((use) => use.orderId === orderId);
      if (index < 0) return null;
      const [use] = db.referralUses.splice(index, 1);
      if (!use) return null;
      const referrer = db.referrals.find((item) => item.code === use.code);
      if (!referrer) return null;
      referrer.uses = Math.max(0, referrer.uses - 1);
      referrer.creditPaise = Math.max(0, referrer.creditPaise - use.creditPaise);
      referrer.updatedAt = nowIso();
      return referrer;
    });
  },

  async adjustReferralCredit(phone: string, deltaPaise: number): Promise<Referral | null> {
    const digits = phone.replace(/\D/g, "").slice(-10);
    return mutateDb((db) => {
      const referral = db.referrals.find((item) => item.ownerPhone === digits);
      if (!referral) return null;
      referral.creditPaise = Math.max(0, referral.creditPaise + deltaPaise);
      referral.updatedAt = nowIso();
      return referral;
    });
  },

  async awardStreakReward(
    phone: string,
    weekKey: string,
    amountPaise: number,
  ): Promise<Referral | null> {
    const digits = normalisePhone(phone);
    if (digits.length !== 10 || !isValidIsoWeekKey(weekKey)) return null;
    if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) return null;
    return mutateDb((db) => {
      const referral = db.referrals.find((item) => item.ownerPhone === digits);
      if (!referral) return null;
      withStreakDefaults(referral);
      // Idempotency: one reward per ISO week, even if delivery is retried.
      if (referral.streakAwardedWeeks.includes(weekKey)) return referral;
      referral.creditPaise += amountPaise;
      referral.streakAwardedWeeks.push(weekKey);
      referral.updatedAt = nowIso();
      return referral;
    });
  },

  async upsertPushSubscription(input: PushSubscriptionInput): Promise<PushSubscriptionRecord> {
    return mutateDb((db) => {
      const stamp = nowIso();
      const topics = input.topics?.length ? input.topics : (["order"] as const);
      const existing = db.pushSubscriptions.find((item) => item.endpoint === input.endpoint);
      if (existing) {
        existing.keys = input.keys;
        existing.topics = [...new Set([...existing.topics, ...topics])];
        existing.userAgent = input.userAgent ?? existing.userAgent;
        existing.updatedAt = stamp;
        if (input.orderId && !existing.orderIds.includes(input.orderId)) {
          existing.orderIds.push(input.orderId);
        }
        return existing;
      }
      const record: PushSubscriptionRecord = {
        id: makeId("push"),
        endpoint: input.endpoint,
        keys: input.keys,
        orderIds: input.orderId ? [input.orderId] : [],
        topics: [...new Set(topics)],
        userAgent: input.userAgent ?? null,
        createdAt: stamp,
        updatedAt: stamp,
        lastSuccessAt: null,
        failureCount: 0,
      };
      db.pushSubscriptions.push(record);
      return record;
    });
  },

  async removePushSubscription(endpoint: string): Promise<void> {
    await mutateDb((db) => {
      db.pushSubscriptions = db.pushSubscriptions.filter((item) => item.endpoint !== endpoint);
    });
  },

  async listPushSubscriptions(): Promise<PushSubscriptionRecord[]> {
    return readDb((db) => [...db.pushSubscriptions]);
  },

  async markPushResult(id: string, ok: boolean): Promise<void> {
    await mutateDb((db) => {
      const record = db.pushSubscriptions.find((item) => item.id === id);
      if (!record) return;
      record.updatedAt = nowIso();
      if (ok) {
        record.lastSuccessAt = record.updatedAt;
        record.failureCount = 0;
      } else {
        record.failureCount += 1;
      }
    });
  },

  async resetForTests(): Promise<void> {
    await resetDb();
  },
};
