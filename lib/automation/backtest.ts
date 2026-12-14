/**
 * Backtest harness: compares the reorder policy against a naive fixed
 * reorder-level rule on deterministic synthetic demand.
 * Used by the owner before trusting the buy list; no real customer data.
 */

export interface SyntheticDemandOptions {
  /** Weekday multiplier, index 0 = Sunday. */
  dowFactors?: number[];
  /** Base demand units per day. */
  base?: number;
  /** Probability of an exam/holiday spike. */
  spikeChance?: number;
  /** Spike multiplier. */
  spikeFactor?: number;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function syntheticDemand(days: number, seed = 42, options: SyntheticDemandOptions = {}): number[] {
  if (!Number.isInteger(days) || days <= 0) throw new RangeError("days must be positive");
  const rnd = mulberry32(seed);
  const base = options.base ?? 8;
  const dow = options.dowFactors ?? [0.8, 1, 0.95, 1, 1.05, 1.3, 1.35];
  const spikeChance = options.spikeChance ?? 0.05;
  const spikeFactor = options.spikeFactor ?? 2.2;
  const demand: number[] = [];
  for (let day = 0; day < days; day++) {
    const weekday = day % 7;
    const noise = 0.7 + rnd() * 0.6;
    const spike = rnd() < spikeChance ? spikeFactor : 1;
    demand.push(Math.max(0, Math.round(base * (dow[weekday] ?? 1) * noise * spike)));
  }
  return demand;
}

export interface PolicyOptions {
  leadTimeDays: number;
  coverDays: number;
  safetyDays: number;
  /** Initial stock. */
  initialStock: number;
}

export interface PolicyMetrics {
  stockoutDays: number;
  unmetUnits: number;
  averageInventory: number;
  /** Days holding more than 30 days of average demand. */
  overstockDays: number;
  ordersPlaced: number;
}

export interface BacktestResult {
  days: number;
  totalDemand: number;
  policy: PolicyMetrics;
  naive: PolicyMetrics;
}

function avg(values: number[]): number {
  return values.length === 0 ? 0 : values.reduce((a, b) => a + b, 0) / values.length;
}

function simulate(
  demand: number[],
  decide: (ctx: { stock: number; onOrder: number; avg7: number; day: number }) => number,
  initialStock: number,
  leadTimeDays: number
): PolicyMetrics {
  let stock = initialStock;
  let arrivals: Array<{ arrivalDay: number; qty: number }> = [];
  let stockoutDays = 0;
  let unmetUnits = 0;
  let inventorySum = 0;
  let overstockDays = 0;
  let ordersPlaced = 0;
  const history: number[] = [];

  for (let day = 0; day < demand.length; day++) {
    arrivals = arrivals.filter((a) => {
      if (a.arrivalDay === day) {
        stock += a.qty;
        return false;
      }
      return true;
    });
    const onOrder = arrivals.reduce((sum, a) => sum + a.qty, 0);
    const today = demand[day] ?? 0;
    const sold = Math.min(stock, today);
    stock -= sold;
    if (sold < today) {
      stockoutDays++;
      unmetUnits += today - sold;
    }
    history.push(today);
    const avg7 = avg(history.slice(-7));
    inventorySum += stock;
    if (avg7 > 0 && stock > avg7 * 30) overstockDays++;

    const qty = decide({ stock, onOrder, avg7, day });
    if (qty > 0) {
      ordersPlaced++;
      arrivals.push({ arrivalDay: day + leadTimeDays, qty });
    }
  }

  return {
    stockoutDays,
    unmetUnits,
    averageInventory: inventorySum / demand.length,
    overstockDays,
    ordersPlaced,
  };
}

export function runBacktest(
  demand: number[],
  options: PolicyOptions & { naiveOrderQty?: number; naiveReorderLevel?: number }
): BacktestResult {
  if (demand.length === 0) throw new RangeError("demand must not be empty");
  const naiveOrderQty = options.naiveOrderQty ?? 20;
  const naiveReorderLevel = options.naiveReorderLevel ?? 10;

  const policy = simulate(
    demand,
    ({ stock, onOrder, avg7, day }) => {
      if (day < 2) return 0; // warm-up: need a velocity estimate
      const horizon = options.coverDays + options.leadTimeDays + options.safetyDays;
      if (avg7 > 0 && (stock + onOrder) / avg7 > options.leadTimeDays + options.coverDays) return 0;
      const target = Math.ceil(avg7 * horizon) - stock - onOrder;
      return Math.max(0, target);
    },
    options.initialStock,
    options.leadTimeDays
  );

  const naive = simulate(
    demand,
    ({ stock }) => (stock <= naiveReorderLevel ? naiveOrderQty : 0),
    options.initialStock,
    options.leadTimeDays
  );

  return {
    days: demand.length,
    totalDemand: demand.reduce((a, b) => a + b, 0),
    policy,
    naive,
  };
}
