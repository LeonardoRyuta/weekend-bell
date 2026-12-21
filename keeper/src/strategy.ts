// Bot trading math (pure, unit-tested): beliefs over gap buckets and the LMSR buy that moves the odds toward them.
import { normCdf } from "./prior.ts";

/** Bucket probabilities for a gap ~ Normal(mu, sd) (both in bps), floored at `floor` and renormalised. */
export function normalBuckets(mu: number, sd: number, edges: number[], floor = 0.002): number[] {
  const cdf = edges.map((e) => normCdf((e - mu) / sd));
  const p = [cdf[0], ...edges.slice(1).map((_, i) => cdf[i + 1] - cdf[i]), 1 - cdf[cdf.length - 1]].map((x) => Math.max(x, floor));
  const s = p.reduce((a, b) => a + b, 0);
  return p.map((x) => x / s);
}

/**
 * Buy-only LMSR trade (shares per bucket, base units) that moves prices `p` a fraction `alpha` of the way
 * (geometrically) toward `target`: Δ_i = α·b·ln(target_i / p_i), shifted so the smallest Δ is 0.
 */
export function sharesToward(p: number[], target: number[], b: number, alpha: number): bigint[] {
  const d = p.map((pi, i) => alpha * b * Math.log(target[i] / pi));
  const m = Math.min(...d);
  return d.map((x) => BigInt(Math.max(0, Math.floor(x - m))));
}

/** Expected payout (base units) of `shares` under belief `bel`: Σ bel_i · shares_i. */
export const expectedPayout = (shares: bigint[], bel: number[]) => shares.reduce((a, s, i) => a + Number(s) * bel[i], 0);

/** Seeded PRNG in [0,1) (mulberry32), so bot runs are reproducible with --seed. */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** Standard normal from a uniform source (Box-Muller). */
export function gauss(r: () => number) {
  const u = Math.max(r(), 1e-12), v = r();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/**
 * Sunday-perp signal (backtest/BACKTEST.md): the weekend move of the 24/7 stock perp since the Friday reference
 * predicts the Monday gap (direction right 77% of the time when |move| > 0.5%). Belief: gap ~ Normal(β·move, sd).
 */
export const PERP_BETA = 1.0;
export const PERP_RESID_SD_BPS = 150;
export function perpBelief(perpMoveBps: number, edges: number[], beta = PERP_BETA, sd = PERP_RESID_SD_BPS) {
  return normalBuckets(beta * perpMoveBps, sd, edges);
}
