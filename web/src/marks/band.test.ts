import { describe, expect, it } from 'vitest';
import { DEFAULT_EDGES_BPS, impliedOpen, normalPriorBps } from '../lib/lmsr';
import type { Market, MarketSnapshot } from '../lib/types';
import { bandText, bucketBounds, changeVs, markBand, markCall, markUsd, pickMarks, quantileBps, rawMark, settledLate, verifiedWords } from './band';

const E = DEFAULT_EDGES_BPS;
const flat = (n: number) => Array(n).fill(1 / n);

describe('uncertainty band', () => {
  it('spreads tails 200 bps wide, like bucketMids', () => {
    const b = bucketBounds(E);
    expect(b).toHaveLength(11);
    expect(b[0]).toEqual([-800, -600]);
    expect(b[5]).toEqual([-50, 50]);
    expect(b[10]).toEqual([600, 800]);
  });

  it('interpolates the quantile inside a range', () => {
    const odds = Array(11).fill(0);
    odds[5] = 1; // all on −0.5% … +0.5%
    expect(quantileBps(odds, E, 0.5)).toBeCloseTo(0);
    expect(quantileBps(odds, E, 0.16)).toBeCloseTo(-50 + 0.16 * 100);
    expect(quantileBps(odds, E, 0.84)).toBeCloseTo(-50 + 0.84 * 100);
  });

  it('is symmetric for a symmetric prior and widens with the spread', () => {
    const tight = normalPriorBps(150, E).map((p) => p / 10_000);
    const wide = normalPriorBps(400, E).map((p) => p / 10_000);
    const t = markBand(100, tight, E);
    const w = markBand(100, wide, E);
    expect(t.loBps).toBeCloseTo(-t.hiBps, 6);
    expect(t.lo).toBeLessThan(100);
    expect(t.hi).toBeGreaterThan(100);
    expect(w.hiBps - w.loBps).toBeGreaterThan(t.hiBps - t.loBps);
    expect(t.level).toBe(0.68);
  });

  it('contains the mark and stays inside the outer bounds', () => {
    const odds = [0.01, 0.02, 0.04, 0.08, 0.15, 0.2, 0.22, 0.15, 0.08, 0.03, 0.02];
    const b = markBand(250, odds, E);
    const mark = impliedOpen(250, odds, E);
    expect(b.lo).toBeLessThan(mark);
    expect(b.hi).toBeGreaterThan(mark);
    expect(b.loBps).toBeGreaterThanOrEqual(-800);
    expect(b.hiBps).toBeLessThanOrEqual(800);
  });

  it('does not need odds that sum to exactly 1', () => {
    const a = markBand(100, flat(11), E);
    const b = markBand(100, flat(11).map((p) => p * 1.02), E);
    expect(b.lo).toBeCloseTo(a.lo, 9);
    expect(b.hi).toBeCloseTo(a.hi, 9);
    expect(quantileBps(Array(11).fill(0), E, 0.5)).toBe(0);
  });

  it('reads as "likely $X – $Y"', () => {
    expect(bandText({ lo: 248.104, hi: 256.4 })).toBe('likely $248.10 – $256.40');
    expect(bandText({ lo: 1234.4, hi: 1300.6 })).toBe('likely $1,234 – $1,301');
  });
});

describe('mark formatting', () => {
  it('signs the change and colours only real moves', () => {
    expect(changeVs(250, 252.1)).toMatchObject({ text: '+0.84%', dir: 'up' });
    expect(changeVs(250, 247)).toMatchObject({ text: '−1.20%', dir: 'down' });
    expect(changeVs(250, 250.001)).toMatchObject({ text: '0.00%', dir: 'flat' });
    expect(changeVs(0, 10).text).toBe('–');
  });

  it('turns the SEP-40 integer into dollars and back into the raw answer', () => {
    expect(markUsd(2523100000n, 7)).toBeCloseTo(252.31);
    expect(rawMark(2523100000n, 7)).toBe('252.3100000');
    expect(rawMark(5n, 7)).toBe('0.0000005');
    expect(rawMark(-15n, 1)).toBe('-1.5');
    expect(rawMark(42n, 0)).toBe('42');
  });

  it('names the call other contracts make', () => {
    expect(markCall('TSLA')).toBe('lastprice(Other("TSLA"))');
  });
});

const market = (over: Partial<Market>): Market => ({
  id: 0,
  symbol: 'TSLA',
  feed_id: 1,
  funder: 'G',
  ref_ts_us: 1_000_000n,
  ref_price: 25_000n,
  exponent: -2,
  open_ts_us: 2_000_000_000_000n,
  close_ts: 1_900_000n,
  b: 1n,
  fee_bps: 100,
  edges_bps: E,
  prior_bps: [],
  shares: [],
  collateral: 0n,
  fees: 0n,
  deposit: 0n,
  status: 'Open',
  open_price: 0n,
  winning: 99,
  replay: false,
  ...over,
});
const snap = (m: Partial<Market>): MarketSnapshot => ({ market: market(m), odds: flat(11), impliedOpen: 250 });

describe('picking the mark per stock', () => {
  it('uses the open market with the latest open, skips replays, and keeps the last settled one', () => {
    const picks = pickMarks(
      [
        snap({ id: 1, status: 'Settled', open_ts_us: 1_000_000_000_000n }),
        snap({ id: 2, status: 'Open', open_ts_us: 3_000_000_000_000n }),
        snap({ id: 3, status: 'Open', open_ts_us: 2_500_000_000_000n }),
        snap({ id: 4, status: 'Open', replay: true, open_ts_us: 9_000_000_000_000n }),
        snap({ id: 5, symbol: 'QQQ', status: 'Settled' }),
      ],
      ['TSLA', 'QQQ', 'VOO'],
    );
    expect(picks.map((p) => p.symbol)).toEqual(['TSLA', 'QQQ', 'VOO']);
    expect(picks[0].open?.market.id).toBe(2);
    expect(picks[0].settled?.market.id).toBe(1);
    expect(picks[1].open).toBeNull();
    expect(picks[1].settled?.market.id).toBe(5);
    expect(picks[2]).toEqual({ symbol: 'VOO', open: null, settled: null });
  });

  it('adds practice symbols found in the list', () => {
    const picks = pickMarks([snap({ id: 1, symbol: 'SYNTH_B' }), snap({ id: 2, symbol: 'SYNTH_A' })]);
    expect(picks.map((p) => p.symbol)).toEqual(['SYNTH_A', 'SYNTH_B']);
  });
});

describe('verified settlement', () => {
  it('spots settle_late from the settling message time', () => {
    expect(settledLate(market({ status: 'Settled', settle_ts_us: 2_000_000_000_000n }))).toBe(false);
    expect(settledLate(market({ status: 'Settled', settle_ts_us: 2_000_300_000_000n }))).toBe(true);
    expect(settledLate(market({ status: 'Settled' }))).toBe(false);
    expect(settledLate(market({ status: 'Open', settle_ts_us: 2_000_300_000_000n }))).toBe(false);
  });

  it('says what was checked, and never claims Pyth for practice or the demo', () => {
    expect(verifiedWords('pyth', false)).toEqual({ badge: 'Verified on-chain', body: 'The contract checked Pyth’s signature on the 09:30 price before paying out.' });
    expect(verifiedWords('pyth', true).badge).toBe('Verified on-chain (late open)');
    expect(verifiedWords('pyth', true).body).toMatch(/stale/);
    expect(verifiedWords('synthetic', false).body).toMatch(/test signer, checked the same way/);
    expect(verifiedWords('synthetic', false).body).not.toMatch(/Pyth/);
    expect(verifiedWords('mock', false).badge).not.toMatch(/on-chain/);
  });
});
