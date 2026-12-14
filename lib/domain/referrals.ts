/**
 * Referral rewards are fixed, integer paise amounts. No floating point money.
 * The friend saves ₹20 on their first order; the referrer earns ₹20 in Campus
 * Coins the moment that order is placed.
 */
export const REFERRAL_DISCOUNT_PAISE = 2000;
export const REFERRAL_CREDIT_PAISE = 2000;
/** Campus Coins: three consecutive weeks of orders unlocks Rs.20 credit. */
export const STREAK_REWARD_PAISE = 2000;
export const STREAK_REQUIRED_WEEKS = 3;

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const DAY_MS = 86_400_000;
const ISO_WEEK_KEY = /^\d{4}-W\d{2}$/;

export function isValidIsoWeekKey(key: string): boolean {
  if (!ISO_WEEK_KEY.test(key)) return false;
  const week = Number(key.slice(6));
  return week >= 1 && week <= 53;
}

/**
 * ISO week key such as "2026-W48". Weeks start on Monday and week 1 is the week
 * containing 4 January. All math is UTC so the key never depends on the server's
 * local timezone.
 */
export function isoWeekKey(input: Date | string | number): string {
  const date = input instanceof Date ? input : new Date(input);
  const time = date.getTime();
  if (!Number.isFinite(time)) return "";
  const thursday = new Date(time);
  thursday.setUTCDate(thursday.getUTCDate() + 4 - (thursday.getUTCDay() || 7));
  const yearStart = Date.UTC(thursday.getUTCFullYear(), 0, 1);
  const week = Math.ceil((thursday.getTime() - yearStart) / (7 * DAY_MS) + 1 / 7);
  return `${thursday.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

/** Move an ISO week key by whole weeks, e.g. "2026-W01" - 1 -> "2025-W52". */
export function weekKeyOffset(key: string, weeks: number): string {
  if (!isValidIsoWeekKey(key) || !Number.isInteger(weeks)) return "";
  const year = Number(key.slice(0, 4));
  const week = Number(key.slice(6));
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const weekOneMonday = jan4.getTime() - ((jan4.getUTCDay() || 7) - 1) * DAY_MS;
  const monday = new Date(weekOneMonday + (week - 1 + weeks) * 7 * DAY_MS);
  return isoWeekKey(monday);
}

/** Pure streak counter: length of the unbroken run of weeks ending at the latest key. */
export function consecutiveWeekCount(keys: string[]): number {
  const unique = new Set(keys.filter((key) => isValidIsoWeekKey(key)));
  const ordered = [...unique].sort().reverse();
  if (ordered.length === 0) return 0;
  let count = 1;
  for (let index = 1; index < ordered.length; index += 1) {
    if (ordered[index] !== weekKeyOffset(ordered[index - 1], -1)) break;
    count += 1;
  }
  return count;
}

export function normalisePhone(raw: string): string {
  return raw.replace(/\D/g, "").slice(-10);
}

export function normaliseReferralCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, "");
}

export function isValidReferralCode(code: string): boolean {
  return /^CDM-[A-Z2-9]{6}$/.test(code);
}

/** Unambiguous, human-shareable code. Server-only. */
export function makeReferralCode(): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  let tail = "";
  for (const byte of bytes) tail += ALPHABET[byte % ALPHABET.length];
  return `CDM-${tail}`;
}
