// Prior for a new market: normal fit to historical gaps -> 11 bucket probabilities in bps.
import { DEFAULT_EDGES_BPS } from "./config.ts";
import { fixtureIndex } from "./pyth.ts";

// Abramowitz-Stegun 7.1.26 erf, |err| < 1.5e-7
function erf(x: number): number {
  const s = Math.sign(x); x = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * x);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return s * y;
}
export const normCdf = (x: number) => 0.5 * (1 + erf(x / Math.SQRT2));

export const DEFAULT_SD_BPS = 150;
export const FLOOR = 0.01;

/**
 * Fit mean and standard deviation to gaps (bps); bucket probabilities from the normal CDF at the
 * edges; floor each at 1%, renormalize, convert to integer bps summing exactly 10000.
 */
export function priorFromGaps(gaps: number[], edges = DEFAULT_EDGES_BPS) {
  let mu = 0, sd = DEFAULT_SD_BPS;
  if (gaps.length >= 2) {
    mu = gaps.reduce((a, b) => a + b, 0) / gaps.length;
    sd = Math.sqrt(gaps.reduce((a, g) => a + (g - mu) ** 2, 0) / (gaps.length - 1));
    if (!(sd > 10)) sd = DEFAULT_SD_BPS;
  }
  return { bps: priorBps(mu, sd, edges), mu, sd, n: gaps.length };
}

/** Bucket probabilities for gap ~ Normal(mu, sd) (bps), floored at 1%, as integer bps summing to exactly 10000. */
export function priorBps(mu: number, sd: number, edges = DEFAULT_EDGES_BPS): number[] {
  const cdf = edges.map((e) => normCdf((e - mu) / sd));
  const p = [cdf[0], ...edges.slice(1).map((_, i) => cdf[i + 1] - cdf[i]), 1 - cdf[cdf.length - 1]];
  // floor, renormalize; repeat since renormalizing can push a floored bucket under the floor
  let q = p.map((x) => Math.max(x, FLOOR));
  for (let k = 0; k < 5; k++) {
    const s = q.reduce((a, b) => a + b, 0);
    q = q.map((x) => Math.max(x / s, FLOOR));
  }
  const s = q.reduce((a, b) => a + b, 0);
  const bps = q.map((x) => Math.max(1, Math.round((x / s) * 10000)));
  const diff = 10000 - bps.reduce((a, b) => a + b, 0);
  bps[bps.indexOf(Math.max(...bps))] += diff;
  return bps;
}

export function priorForSymbol(symbol: string, edges = DEFAULT_EDGES_BPS) {
  const gaps = fixtureIndex().filter((m) => m.symbol === symbol.toUpperCase()).map((m) => m.gap_bps);
  return priorFromGaps(gaps, edges);
}
