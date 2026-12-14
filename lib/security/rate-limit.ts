/**
 * Rate limiter with its own small durable store.
 *
 * Buckets are kept in a dedicated JSON file so a rate-limit check never
 * rewrites the main application database. Writes are atomic with retry, and
 * counts survive process restarts.
 */
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
}

const FILE = process.env.RATE_LIMIT_FILE ?? path.join(process.cwd(), ".data", "rate-limits.json");
type Buckets = Record<string, { count: number; resetAt: number }>;

let queue: Promise<unknown> = Promise.resolve();
let buckets: Buckets | null = null;

function withLock<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.then(() => undefined, () => undefined);
  return run;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function load(): Promise<Buckets> {
  if (buckets) return buckets;
  try {
    const raw = await fs.readFile(/* turbopackIgnore: true */ FILE, "utf8");
    const parsed = JSON.parse(raw) as Buckets;
    buckets = parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    buckets = {};
  }
  return buckets;
}

async function save(data: Buckets): Promise<void> {
  try {
    await persistBuckets(data);
  } catch (error) {
    // Read-only filesystems (serverless hosts) must never break a request:
    // buckets stay in memory for this instance and simply do not persist.
    console.warn("[rate-limit] could not persist buckets", error);
  }
}

async function persistBuckets(data: Buckets): Promise<void> {
  await fs.mkdir(/* turbopackIgnore: true */ path.dirname(FILE), { recursive: true });
  const json = JSON.stringify(data);
  const tmp = `${FILE}.${process.pid}.${randomUUID()}.tmp`;
  const handle = await fs.open(/* turbopackIgnore: true */ tmp, "w");
  try {
    await handle.writeFile(json, "utf8");
    await handle.sync();
  } finally {
    await handle.close();
  }
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    try {
      await fs.rename(/* turbopackIgnore: true */ tmp, FILE);
      return;
    } catch (error) {
      lastError = error;
      await sleep(25 * (attempt + 1));
    }
  }
  try {
    const target = await fs.open(/* turbopackIgnore: true */ FILE, "w");
    try {
      await target.writeFile(json, "utf8");
      await target.sync();
    } finally {
      await target.close();
    }
    await fs.unlink(/* turbopackIgnore: true */ tmp).catch(() => undefined);
    return;
  } catch (error) {
    await fs.unlink(/* turbopackIgnore: true */ tmp).catch(() => undefined);
    lastError = error;
  }
  // Rate limiting is defence-in-depth: never break a request over storage.
  console.warn("[rate-limit] could not persist buckets", lastError);
}

/**
 * Vercel sets x-vercel-forwarded-for itself; clients cannot. The header is
 * only trusted when the process actually runs on Vercel (VERCEL=1), otherwise
 * any client could send it and choose its own rate-limit bucket. Set
 * TRUST_PROXY=1 only when you control the proxy (nginx/Cloudflare) in front of
 * the app.
 */
export function clientIp(request: Request): string {
  if (process.env.VERCEL === "1") {
    const trusted = request.headers.get("x-vercel-forwarded-for");
    if (trusted) return trusted.split(",")[0]?.trim() || "unknown";
  }
  if (process.env.TRUST_PROXY === "1") {
    const real = request.headers.get("x-real-ip");
    if (real) return real;
    const forwarded = request.headers.get("x-forwarded-for");
    if (forwarded) {
      // The nearest trusted proxy appends the address it saw last. Taking the
      // right-most hop stops a client from spoofing a bucket via its own header.
      const hops = forwarded.split(",").map((hop) => hop.trim()).filter(Boolean);
      return hops[hops.length - 1] ?? "unknown";
    }
  }
  return "unknown";
}

/** Sane default for checkout attempts from one IP address per minute. */
export const DEFAULT_ORDER_RATE_LIMIT_PER_MINUTE = 12;

/**
 * Reads ORDER_RATE_LIMIT_PER_MINUTE for the per-IP order limiter. Invalid or
 * non-positive values fall back to the default instead of disabling the limit.
 */
export function orderRateLimitPerMinute(env: Record<string, string | undefined> = process.env): number {
  const raw = (env.ORDER_RATE_LIMIT_PER_MINUTE ?? "").trim();
  if (!raw) return DEFAULT_ORDER_RATE_LIMIT_PER_MINUTE;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) return DEFAULT_ORDER_RATE_LIMIT_PER_MINUTE;
  return value;
}

export async function rateLimit(key: string, limit: number, windowMs: number): Promise<RateLimitResult> {
  return withLock(async () => {
    const data = await load();
    const now = Date.now();
    for (const [bucketKey, bucket] of Object.entries(data)) {
      if (bucket.resetAt <= now) delete data[bucketKey];
    }
    const bucket = data[key];
    let result: RateLimitResult;
    if (!bucket || bucket.resetAt <= now) {
      data[key] = { count: 1, resetAt: now + windowMs };
      result = { allowed: true, retryAfterSeconds: 0 };
    } else if (bucket.count >= limit) {
      result = { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)) };
    } else {
      bucket.count += 1;
      result = { allowed: true, retryAfterSeconds: 0 };
    }
    await save(data);
    return result;
  });
}

export async function resetRateLimits(): Promise<void> {
  await withLock(async () => {
    buckets = {};
    await save(buckets);
  });
}
