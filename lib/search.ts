/**
 * Intent-aware product search.
 *
 * A plain substring match misses "chocolate" when a product is called
 * "Cadbury Dairy Milk", and "hot" when a product is "Lay's Magic Masala".
 * This module expands a query with a small curated synonym map and tags every
 * seed product at build time so the same words are searchable.
 */
import type { Product } from "@/types";

const SYNONYM_GROUPS: string[][] = [
  ["hot", "spicy", "masala", "chilli", "chile", "pepper", "fiery", "chatpata"],
  ["chocolate", "cadbury", "kitkat", "oreo", "5 star", "perk", "dairy milk", "silk", "cocoa", "fuse", "gems"],
  ["biscuit", "cookie", "parle", "britannia", "monaco", "good day", "marie", "bourbon", "magix"],
  ["chips", "crisps", "lay", "lays", "kurkure", "dorito", "pringle", "cheeto", "potato", "namkeen", "bhujia", "sev"],
  ["snack", "snacks", "munchies", "mixture", "chivda", "namkeen"],
  ["sweet", "sweets", "mithai", "chocolate", "candy", "toffee", "gems"],
  ["medicine", "medicines", "tablet", "tablets", "capsule", "paracetamol", "dolo", "crocin", "calpol", "rx", "antibiotic"],
  ["skincare", "skin", "cream", "lotion", "serum", "sunscreen", "facewash", "moisturiser", "gel"],
  ["personal", "hygiene", "shampoo", "soap", "pad", "sanitary", "deodorant", "toothpaste"],
  ["drink", "drinks", "beverage", "cola", "cold drink", "juice", "soda", "coke", "pepsi", "sprite", "fanta"],
  ["breakfast", "cereal", "bread", "jam", "honey"],
  ["energy", "protein", "vitamin", "health", "wellness", "supplement"],
];

/**
 * Curated same-intent groups. A query hitting one keyword also surfaces the
 * other keywords' products, but at a lower score than a direct match (see
 * productSearchScore). Dairy and bakery additionally link to each other as
 * breakfast companions, at a still lower score: "milk" finds bread too.
 */
export const RELATED_GROUPS: { id: string; terms: string[] }[] = [
  { id: "dairy", terms: ["milk", "curd", "lassi", "paneer", "cheese", "butter", "ghee", "cream", "buttermilk"] },
  { id: "bakery", terms: ["bread", "bun", "rusk", "cake", "cookie", "biscuit"] },
  { id: "tea-coffee", terms: ["tea", "coffee"] },
  { id: "bathing", terms: ["soap", "facewash", "shampoo"] },
  { id: "snacks", terms: ["chips", "namkeen", "packaged"] },
];

const RELATED_COMPANIONS: Record<string, string[]> = {
  dairy: ["bakery"],
  bakery: ["dairy"],
};

const STEM_EXCEPTIONS = new Set(["cheese", "glass", "news", "status", "bus", "plus", "this", "princess"]);

export function normalise(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
}

/** Stemming-lite: "biscuits" -> "biscuit", "berries" -> "berry", "boxes" -> "box". */
export function stemToken(token: string): string {
  const word = normalise(token).split(" ")[0] ?? "";
  if (word.length <= 3 || STEM_EXCEPTIONS.has(word)) return word;
  if (word.endsWith("ies") && word.length > 4) return `${word.slice(0, -3)}y`;
  if (/(ches|shes|xes|sses|oes)$/.test(word)) return word.slice(0, -2);
  if (word.endsWith("es") && word.length > 4 && /(ses|zes)$/.test(word)) return word.slice(0, -2);
  if (word.endsWith("s") && !/(ss|us|is)$/.test(word)) return word.slice(0, -1);
  return word;
}

/** Every cheap plural spelling of a token, so both sides can be compared loosely. */
export function tokenVariants(token: string): string[] {
  const word = normalise(token).split(" ")[0] ?? "";
  if (!word) return [];
  const variants = new Set<string>([word, stemToken(word)]);
  if (word.endsWith("ies") && word.length > 4) {
    variants.add(word.slice(0, -1)); // cookies -> cookie (not just cooky)
    variants.add(`${word.slice(0, -3)}y`);
  } else if (word.endsWith("es") && word.length > 3) {
    variants.add(word.slice(0, -2));
    variants.add(word.slice(0, -1));
  } else if (word.endsWith("s") && word.length > 3 && !/(ss|us|is)$/.test(word)) {
    variants.add(word.slice(0, -1));
  }
  return [...variants].filter((variant) => variant.length > 1);
}

function sharesVariant(left: string, right: string): boolean {
  const rightVariants = new Set(tokenVariants(right));
  return tokenVariants(left).some((variant) => rightVariants.has(variant));
}

function variantSetOf(normalisedText: string): Set<string> {
  const variants = new Set<string>();
  for (const token of normalisedText.split(" ").filter(Boolean)) {
    tokenVariants(token).forEach((variant) => variants.add(variant));
  }
  return variants;
}

function textHasVariant(normalisedText: string, token: string): boolean {
  if (variantSetOf(normalisedText).has(token)) return true;
  return tokenVariants(token).some((variant) => variantSetOf(normalisedText).has(variant));
}

interface RelatedHit {
  term: string;
  kind: "same" | "companion";
  score: number;
}

function relatedGroupHit(queryTokens: string[]): { group: (typeof RELATED_GROUPS)[number]; matchedTerm: string }[] {
  const hits: { group: (typeof RELATED_GROUPS)[number]; matchedTerm: string }[] = [];
  for (const group of RELATED_GROUPS) {
    const matchedTerm = group.terms.find((term) => queryTokens.some((token) => sharesVariant(token, term)));
    if (matchedTerm) hits.push({ group, matchedTerm });
  }
  return hits;
}

/** Other keywords in the same related group as the query (lower relevance than direct hits). */
export function relatedTermsForQuery(query: string): string[] {
  const tokens = normalise(query).split(" ").filter((token) => token.length > 1);
  const terms = new Set<string>();
  for (const { group, matchedTerm } of relatedGroupHit(tokens)) {
    for (const term of group.terms) {
      if (!sharesVariant(term, matchedTerm)) terms.add(term);
    }
  }
  return [...terms];
}

function findRelatedHit(
  product: { name: string; description: string; unit: string; tags: string[] },
  categoryName: string,
  queryTokens: string[],
): RelatedHit | null {
  const hits = relatedGroupHit(queryTokens);
  if (hits.length === 0) return null;
  const queryStems = new Set(queryTokens.map(stemToken));
  const nameText = normalise(product.name);
  const fullText = normalise(
    `${product.name} ${product.description} ${product.unit} ${categoryName} ${product.tags.join(" ")}`,
  );

  const termIn = (text: string, terms: string[]) =>
    terms.find((term) => !queryStems.has(stemToken(term)) && textHasVariant(text, term));

  let best: RelatedHit | null = null;
  const consider = (hit: RelatedHit) => {
    if (!best || hit.score > best.score) best = hit;
  };

  for (const { group } of hits) {
    const inName = termIn(nameText, group.terms);
    if (inName) consider({ term: inName, kind: "same", score: 34 });
    else {
      const inFull = termIn(fullText, group.terms);
      if (inFull) consider({ term: inFull, kind: "same", score: 26 });
    }
    for (const companionId of RELATED_COMPANIONS[group.id] ?? []) {
      const companion = RELATED_GROUPS.find((candidate) => candidate.id === companionId);
      if (!companion) continue;
      const companionInName = termIn(nameText, companion.terms);
      if (companionInName) consider({ term: companionInName, kind: "companion", score: 18 });
      else {
        const companionInFull = termIn(fullText, companion.terms);
        if (companionInFull) consider({ term: companionInFull, kind: "companion", score: 12 });
      }
    }
  }
  return best;
}

/** Derived tags for seed products, stored on the product so admin edits keep them. */
export function tagsForProduct(name: string, categorySlug: string): string[] {
  const haystack = normalise(`${name} ${categorySlug}`);
  const tags = new Set<string>([categorySlug, ...haystack.split(" ")]);
  for (const word of haystack.split(" ")) {
    const stem = stemToken(word);
    if (stem.length > 1) tags.add(stem);
  }
  for (const group of SYNONYM_GROUPS) {
    for (const word of group) {
      if (haystack.includes(word) && word.length > 2) {
        group.forEach((term) => tags.add(term));
        break;
      }
    }
  }
  return [...tags].filter((tag) => tag.length > 1).slice(0, 40);
}

export function expandedTerms(query: string): string[] {
  const tokens = normalise(query).split(" ").filter((token) => token.length > 1);
  const terms = new Set(tokens);
  for (const token of tokens) {
    const stem = stemToken(token);
    if (stem.length > 1) terms.add(stem);
    tokenVariants(token).forEach((variant) => terms.add(variant));
    for (const group of SYNONYM_GROUPS) {
      // Exact, stemmed or prefix matches only. Substring matching was too loose:
      // "chocolate" contains "cola", which pulled in every cold drink.
      const matched = group.some(
        (word) =>
          word === token ||
          sharesVariant(word, token) ||
          (token.length >= 4 && word.startsWith(token)) ||
          (token.length >= 4 && word.startsWith(stem)) ||
          (stem.length >= 4 && token.startsWith(word)) ||
          (word.length >= 4 && token.startsWith(word)),
      );
      if (matched) group.forEach((term) => terms.add(term));
    }
  }
  return [...terms];
}

/**
 * Relevance of a product to a query; 0 means no match.
 *
 * Direct token/name/tag matches score 100+, synonym/intent matches 70+, and
 * related-group members (milk -> lassi/curd, plus bakery companions such as
 * bread) score in the 12-34 range, so exact matches always rank first.
 * An empty query scores 0 (no relevance signal); productMatches treats it as
 * "match everything" for catalogue filtering.
 */
export function productSearchScore(
  product: { name: string; description: string; unit: string; tags: string[] },
  categoryName: string,
  query: string,
): number {
  const needle = normalise(query);
  if (!needle) return 0;
  const tokens = needle.split(" ").filter((token) => token.length > 1);
  if (tokens.length === 0) return 1;

  const haystack = normalise(`${product.name} ${product.description} ${product.unit} ${categoryName} ${product.tags.join(" ")}`);
  const nameVariants = variantSetOf(normalise(product.name));
  const tagVariants = variantSetOf(normalise(product.tags.join(" ")));
  const tokenInName = (token: string) => tokenVariants(token).some((variant) => nameVariants.has(variant));
  const tokenInTags = (token: string) => tokenVariants(token).some((variant) => tagVariants.has(variant));
  const tokenInHaystack = (token: string) =>
    textHasVariant(haystack, token) ||
    tokenVariants(token).some((variant) => variant.length > 2 && haystack.includes(variant));

  let score = 0;
  if (tokens.every(tokenInHaystack)) {
    score = 100;
  } else {
    // Intent match: "hot", "chocolate", "biscuits", "cold drink", etc.
    const terms = expandedTerms(query);
    const intentHit = terms.some(
      (term) =>
        term.length > 2 &&
        (haystack.includes(term) || (!term.includes(" ") && textHasVariant(haystack, term))),
    );
    if (intentHit) score = 70;
  }

  if (score === 0) {
    const related = findRelatedHit(product, categoryName, tokens);
    if (!related) return 0;
    score = related.score;
  }

  // Small tie-breakers inside a tier: a hit in the name beats a tag-only hit.
  for (const token of tokens) {
    if (tokenInName(token)) score += 12;
    else if (tokenInTags(token)) score += 5;
  }
  return score;
}

export function productMatches(
  product: { name: string; description: string; unit: string; tags: string[] },
  categoryName: string,
  query: string,
): boolean {
  const needle = normalise(query);
  if (!needle) return true;
  const tokens = needle.split(" ").filter((token) => token.length > 1);
  if (tokens.length === 0) return true;
  return productSearchScore(product, categoryName, query) > 0;
}

/** One autocomplete result, with the text to highlight in the product name. */
export interface ProductSuggestion {
  product: Product;
  /** Higher is better. */
  score: number;
  /** Matched term (e.g. "him" or "chocolate") used to highlight the name. */
  match: string;
}

function nameWords(name: string): string[] {
  return normalise(name).split(" ").filter(Boolean);
}

/**
 * Rank the catalogue for live autocomplete.
 *
 * Tiers, best first: full name/brand prefix, every word starts with the
 * query, tag/synonym hit, then a plain substring. Below those sits tier 0:
 * related-group members (milk -> lassi, bread) that can never outrank a
 * direct hit. In-stock products get a boost inside their tier so "him"
 * surfaces orderable Himalaya products, and exact brand/name duplicates
 * are collapsed.
 */
export function rankSuggestions(
  products: Product[],
  query: string,
  limit = 6,
): ProductSuggestion[] {
  const needle = normalise(query);
  if (needle.length < 2 || limit <= 0) return [];

  const tokens = needle.split(" ").filter(Boolean);
  const terms = expandedTerms(query);
  const seen = new Set<string>();
  const ranked: ProductSuggestion[] = [];

  for (const product of products) {
    if (product.archived) continue;
    const name = normalise(product.name);
    if (!name) continue;

    const words = nameWords(product.name);
    const brand = words[0] ?? "";
    const dedupeKey = `${brand}|${name}`;
    if (seen.has(dedupeKey)) continue;

    const tags = product.tags.map(normalise);
    const description = normalise(product.description);
    const wordMatchesToken = (word: string, token: string) =>
      word.startsWith(token) || sharesVariant(word, token) || stemToken(word).startsWith(stemToken(token));
    let tier = 0;
    let match = needle;
    let relatedBonus = 0;

    if (name.startsWith(needle) || brand.startsWith(needle)) {
      tier = 4;
      match = name.slice(0, needle.length) || needle;
    } else if (tokens.every((token) => words.some((word) => wordMatchesToken(word, token)))) {
      tier = 3;
      match = words.find((word) => tokens.some((token) => wordMatchesToken(word, token))) ?? needle;
    } else if (
      tokens.every((token) => {
        if (tags.some((tag) => tag.startsWith(token) || sharesVariant(tag, token))) return true;
        return terms.some(
          (term) =>
            (term.startsWith(token) || sharesVariant(term, token)) &&
            term.length > 2 &&
            tags.some((tag) => tag === term || tag.startsWith(term) || sharesVariant(tag, term)),
        );
      })
    ) {
      tier = 2;
      match =
        words.find(
          (word) =>
            word.length > 2 &&
            terms.some(
              (term) =>
                word.startsWith(term) ||
                sharesVariant(word, term) ||
                (term.length > 2 && term.startsWith(word)),
            ),
        ) ??
        terms.find((term) => tags.some((tag) => tag.startsWith(term))) ??
        needle;
    } else if (
      tokens.every(
        (token) =>
          tokenVariants(token).some((variant) => name.includes(variant)) ||
          tokenVariants(token).some((variant) => description.includes(variant)),
      )
    ) {
      tier = 1;
      match =
        words.find((word) => tokens.some((token) => tokenVariants(token).some((variant) => word.includes(variant)))) ??
        needle;
    } else {
      const related = findRelatedHit(product, "", tokens);
      if (!related) continue;
      tier = 0;
      relatedBonus = related.kind === "same" ? 10 : 0;
      match = words.find((word) => sharesVariant(word, related.term)) ?? related.term;
    }

    seen.add(dedupeKey);
    const available = product.inStock && product.stockQty > 0;
    const score =
      tier * 100 +
      relatedBonus +
      (available ? 20 : 0) +
      (product.isBestseller ? 4 : 0) +
      Math.max(0, 12 - words.length);
    ranked.push({ product, score, match });
  }

  ranked.sort(
    (a, b) =>
      b.score - a.score ||
      a.product.name.localeCompare(b.product.name) ||
      a.product.id.localeCompare(b.product.id),
  );
  return ranked.slice(0, limit);
}
