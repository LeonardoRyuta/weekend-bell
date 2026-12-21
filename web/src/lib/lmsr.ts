// Client-side LMSR maths, mirroring the weekend_bell contract for previews.
// Everything here is in whole USDC (floats). The contract works in 7-decimal base
// units with 1e18 fixed point and rounds in favour of the pool, so on-chain quotes can
// be a hair higher (buys) or lower (sells) than these previews. Always quote on-chain
// before sending.

export const N_BUCKETS = 11;
export const DEFAULT_EDGES_BPS = [-600, -400, -250, -150, -50, 50, 150, 250, 400, 600];

/** q0_i = b * ln(p_i), q = q0 + s. */
export function quantities(b: number, prior: number[], shares: number[]): number[] {
  return prior.map((p, i) => b * Math.log(p) + (shares[i] ?? 0));
}

function logSumExp(xs: number[]): number {
  const m = Math.max(...xs);
  return m + Math.log(xs.reduce((acc, x) => acc + Math.exp(x - m), 0));
}

/** C(q) = b * ln sum exp(q_i / b) */
export function costFn(b: number, q: number[]): number {
  return b * logSumExp(q.map((x) => x / b));
}

/** Instantaneous prices, summing to 1. */
export function prices(b: number, prior: number[], shares: number[]): number[] {
  const z = quantities(b, prior, shares).map((x) => x / b);
  const m = Math.max(...z);
  const e = z.map((x) => Math.exp(x - m));
  const s = e.reduce((a, x) => a + x, 0);
  return e.map((x) => x / s);
}

/** Gross cost of buying delta (before fee). */
export function buyCost(b: number, prior: number[], shares: number[], delta: number[]): number {
  const q = quantities(b, prior, shares);
  const q2 = q.map((x, i) => x + (delta[i] ?? 0));
  return costFn(b, q2) - costFn(b, q);
}

/** Gross proceeds of selling delta (before fee). */
export function sellProceeds(b: number, prior: number[], shares: number[], delta: number[]): number {
  const q = quantities(b, prior, shares);
  const q2 = q.map((x, i) => x - (delta[i] ?? 0));
  return costFn(b, q) - costFn(b, q2);
}

export const withBuyFee = (gross: number, feeBps: number) => gross * (1 + feeBps / 10_000);
export const withSellFee = (gross: number, feeBps: number) => gross * (1 - feeBps / 10_000);

/** The funder's deposit: the worst-case loss of the market maker, b * ln(1 / min p). */
export function maxLoss(b: number, prior: number[]): number {
  return b * Math.log(1 / Math.min(...prior));
}

/** Normalise any non-negative weights to a probability vector with a small floor. */
export function normalise(weights: number[], floor = 0.002): number[] {
  const w = weights.map((x) => Math.max(0, Number.isFinite(x) ? x : 0));
  const s = w.reduce((a, x) => a + x, 0);
  const p = s > 0 ? w.map((x) => x / s) : w.map(() => 1 / w.length);
  const f = p.map((x) => Math.max(x, floor));
  const s2 = f.reduce((a, x) => a + x, 0);
  return f.map((x) => x / s2);
}

/**
 * Draw-your-prediction: the share vector that moves the market from odds m to the
 * drawn belief p is delta_i = b * ln(p_i / m_i). We keep only the non-negative part,
 * so the contract only ever sees a buy.
 */
export function drawToTrade(b: number, belief: number[], market: number[]): number[] {
  return belief.map((p, i) => Math.max(0, b * Math.log(p / market[i])));
}

export interface ScaledTrade {
  delta: number[];
  /** Multiplier applied to the full drawing trade, in (0, 1]. */
  scale: number;
  /** Total cost including fee. */
  cost: number;
  /** Cost of the full drawing trade (scale = 1), including fee. */
  fullCost: number;
}

/**
 * Scale a trade direction so its cost (with fee) fits the budget. The scale is capped
 * at 1 for drawings: beyond that, the trade would push the odds past what you drew.
 * Pass cap = Infinity for plain bundles (Up / Down).
 */
export function scaleToBudget(
  b: number,
  prior: number[],
  shares: number[],
  direction: number[],
  budget: number,
  feeBps: number,
  cap = 1,
): ScaledTrade {
  const cost = (k: number) => withBuyFee(buyCost(b, prior, shares, direction.map((d) => d * k)), feeBps);
  const isZero = direction.every((d) => d <= 0);
  if (isZero || budget <= 0) {
    return { delta: direction.map(() => 0), scale: 0, cost: 0, fullCost: isZero ? 0 : cost(1) };
  }
  const fullCost = Number.isFinite(cap) ? cost(cap) : Infinity;
  if (fullCost <= budget) {
    return { delta: direction.map((d) => d * cap), scale: cap, cost: fullCost, fullCost };
  }
  // cost(k) is increasing in k: bisection.
  let lo = 0;
  let hi = Number.isFinite(cap) ? cap : 1;
  while (!Number.isFinite(cap) && cost(hi) < budget) hi *= 2;
  for (let it = 0; it < 80; it++) {
    const mid = (lo + hi) / 2;
    if (cost(mid) <= budget) lo = mid;
    else hi = mid;
  }
  return { delta: direction.map((d) => d * lo), scale: lo, cost: cost(lo), fullCost };
}

/** Equal shares across a group of buckets: pays 1 USDC per share if any of them wins. */
export function bundleDirection(group: number[], n = N_BUCKETS): number[] {
  return Array.from({ length: n }, (_, i) => (group.includes(i) ? 1 : 0));
}

/** 11-bucket default layout only; use trade/presets.ts for any edge layout. */
export const UP_GROUP = [6, 7, 8, 9, 10];
export const DOWN_GROUP = [0, 1, 2, 3, 4];
export const FLAT_GROUP = [5];

/** Bucket mid-points in bps: tails use e0 - 100 and e9 + 100. */
export function bucketMids(edges: number[]): number[] {
  const mids = [edges[0] - 100];
  for (let i = 1; i < edges.length; i++) mids.push((edges[i - 1] + edges[i]) / 2);
  mids.push(edges[edges.length - 1] + 100);
  return mids;
}

/** Expected opening price under the odds: ref * (1 + sum odds_i * mid_i / 1e4). */
export function impliedOpen(refPrice: number, odds: number[], edges: number[]): number {
  const mids = bucketMids(edges);
  return refPrice * (1 + odds.reduce((a, p, i) => a + p * mids[i], 0) / 10_000);
}

/** gap_bps = floor((open - ref) * 1e4 / ref), integer maths like the contract. */
export function gapBps(openPrice: bigint, refPrice: bigint): bigint {
  const num = (openPrice - refPrice) * 10_000n;
  const q = num / refPrice;
  return num % refPrice !== 0n && num < 0n !== refPrice < 0n ? q - 1n : q;
}

/** Bucket index for a gap: 0 if gap < e0, k if e_{k-1} <= gap < e_k, 10 if gap >= e9. */
export function bucketForGap(gap: number, edges: number[]): number {
  let k = 0;
  while (k < edges.length && gap >= edges[k]) k++;
  return k;
}

/** Normal-shaped prior over the buckets with a floor, in bps summing to 10000. */
export function normalPriorBps(sigmaBps: number, edges: number[], floorBps = 100): number[] {
  const cdf = (x: number) => 0.5 * (1 + erf(x / (sigmaBps * Math.SQRT2)));
  const bounds = [-Infinity, ...edges, Infinity];
  const raw = bounds.slice(1).map((hi, i) => cdf(hi) - cdf(bounds[i]));
  // Pin buckets under the floor to the floor and scale the rest into what is left,
  // repeating until no scaled bucket falls under the floor.
  const pinned = new Set<number>();
  let bpsF = raw.map((p) => p * 10_000);
  for (let it = 0; it < raw.length; it++) {
    raw.forEach((_, i) => bpsF[i] < floorBps && pinned.add(i));
    const freeSum = raw.reduce((a, p, i) => (pinned.has(i) ? a : a + p), 0);
    const left = 10_000 - pinned.size * floorBps;
    bpsF = raw.map((p, i) => (pinned.has(i) ? floorBps : (p / freeSum) * left));
    if (bpsF.every((x, i) => pinned.has(i) || x >= floorBps)) break;
  }
  const bps = bpsF.map((x) => Math.max(1, Math.round(x)));
  const diff = 10_000 - bps.reduce((a, x) => a + x, 0);
  bps[bps.indexOf(Math.max(...bps))] += diff;
  return bps;
}

function erf(x: number): number {
  // Abramowitz-Stegun 7.1.26
  const t = 1 / (1 + 0.3275911 * Math.abs(x));
  const y =
    1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return x >= 0 ? y : -y;
}
