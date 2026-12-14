/**
 * Tiny dependency-free in-memory search for the counter/inventory UIs.
 *
 * Built from items the client already has (the warmed counter catalogue or
 * a screen's props), so a keystroke no longer needs an API round-trip.
 * Matching is tokenised: every query token must match (AND semantics,
 * order-independent). A token matches by exact barcode, token prefix
 * (via a prefix index), or substring against the compact name/barcodes.
 * Pure TS only - no React hooks here; components drive debouncing with
 * the `debounce` helper below.
 *
 * Import as `@/lib/search/index` (not `@/lib/search`): the storefront
 * `lib/search.ts` file shadows this directory for the bare specifier.
 */

export interface SearchableItem {
  id: string;
  name: string;
  /** Barcode strings, or `{ code }` objects as on the frozen `Item` type. */
  barcodes?: readonly (string | { code: string })[] | null;
}

export interface SearchIndexOptions<T> {
  /** Extra searchable text per item (e.g. category name), ranked below name/barcodes. */
  extraText?: (item: T) => string | null | undefined;
}

/** Lowercase alphanumeric tokens (unicode letters/digits kept). */
export function tokenizeForSearch(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

export function normalizeForSearch(text: string): string {
  return tokenizeForSearch(text).join(" ");
}

interface SearchEntry<T> {
  item: T;
  index: number;
  nameTokens: string[];
  barcodeTokens: string[];
  extraTokens: string[];
  nameCompact: string;
  barcodeCompacts: string[];
  extraCompact: string;
}

function barcodeStrings(item: SearchableItem): string[] {
  if (!item.barcodes) return [];
  return item.barcodes.map((b) => (typeof b === "string" ? b : b.code)).filter(Boolean);
}

function tokenScore<T>(entry: SearchEntry<T>, token: string): number {
  if (entry.barcodeCompacts.some((c) => c === token)) return 100;
  if (entry.barcodeTokens.some((t) => t.startsWith(token))) return 80;
  if (entry.nameTokens.some((t) => t === token)) return 60;
  if (entry.nameTokens.some((t) => t.startsWith(token))) return 50;
  if (entry.barcodeCompacts.some((c) => c.includes(token))) return 40;
  if (entry.extraTokens.some((t) => t.startsWith(token))) return 30;
  if (entry.nameCompact.includes(token)) return 25;
  if (entry.extraCompact.includes(token)) return 20;
  return 0;
}

export class SearchIndex<T extends SearchableItem> {
  private entries: Array<SearchEntry<T>> = [];
  /** token prefix -> entry indexes, for every prefix of every token. */
  private prefixIndex = new Map<string, Set<number>>();

  constructor(items: readonly T[] = [], options: SearchIndexOptions<T> = {}) {
    this.rebuild(items, options);
  }

  public rebuild(items: readonly T[], options: SearchIndexOptions<T> = {}): void {
    this.entries = [];
    this.prefixIndex = new Map();
    items.forEach((item, index) => {
      const nameTokens = tokenizeForSearch(item.name ?? "");
      const barcodeValues = barcodeStrings(item);
      const barcodeTokens = barcodeValues.flatMap((code) => tokenizeForSearch(code));
      const extraTokens = tokenizeForSearch(options.extraText?.(item) ?? "");
      const entry: SearchEntry<T> = {
        item,
        index,
        nameTokens,
        barcodeTokens,
        extraTokens,
        nameCompact: nameTokens.join(""),
        barcodeCompacts: barcodeValues.map((code) => tokenizeForSearch(code).join("")),
        extraCompact: extraTokens.join(""),
      };
      this.entries.push(entry);
      const allTokens = new Set([...nameTokens, ...barcodeTokens, ...extraTokens]);
      for (const token of allTokens) {
        for (let end = 1; end <= token.length; end += 1) {
          const prefix = token.slice(0, end);
          let bucket = this.prefixIndex.get(prefix);
          if (!bucket) {
            bucket = new Set();
            this.prefixIndex.set(prefix, bucket);
          }
          bucket.add(index);
        }
      }
    });
  }

  /** Replace the indexed items, keeping any extra-text extractor of the last build. */
  public setItems(items: readonly T[], options: SearchIndexOptions<T> = {}): void {
    this.rebuild(items, options);
  }

  public size(): number {
    return this.entries.length;
  }

  /**
   * Search with AND semantics over query tokens. An empty query returns the
   * first `limit` items in their original order (callers show the full list).
   */
  public search(query: string, limit = 50): T[] {
    if (limit <= 0) return [];
    const tokens = tokenizeForSearch(query ?? "");
    if (tokens.length === 0) {
      return this.entries.slice(0, limit).map((e) => e.item);
    }

    let survivors: Map<number, number> | null = null;
    for (const token of tokens) {
      const matched = new Map<number, number>();
      const prefixHits = this.prefixIndex.get(token);
      if (prefixHits) {
        for (const idx of prefixHits) {
          const score = tokenScore(this.entries[idx]!, token);
          if (score > 0) matched.set(idx, score);
        }
      }
      // Substring pass: catches tokens that occur mid-word (no prefix hit).
      for (const entry of this.entries) {
        if (matched.has(entry.index)) continue;
        if (
          entry.nameCompact.includes(token) ||
          entry.extraCompact.includes(token) ||
          entry.barcodeCompacts.some((c) => c.includes(token))
        ) {
          const score = tokenScore(entry, token);
          if (score > 0) matched.set(entry.index, score);
        }
      }
      if (matched.size === 0) return [];
      if (survivors === null) {
        survivors = matched;
      } else {
        const next = new Map<number, number>();
        for (const [idx, total] of survivors) {
          const tokenHit = matched.get(idx);
          if (tokenHit !== undefined) next.set(idx, total + tokenHit);
        }
        if (next.size === 0) return [];
        survivors = next;
      }
    }

    return [...(survivors ?? new Map<number, number>())]
      .sort((a, b) => b[1] - a[1] || a[0] - b[0])
      .slice(0, limit)
      .map(([idx]) => this.entries[idx]!.item);
  }
}

/** Build a one-shot index (prefer keeping a `SearchIndex` for repeated queries). */
export function buildSearchIndex<T extends SearchableItem>(
  items: readonly T[],
  options: SearchIndexOptions<T> = {}
): SearchIndex<T> {
  return new SearchIndex(items, options);
}

/* --------------------------------- Debounce --------------------------------- */

export type DebouncedFunction<A extends unknown[]> = ((...args: A) => void) & {
  /** Drop any pending invocation. */
  cancel: () => void;
  /** Invoke a pending call immediately, if any. */
  flush: () => void;
  /** Whether an invocation is currently scheduled. */
  pending: () => boolean;
};

/**
 * Trailing-edge debounce: each call supersedes the previous one, and the
 * wrapped function runs once, `waitMs` after the last call, with the last
 * arguments. Cancellable via `.cancel()`, forceable via `.flush()`.
 */
export function debounce<A extends unknown[]>(
  fn: (...args: A) => void,
  waitMs: number
): DebouncedFunction<A> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pendingArgs: A | null = null;

  const clearTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const invoke = () => {
    clearTimer();
    const args = pendingArgs;
    pendingArgs = null;
    if (args) fn(...args);
  };

  const debounced = ((...args: A) => {
    pendingArgs = args;
    clearTimer();
    timer = setTimeout(invoke, Math.max(0, waitMs));
  }) as DebouncedFunction<A>;

  debounced.cancel = () => {
    clearTimer();
    pendingArgs = null;
  };
  debounced.flush = () => {
    if (pendingArgs) invoke();
  };
  debounced.pending = () => timer !== null;

  return debounced;
}
