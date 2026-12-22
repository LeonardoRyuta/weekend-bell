import { describe, expect, it } from 'vitest';
import { boughtText, moveText, multipleText, sideQuote } from './sides';
import { EDGES_12_BPS } from '../lib/mock';
import * as L from '../lib/lmsr';
import type { Market, MarketSnapshot } from '../lib/types';

const UNIT = 10_000_000n;
function snap(): MarketSnapshot {
  const prior = L.normalPriorBps(200, EDGES_12_BPS);
  const market = {
    id: 1, symbol: 'TSLA', feed_id: 1, funder: 'G', ref_ts_us: 0n, ref_price: 40000n, exponent: -2, open_ts_us: 0n, close_ts: 0n,
    b: 100n * UNIT, fee_bps: 100, edges_bps: EDGES_12_BPS, prior_bps: prior, shares: prior.map(() => 0n), collateral: 0n, fees: 0n,
    deposit: 0n, status: 'Open', open_price: 0n, winning: 0,
  } as Market;
  const odds = L.prices(100, prior.map((p) => p / 10_000), prior.map(() => 0));
  return { market, odds, impliedOpen: L.impliedOpen(400, odds, EDGES_12_BPS) };
}

describe('Higher / Lower quotes', () => {
  it('uses the exact reference line and roughly doubles your money on a symmetric market', () => {
    const s = snap();
    const up = sideQuote(s, 'higher', 10)!;
    const down = sideQuote(s, 'lower', 10)!;
    expect(up.line).toBe(400);
    expect(down.line).toBe(400);
    expect(up.chance + down.chance).toBeCloseTo(1, 6);
    expect(up.multiple).toBeGreaterThan(1.7);
    expect(up.multiple).toBeLessThan(2.1);
    expect(up.estCost).toBeLessThanOrEqual(10.0001);
  });

  it('moves the forecast the way you bet', () => {
    const s = snap();
    const up = sideQuote(s, 'higher', 10)!;
    const down = sideQuote(s, 'lower', 10)!;
    expect(up.forecastAfter).toBeGreaterThan(up.forecastNow);
    expect(down.forecastAfter).toBeLessThan(down.forecastNow);
  });

  it('formats multiples and moves', () => {
    expect(multipleText(1.912)).toBe('1.9x');
    expect(multipleText(1.049)).toBe('1.05x');
    expect(multipleText(0)).toBe('–');
    expect(moveText(0.071)).toBe('+$0.07');
    expect(moveText(-0.12)).toBe('−$0.12');
    expect(moveText(0.001)).toBe('+$0.00');
  });
});

describe('boughtText', () => {
  it('says what was bought and when the result comes', () => {
    expect(boughtText({ amount: 10, name: 'Tesla', side: 'higher', resultAt: '22:30' })).toBe('Bet placed: $10 on Tesla higher. Result at 22:30.');
    expect(boughtText({ amount: 2.5, name: 'US500', side: 'lower', resultAt: 'Monday’s open (9:30 ET)' })).toBe('Bet placed: $2.50 on US500 lower. Result at Monday’s open (9:30 ET).');
  });
});
