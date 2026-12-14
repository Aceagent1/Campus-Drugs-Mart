/**
 * Student-first catalogue ranking.
 *
 * The shop is used by hostel students, so a flat "A to Z" or "newest first"
 * catalogue buries the things they actually want (Maggi, chips, chocolate,
 * face wash) under shampoo and knee caps. This module gives every product a
 * deterministic priority score:
 *
 *   category base + useful keywords + small popularity bonus - boring penalties
 *
 * It is pure and side-effect free so the server and client can both use it,
 * and the comparator always falls back to the product name for stable ties.
 */

/** The small slice of Product the ranker needs. Keeps it easy to unit test. */
export interface StudentRankableProduct {
  name: string;
  categoryId?: string;
  isBestseller?: boolean;
  salesCount?: number;
}

/** Category priority, highest first. Matches both names and slugs. */
const CATEGORY_BASE_SCORES: { needle: string; score: number }[] = [
  { needle: "snacks drinks", score: 58 },
  { needle: "snack", score: 58 },
  { needle: "skincare", score: 54 },
  { needle: "skin care", score: 54 },
  { needle: "personal care", score: 18 },
  { needle: "daily needs", score: 8 },
  { needle: "health wellness", score: 4 },
  { needle: "medicine", score: 0 },
];

/** Unknown categories sit near the end, just above medicines. */
const UNKNOWN_CATEGORY_SCORE = 2;

function canonical(value: string): string {
  return value
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/\band\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Base priority for a category name or slug.
 *
 * Examples: "Snacks & Drinks" and "snacks-drinks" both return 58, while
 * "Medicines" / "medicines-otc" return 0.
 */
export function studentPriority(categoryName: string): number {
  const key = canonical(categoryName);
  if (!key) return UNKNOWN_CATEGORY_SCORE;

  for (const { needle, score } of CATEGORY_BASE_SCORES) {
    if (key === needle || key.includes(needle)) return score;
  }
  return UNKNOWN_CATEGORY_SCORE;
}

interface KeywordRule {
  boost: number;
  terms: string[];
}

/** Hostel fuel, famous skincare and quick treats, strongest first. */
const KEYWORD_RULES: KeywordRule[] = [
  { boost: 36, terms: ["maggi"] },
  { boost: 30, terms: ["noodles", "noodle", "cuppa mania"] },
  { boost: 50, terms: ["lays", "lay s"] },
  { boost: 30, terms: ["kurkure"] },
  { boost: 28, terms: ["pringles"] },
  { boost: 28, terms: ["chips", "crisps"] },
  { boost: 18, terms: ["namkeen", "bhujia", "mixture"] },
  { boost: 10, terms: ["masala"] },
  { boost: 30, terms: ["chocolate", "cadbury"] },
  {
    boost: 30,
    terms: ["dairy milk", "kitkat", "oreo", "snickers", "munch", "5 star", "perk", "fuse"],
  },
  { boost: 22, terms: ["biscuit", "cookie"] },
  { boost: 24, terms: ["cake", "croissant", "wafer"] },
  { boost: 26, terms: ["pilgrim"] },
  { boost: 26, terms: ["mamaearth", "mama earth"] },
  { boost: 26, terms: ["dot key", "dot and key"] },
  { boost: 22, terms: ["face wash", "facewash"] },
  { boost: 24, terms: ["sunscreen", "sun screen"] },
  { boost: 22, terms: ["serum"] },
  { boost: 20, terms: ["moisturiser", "moisturizer"] },
  { boost: 14, terms: ["scrub"] },
  { boost: 18, terms: ["coffee"] },
];

interface PenaltyRule {
  penalty: number;
  pattern: RegExp;
}

/**
 * Bulk variants are the least useful cards in the catalogue: five shower-gel
 * colours and "variant 1/2/3" rows should not outrank real products.
 */
const PENALTY_RULES: PenaltyRule[] = [
  { penalty: 16, pattern: /shower\s*gel|body\s*wash/i },
  { penalty: 18, pattern: /\([^)]*\bvariants?\b/i },
  {
    penalty: 8,
    pattern: /\(\s*(?:green|blue|purple|yellow|orange|red|pink|teal|black|white|gold|silver)\s*\)/i,
  },
];

interface NormalisedName {
  words: string;
  compact: string;
}

function normaliseName(name: string): NormalisedName {
  const words = canonical(name);
  return { words, compact: words.replace(/\s+/g, "") };
}

function matchesTerm(name: NormalisedName, term: string): boolean {
  const needle = canonical(term);
  if (!needle) return false;

  // Multi-word phrases ("dairy milk", "5 star") match as whole phrases.
  if (needle.includes(" ")) {
    if (` ${name.words} `.includes(` ${needle} `)) return true;
    const compactNeedle = needle.replace(/\s+/g, "");
    return compactNeedle.length > 0 && name.compact.includes(compactNeedle);
  }

  // Very short tokens ("spf", "5") must be present as a full word.
  if (needle.length <= 3) {
    return ` ${name.words} `.includes(` ${needle} `);
  }

  // Compacting handles plurals and apostrophes: "Lay's" -> "lays",
  // "biscuits" -> matches "biscuit".
  return name.compact.includes(needle);
}

function popularityBonus(product: StudentRankableProduct): number {
  const bestseller = product.isBestseller ? 6 : 0;
  const sales = Math.max(0, product.salesCount ?? 0);
  const sold = Math.min(6, Math.floor(Math.log2(1 + sales)));
  return bestseller + sold;
}

function studentScore(product: StudentRankableProduct, categoryName: string): number {
  const name = normaliseName(product.name);
  let score = studentPriority(categoryName);

  for (const rule of KEYWORD_RULES) {
    if (rule.terms.some((term) => matchesTerm(name, term))) score += rule.boost;
  }

  score += popularityBonus(product);

  for (const rule of PENALTY_RULES) {
    if (rule.pattern.test(product.name)) score -= rule.penalty;
  }

  return score;
}

/** Deterministic, locale-independent name ordering for ties. */
function compareProductNames(a: string, b: string): number {
  const left = a.trim().toLowerCase();
  const right = b.trim().toLowerCase();
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

/**
 * Comparator for student picks: higher score first, then product name.
 *
 * `categoryNameOf` maps a product to its category name (or slug). Pass a map
 * lookup from the catalogue so sorting stays cheap and each product is scored
 * against the same category list the UI shows.
 */
export function compareStudentPicks<T extends StudentRankableProduct>(
  a: T,
  b: T,
  categoryNameOf: (product: T) => string,
): number {
  const scoreDiff =
    studentScore(b, categoryNameOf(b)) - studentScore(a, categoryNameOf(a));
  if (scoreDiff !== 0) return scoreDiff;
  return compareProductNames(a.name, b.name);
}
