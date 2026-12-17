import { describe, expect, it } from 'vitest';
import * as L from './lmsr';
import { planBundle, planDrawTrade, marketFloats } from './draw';
import { toUsdc } from './format';
import type { Market } from './types';

function market(): Market {
  const prior = L.normalPriorBps(200, L.DEFAULT_EDGES_BPS);
  return {
    id: 0, symbol: 'TSLA', feed_id: 1435, funder: 'G', ref_ts_us: 0n, ref_price: 43811411n, exponent: -5,
    open_ts_us: 0n, close_ts: 0n, b: 1_000_000_000n, fee_bps: 100, edges_bps: [...L.DEFAULT_EDGES_BPS],
    prior_bps: prior, shares: Array(11).fill(0n), collateral: 0n, fees: 0n, deposit: 0n, status: 'Open',
    open_price: 0n, winning: 99,
  };
}

const kl = (p: number[], q: number[]) => p.reduce((a, x, i) => a + x * Math.log(x / q[i]), 0);

describe('draw -> trade', () => {
  it('a drawing equal to the market odds buys nothing', () => {
    const m = market();
    const { b, prior, shares } = marketFloats(m);
    const plan = planDrawTrade(m, L.prices(b, prior, shares), 50);
    expect(plan.shares.every((s) => s === 0n)).toBe(true);
  });

  it('only buys buckets drawn above the market, and moves odds toward the drawing', () => {
    const m = market();
    const { b, prior, shares } = marketFloats(m);
    const odds = L.prices(b, prior, shares);
    const belief = L.normalise(odds.map((x, i) => (i >= 6 ? x * 3 : x)));
    const plan = planDrawTrade(m, belief, 1_000);
    plan.shares.forEach((s, i) => (i >= 6 ? expect(s).toBeGreaterThan(0n) : expect(s).toBe(0n)));
    expect(kl(belief, plan.oddsAfter)).toBeLessThan(kl(belief, odds));
  });

  it('never spends more than the budget', () => {
    const m = market();
    const belief = L.normalise([1, 1, 1, 1, 1, 1, 1, 30, 30, 1, 1]);
    for (const budget of [1, 5, 25, 80]) {
      const plan = planDrawTrade(m, belief, budget);
      expect(plan.estCost).toBeLessThanOrEqual(budget + 1e-6);
      expect(plan.scale).toBeGreaterThan(0);
      expect(plan.scale).toBeLessThanOrEqual(1);
    }
  });

  it('caps a drawing at the full trade when the budget is larger', () => {
    const m = market();
    const plan = planDrawTrade(m, L.normalise([1, 1, 1, 1, 1, 2, 1, 1, 1, 1, 1]), 10_000);
    expect(plan.scale).toBe(1);
    expect(plan.estCost).toBeLessThan(10_000);
    expect(plan.estCost).toBeCloseTo(plan.fullCost, 4);
  });

  it('Up buys equal shares in the up buckets and uses the budget', () => {
    const m = market();
    const plan = planBundle(m, L.UP_GROUP, 20);
    const up = plan.shares.slice(6).map(toUsdc);
    up.forEach((x) => expect(x).toBeCloseTo(up[0], 6));
    plan.shares.slice(0, 6).forEach((s) => expect(s).toBe(0n));
    expect(plan.estCost).toBeLessThanOrEqual(20 + 1e-6);
    expect(plan.estCost).toBeGreaterThan(19.9);
    // A share that pays $1 if up must cost less than $1 each.
    expect(plan.estCost / up[0]).toBeLessThan(1.01);
  });
});
