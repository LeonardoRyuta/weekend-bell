// What it costs to push the weekend mark (the market's implied open, which SEP-40
// lastprice returns) by a given number of bps. Local estimate from the market's public
// state; when the contract exposes mark_cost (v3) the UI shows that number instead.
//
// The cheapest way to move the odds-weighted mean of the bucket mid-points is an
// exponential tilt p'_i ∝ p_i * e^(λ * mid_i) (minimum-KL change). In an LMSR the buy that
// reaches p' is delta_i = b * ln(p'_i / p_i) shifted up so the smallest is 0 (buys only).

import * as L from '../lib/lmsr';
import type { Market } from '../lib/types';
import { floats } from './span';

export interface MarkMove {
  /** Cost incl. fee in USDC; Infinity if the move is past the outermost range. */
  cost: number;
  /** Share vector (USDC units) of the cheapest buy. */
  delta: number[];
}

const mean = (p: number[], mids: number[]) => p.reduce((a, x, i) => a + x * mids[i], 0);

function tilt(p: number[], mids: number[], lambda: number): number[] {
  const z = mids.map((x, i) => Math.log(p[i]) + lambda * x);
  const m = Math.max(...z);
  const e = z.map((x) => Math.exp(x - m));
  const s = e.reduce((a, x) => a + x, 0);
  return e.map((x) => x / s);
}

export function costToMoveMark(m: Market, moveBps: number): MarkMove {
  const { b, prior, shares } = floats(m);
  const p = L.prices(b, prior, shares);
  const mids = L.bucketMids(m.edges_bps);
  const target = mean(p, mids) + moveBps;
  const lo = Math.min(...mids);
  const hi = Math.max(...mids);
  if (moveBps === 0) return { cost: 0, delta: p.map(() => 0) };
  if (target >= hi || target <= lo) return { cost: Infinity, delta: p.map(() => 0) };
  // mean(tilt(λ)) is increasing in λ: bisect.
  const sign = moveBps > 0 ? 1 : -1;
  let a = 0;
  let z = sign * 1e-3;
  while (sign * (mean(tilt(p, mids, z), mids) - target) < 0 && Math.abs(z) < 10) z *= 2;
  for (let it = 0; it < 100; it++) {
    const mid = (a + z) / 2;
    if (sign * (mean(tilt(p, mids, mid), mids) - target) < 0) a = mid;
    else z = mid;
  }
  const q = tilt(p, mids, z);
  const raw = q.map((x, i) => b * Math.log(x / p[i]));
  const base = Math.min(...raw);
  const delta = raw.map((x) => x - base);
  return { cost: L.withBuyFee(L.buyCost(b, prior, shares, delta), m.fee_bps), delta };
}
