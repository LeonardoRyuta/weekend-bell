import { describe, expect, it } from 'vitest';
import * as L from '../lib/lmsr';
import { bucketsForPrices, cleanBuckets, floats, isContiguous, payoutPerOutcome, planSpan, spanBetween, spanCost, spanSharesFor } from './span';
import { costToMoveMark } from './mark';
import { EDGES_11, EDGES_12, market } from './fixtures';

describe('span trades', () => {
  it('closed-form cost matches the LMSR cost function', () => {
    const m = market();
    const { b, prior, shares } = floats(m);
    const odds = L.prices(b, prior, shares);
    const set = [5, 6, 7];
    const P = set.reduce((a, i) => a + odds[i], 0);
    const s = 37.5;
    const direct = L.buyCost(b, prior, shares, L.bundleDirection(set).map((x) => x * s));
    expect(spanCost(b, P, s)).toBeCloseTo(direct, 9);
    expect(spanSharesFor(b, P, direct)).toBeCloseTo(s, 9);
  });

  for (const [name, edges] of [['11-bucket', EDGES_11], ['12-bucket', EDGES_12]] as const) {
    it(`${name}: equal payout whichever bucket of the span wins, nothing outside it`, () => {
      const m = market(edges, edges.map((_, i) => BigInt(i * 3_000_000)).concat([0n]));
      const plan = planSpan(m, [4, 5, 6, 7], 20);
      const pay = payoutPerOutcome(plan.shares);
      const inSpan = pay.filter((_, i) => [4, 5, 6, 7].includes(i));
      expect(new Set(plan.shares.filter((s) => s > 0n)).size).toBe(1);
      expect(inSpan.every((x) => x === plan.payout)).toBe(true);
      expect(pay.filter((_, i) => ![4, 5, 6, 7].includes(i)).every((x) => x === 0)).toBe(true);
      expect(plan.shares).toHaveLength(edges.length + 1);
    });
  }

  it('spends the budget (within rounding) and never more', () => {
    const m = market();
    for (const budget of [1, 16.81, 100, 500]) {
      const plan = planSpan(m, [3, 4, 5], budget);
      expect(plan.estCost).toBeLessThanOrEqual(budget + 1e-6);
      expect(plan.estCost).toBeGreaterThan(budget * 0.999);
    }
  });

  it('a cheaper span (lower odds) pays more for the same budget', () => {
    const m = market();
    expect(planSpan(m, [9, 10], 10).payout).toBeGreaterThan(planSpan(m, [4, 5, 6], 10).payout);
  });

  it('refuses empty, every-bucket and zero-budget trades', () => {
    const m = market();
    expect(planSpan(m, [], 10).shares.every((s) => s === 0n)).toBe(true);
    expect(planSpan(m, spanBetween(0, 10), 10).shares.every((s) => s === 0n)).toBe(true);
    expect(planSpan(m, [5], 0).shares.every((s) => s === 0n)).toBe(true);
  });

  it('cleans and orders bucket lists', () => {
    expect(cleanBuckets([7, 3, 3, -1, 12, 5.5], 11)).toEqual([3, 7]);
    expect(spanBetween(6, 2)).toEqual([2, 3, 4, 5, 6]);
    expect(isContiguous([2, 3, 4])).toBe(true);
    expect(isContiguous([0, 1, 9, 10])).toBe(false);
  });

  it('maps a low/high price to the overlapping ranges', () => {
    const m = market(); // ref $100
    expect(bucketsForPrices(m, 99.6, 100.4)).toEqual([5]);
    expect(bucketsForPrices(m, 101, 99)).toEqual([4, 5, 6]);
    // A high price exactly on an edge (+1.5% = $101.50) stays in the range below.
    expect(bucketsForPrices(m, 100.6, 101.5)).toEqual([6]);
    expect(bucketsForPrices(m, 50, 200)).toEqual(spanBetween(0, 10));
  });
});

describe('cost to move the mark', () => {
  it('is zero for no move, grows with the move, and is infinite past the last range', () => {
    const m = market();
    expect(costToMoveMark(m, 0).cost).toBe(0);
    const a = costToMoveMark(m, 25).cost;
    const b = costToMoveMark(m, 100).cost;
    expect(a).toBeGreaterThan(0);
    expect(b).toBeGreaterThan(a);
    expect(costToMoveMark(m, -100).cost).toBeGreaterThan(0);
    expect(costToMoveMark(m, 5_000).cost).toBe(Infinity);
  });

  it('the buy actually moves the implied open by the target', () => {
    const m = market();
    const { b, prior, shares } = floats(m);
    const before = L.impliedOpen(100, L.prices(b, prior, shares), m.edges_bps);
    const { delta } = costToMoveMark(m, 100);
    const after = L.impliedOpen(100, L.prices(b, prior, shares.map((s, i) => s + delta[i])), m.edges_bps);
    expect(((after - before) / 100) * 10_000).toBeCloseTo(100, 3);
    expect(Math.min(...delta)).toBeCloseTo(0, 9);
  });
});
