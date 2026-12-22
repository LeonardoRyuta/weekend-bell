import { describe, expect, it } from 'vitest';
import { forecastHistory } from './forecastHistory';
import * as L from './lmsr';
import { EDGES_12_BPS } from './mock';
import type { Market, TradeEvent } from './types';

const U = 10_000_000n;
describe('forecast history', () => {
  it('starts at the prior forecast and ends at today’s', () => {
    const prior = L.normalPriorBps(200, EDGES_12_BPS);
    const up = prior.map((_, i) => (i >= 7 ? 5n * U : 0n));
    const m = { ref_price: 10000n, exponent: -2, b: 100n * U, prior_bps: prior, edges_bps: EDGES_12_BPS, shares: up } as unknown as Market;
    const trades: TradeEvent[] = [{ kind: 'buy', user: 'G', shares: up, amount: 0n, at: 2000, txHash: 'h' }];
    const pts = forecastHistory(m, trades, 1000, 3000);
    const p0 = L.impliedOpen(100, L.prices(100, prior.map((p) => p / 10_000), prior.map(() => 0)), EDGES_12_BPS);
    expect(pts.map((p) => p.t)).toEqual([1000, 2000, 3000]);
    expect(pts[0].v).toBeCloseTo(p0, 9);
    expect(pts[1].v).toBeGreaterThan(pts[0].v);
    expect(pts[2].v).toBeCloseTo(pts[1].v, 9);
  });
});
