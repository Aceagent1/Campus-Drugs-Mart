import { getRepositories } from "@/lib/adapters";
import {
  consecutiveWeekCount,
  isoWeekKey,
  isValidReferralCode,
  normalisePhone,
  normaliseReferralCode,
  REFERRAL_DISCOUNT_PAISE,
  STREAK_REQUIRED_WEEKS,
  STREAK_REWARD_PAISE,
  makeReferralCode,
} from "@/lib/domain/referrals";
import type { Order, Referral } from "@/types";

export interface ReferralValidation {
  ok: boolean;
  code: string | null;
  discountPaise: number;
  message: string;
}

export interface ReferralPlan {
  codeUsed: string | null;
  discountPaise: number;
  creditUsedPaise: number;
}

const NO_PLAN: ReferralPlan = { codeUsed: null, discountPaise: 0, creditUsedPaise: 0 };

/** A code exists as soon as that phone places its first order. */
export async function ensureReferralForPhone(phone: string, name: string): Promise<Referral | null> {
  const repos = getRepositories();
  const digits = normalisePhone(phone);
  if (digits.length !== 10) return null;
  const existing = await repos.getReferralByPhone(digits);
  if (existing) return existing;

  for (let attempt = 0; attempt < 8; attempt += 1) {
    const code = makeReferralCode();
    if (await repos.getReferralByCode(code)) continue;
    return await repos.createReferral({ code, ownerPhone: digits, ownerName: name.trim() });
  }
  return null;
}

export interface ReferralOverview {
  code: string | null;
  creditPaise: number;
  uses: number;
  /** length of the current unbroken run of weeks with delivered orders */
  streakWeeks: number;
  awardedWeeks: string[];
}

/**
 * Unique ISO weeks in which this customer placed or received a delivered order.
 * Future keys are ignored so a stray timestamp cannot inflate the streak.
 */
async function deliveredWeekKeys(phone: string): Promise<string[]> {
  const digits = normalisePhone(phone);
  if (digits.length !== 10) return [];
  try {
    const currentWeek = isoWeekKey(new Date());
    const orders = await getRepositories().listOrders({ status: "delivered" });
    const keys = new Set<string>();
    for (const order of orders) {
      if (normalisePhone(order.customerPhone) !== digits) continue;
      for (const stamp of [order.createdAt, order.deliveredAt]) {
        const key = isoWeekKey(stamp ?? "");
        if (key && key <= currentWeek) keys.add(key);
      }
    }
    return [...keys];
  } catch (error) {
    console.error("[referrals] could not compute streak weeks", error);
    return [];
  }
}

export async function referralOverview(phone: string): Promise<ReferralOverview | null> {
  const referral = await getRepositories().getReferralByPhone(normalisePhone(phone));
  if (!referral) return null;
  const weeks = await deliveredWeekKeys(phone);
  return {
    code: referral.code,
    creditPaise: referral.creditPaise,
    uses: referral.uses,
    streakWeeks: consecutiveWeekCount(weeks),
    awardedWeeks: [...(Array.isArray(referral.streakAwardedWeeks) ? referral.streakAwardedWeeks : [])],
  };
}

export async function validateReferralCode(rawCode: string, phone: string): Promise<ReferralValidation> {
  const code = normaliseReferralCode(rawCode);
  if (!isValidReferralCode(code)) {
    return { ok: false, code: null, discountPaise: 0, message: "Enter a code like CDM-AB12CD." };
  }
  const repos = getRepositories();
  const referral = await repos.getReferralByCode(code);
  if (!referral) {
    return { ok: false, code: null, discountPaise: 0, message: "That referral code was not found." };
  }
  const digits = normalisePhone(phone);
  if (referral.ownerPhone === digits) {
    return { ok: false, code: null, discountPaise: 0, message: "That is your own code. Share it with a friend." };
  }
  if (await repos.hasReferralUseForPhone(digits)) {
    return {
      ok: false,
      code: null,
      discountPaise: 0,
      message: "A referral discount has already been used on this number.",
    };
  }
  return {
    ok: true,
    code,
    discountPaise: REFERRAL_DISCOUNT_PAISE,
    message: "Referral applied. You saved Rs.20.",
  };
}

/** Decide discounts before pricing the order. Never trust a client-supplied amount. */
export async function planReferralPricing(
  phone: string,
  rawCode: string | null,
  maxPaise: number,
): Promise<ReferralPlan> {
  if (maxPaise <= 0) return NO_PLAN;
  const digits = normalisePhone(phone);

  if (rawCode && rawCode.trim().length > 0) {
    const checked = await validateReferralCode(rawCode, phone);
    if (checked.ok && checked.code) {
      return {
        codeUsed: checked.code,
        discountPaise: Math.min(checked.discountPaise, maxPaise),
        creditUsedPaise: 0,
      };
    }
  }

  const own = await getRepositories().getReferralByPhone(digits);
  if (own && own.creditPaise > 0) {
    return {
      codeUsed: null,
      discountPaise: 0,
      creditUsedPaise: Math.min(own.creditPaise, maxPaise),
    };
  }
  return NO_PLAN;
}

/**
 * A cancelled order gives the referrer's coins back. The friend's referral use
 * is removed so they can still use a code on a future first order. The reward
 * itself is granted atomically with the order in the adapter.
 */
export async function reverseReferralOnCancel(order: Order): Promise<void> {
  if (!order.referralCodeUsed) return;
  try {
    await getRepositories().reverseReferralUse(order.id);
  } catch (error) {
    console.error("[referrals] could not reverse referral", error);
  }
}

/**
 * Campus Coins: a customer with orders in three consecutive ISO weeks earns
 * Rs.20 of spendable credit, once per week. Delivery must never fail because of
 * a reward bookkeeping error, so this function always swallows its own errors.
 */
export async function awardStreakForDelivery(order: Order): Promise<void> {
  try {
    const digits = normalisePhone(order.customerPhone);
    if (digits.length !== 10) return;
    const currentWeek = isoWeekKey(new Date());
    if (!currentWeek) return;

    const weeks = await deliveredWeekKeys(digits);
    // The streak has to reach the week in which this delivery happens.
    if (!weeks.includes(currentWeek)) return;
    if (consecutiveWeekCount(weeks) < STREAK_REQUIRED_WEEKS) return;

    const repos = getRepositories();
    const referral = await repos.getReferralByPhone(digits);
    if (!referral) return;
    const awarded = Array.isArray(referral.streakAwardedWeeks) ? referral.streakAwardedWeeks : [];
    if (awarded.includes(currentWeek)) return;

    await repos.awardStreakReward(digits, currentWeek, STREAK_REWARD_PAISE);
  } catch (error) {
    console.error("[referrals] could not award streak reward", error);
  }
}

/** A cancelled order that spent the customer's own credit gives it back. */
export async function refundReferralCredit(order: Order): Promise<void> {
  if (!order.referralCreditUsed) return;
  try {
    await getRepositories().adjustReferralCredit(order.customerPhone, order.referralCreditUsed);
  } catch (error) {
    console.error("[referrals] could not refund credit", error);
  }
}
