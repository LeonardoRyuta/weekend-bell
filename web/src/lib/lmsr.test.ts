import { describe, expect, it } from 'vitest';
import * as L from './lmsr';

const prior = L.normalPriorBps(200, L.DEFAULT_EDGES_BPS).map((x) => x / 10_000);
const b = 100;
const zero = Array(11).fill(0);

describe('lmsr', () => {
  it('normal prior sums to 10000 bps with the 1% floor', () => {
    const bps = L.normalPriorBps(200, L.DEFAULT_EDGES_BPS);
    expect(bps.reduce((a, x) => a + x, 0)).toBe(10_000);
    expect(Math.min(...bps)).toBeGreaterThanOrEqual(99);
  });

  it('starts at the prior and prices sum to 1', () => {
    const p = L.prices(b, prior, zero);
    p.forEach((x, i) => expect(x).toBeCloseTo(prior[i], 12));
    const after = L.prices(b, prior, [0, 3, 50, 0, 0, 12, 0, 0, 7, 0, 1]);
    expect(after.reduce((a, x) => a + x, 0)).toBeCloseTo(1, 12);
  });

  it('buying then selling the same shares never profits', () => {
    const delta = [0, 0, 5, 20, 40, 0, 0, 3, 0, 0, 0];
    const cost = L.buyCost(b, prior, zero, delta);
    const back = L.sellProceeds(b, prior, delta, delta);
    expect(back).toBeLessThanOrEqual(cost + 1e-9);
    expect(L.withSellFee(back, 100)).toBeLessThan(L.withBuyFee(cost, 100));
  });

  it('the market maker never loses more than b ln(1/min p)', () => {
    const cap = L.maxLoss(b, prior);
    for (let k = 0; k < 11; k++) {
      const delta = zero.map((_, i) => (i === k ? 5_000 : 0));
      const paid = L.buyCost(b, prior, zero, delta);
      expect(5_000 - paid).toBeLessThanOrEqual(cap + 1e-6);
    }
  });

  it('a winning share costs less than 1 and buying raises its price', () => {
    const delta = zero.map((_, i) => (i === 7 ? 1 : 0));
    expect(L.buyCost(b, prior, zero, delta)).toBeLessThan(1);
    expect(L.prices(b, prior, delta)[7]).toBeGreaterThan(prior[7]);
  });

  it('gap and bucket maths match the contract rules', () => {
    expect(L.gapBps(44794000n, 43811411n)).toBe(224n);
    expect(L.gapBps(99n, 100n)).toBe(-100n);
    expect(L.gapBps(999_999n, 1_000_000n)).toBe(-1n); // floors toward -inf
    expect(L.bucketForGap(224, L.DEFAULT_EDGES_BPS)).toBe(7);
    expect(L.bucketForGap(-600, L.DEFAULT_EDGES_BPS)).toBe(1);
    expect(L.bucketForGap(-601, L.DEFAULT_EDGES_BPS)).toBe(0);
    expect(L.bucketForGap(600, L.DEFAULT_EDGES_BPS)).toBe(10);
  });

  it('implied open sits at the reference under a symmetric prior', () => {
    expect(L.impliedOpen(100, prior, L.DEFAULT_EDGES_BPS)).toBeCloseTo(100, 1);
  });
});
