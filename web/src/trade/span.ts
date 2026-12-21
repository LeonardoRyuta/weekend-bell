// "Draw your range": buy an equal number of shares in every bucket of a set (a span of
// adjacent ranges, or a preset like "Big move"), so the payout is the same whichever of
// those buckets wins. One `buy` call: the contract's buy already takes a shares Vec over
// all buckets. Pure functions; tested in span.test.ts.
//
// LMSR closed form. With current prices p and P = sum of p_i over the set S, buying s
// shares in every bucket of S costs (before fee)
//     cost(s) = b * ln(1 + P * (e^(s/b) - 1))
// so the shares a gross budget G buys are
//     s = b * ln(1 + (e^(G/b) - 1) / P).
// The on-chain quote (quote_buy) is authoritative: the contract rounds in the pool's favour.

import * as L from '../lib/lmsr';
import { UNIT, type Market } from '../lib/types';

export const bucketCount = (m: Pick<Market, 'edges_bps'>) => m.edges_bps.length + 1;

const toF = (x: bigint) => Number(x) / Number(UNIT);
const floorUnits = (x: number) => BigInt(Math.max(0, Math.floor(x * Number(UNIT))));

export function floats(m: Market) {
  return { b: toF(m.b), prior: m.prior_bps.map((p) => p / 10_000), shares: m.shares.map(toF) };
}

/** Gross LMSR cost of s shares in every bucket of a set whose prices sum to P. */
export function spanCost(b: number, P: number, s: number): number {
  if (s <= 0 || P <= 0) return 0;
  // b*ln(1 + P*(e^(s/b)-1)), written with expm1/log1p for small s.
  return b * Math.log1p(P * Math.expm1(s / b));
}

/** Shares per bucket a gross budget buys (inverse of spanCost). */
export function spanSharesFor(b: number, P: number, gross: number): number {
  if (gross <= 0 || P <= 0) return 0;
  return b * Math.log1p(Math.expm1(gross / b) / P);
}

export interface SpanPlan {
  /** The buckets bought, ascending. */
  buckets: number[];
  /** Shares per bucket in base units: the same number in every bucket of the set. */
  shares: bigint[];
  /** What you receive if the open lands in any bucket of the set (USDC). */
  payout: number;
  /** Local estimate of the cost incl. fee (USDC); the on-chain quote decides. */
  estCost: number;
  /** The market's probability that the open lands in the set, before the trade. */
  chance: number;
  oddsAfter: number[];
}

/** Sort, dedupe and clamp a bucket list to the market's bucket count. */
export function cleanBuckets(buckets: number[], n: number): number[] {
  return [...new Set(buckets.filter((i) => Number.isInteger(i) && i >= 0 && i < n))].sort((a, b) => a - b);
}

/** Every bucket from a to b inclusive, in either order. */
export function spanBetween(a: number, b: number): number[] {
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  return Array.from({ length: hi - lo + 1 }, (_, k) => lo + k);
}

/** True when the buckets are one unbroken run. */
export const isContiguous = (buckets: number[]) => buckets.every((x, k) => k === 0 || x === buckets[k - 1] + 1);

/**
 * Plan a span trade sized to a budget (USDC incl. fee). Buying every bucket is refused:
 * it would pay the same in every outcome, so it can only lose the fee.
 */
export function planSpan(m: Market, buckets: number[], budget: number): SpanPlan {
  const n = bucketCount(m);
  const set = cleanBuckets(buckets, n);
  const { b, prior, shares } = floats(m);
  const odds = L.prices(b, prior, shares);
  const P = set.reduce((a, i) => a + odds[i], 0);
  const zero: SpanPlan = { buckets: set, shares: Array(n).fill(0n), payout: 0, estCost: 0, chance: P, oddsAfter: odds };
  if (set.length === 0 || set.length >= n || budget <= 0) return zero;

  const gross = budget / (1 + m.fee_bps / 10_000);
  // Leave a hair of headroom: the contract rounds against the trader.
  const s = floorUnits(spanSharesFor(b, P, gross) * (1 - 1e-6));
  if (s <= 0n) return zero;
  const vec = Array.from({ length: n }, (_, i) => (set.includes(i) ? s : 0n));
  const delta = vec.map(toF);
  return {
    buckets: set,
    shares: vec,
    payout: toF(s),
    estCost: L.withBuyFee(L.buyCost(b, prior, shares, delta), m.fee_bps),
    chance: P,
    oddsAfter: L.prices(
      b,
      prior,
      shares.map((x, i) => x + delta[i]),
    ),
  };
}

/** Payout (USDC) in each outcome for a share vector: shares in that bucket. */
export const payoutPerOutcome = (shares: bigint[]) => shares.map(toF);

/** Buckets whose price range overlaps [lowUsd, highUsd]. */
export function bucketsForPrices(m: Market, lowUsd: number, highUsd: number): number[] {
  const ref = Number(m.ref_price) * 10 ** m.exponent;
  const lo = Math.min(lowUsd, highUsd);
  const hi = Math.max(lowUsd, highUsd);
  const toBps = (x: number) => ((x - ref) / ref) * 10_000;
  const a = L.bucketForGap(toBps(lo), m.edges_bps);
  // A high price sitting exactly on an edge belongs to the range below it.
  const hiBps = toBps(hi);
  let z = L.bucketForGap(hiBps, m.edges_bps);
  if (z > a && m.edges_bps[z - 1] === Math.round(hiBps)) z--;
  return spanBetween(a, z);
}
