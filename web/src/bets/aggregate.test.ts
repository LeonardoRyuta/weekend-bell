import { describe, expect, it } from 'vitest';
import { aggregate, betState, collectable, summarize, toBet } from './aggregate';
import { readLedger, recordCollect, recordTrade } from './ledger';
import { market } from '../trade/fixtures';
import { UNIT, type Market, type MarketSnapshot } from '../lib/types';

// Synthetic market: start $100.00, 11 ranges; range 5 is $99.50 to $100.50.
const NOW = Date.UTC(2026, 11, 21, 21, 0);
const snapOf = (over: Partial<Market>): MarketSnapshot => {
  const m = { ...market(), close_ts: BigInt(NOW / 1000 + 600), open_ts_us: BigInt(NOW + 900_000) * 1000n, ...over };
  return { market: m, odds: m.prior_bps.map((p) => p / 10_000), impliedOpen: 100 };
};
const pos = (i: number, usdc: number) => Array.from({ length: 11 }, (_, k) => (k === i ? BigInt(Math.round(usdc * 100)) * (UNIT / 100n) : 0n));

describe('bet states', () => {
  it('open, waiting, won, lost and refund', () => {
    expect(betState(snapOf({}).market, pos(5, 18.11), NOW)).toBe('open');
    expect(betState(snapOf({ close_ts: BigInt(NOW / 1000 - 1) }).market, pos(5, 1), NOW)).toBe('waiting');
    expect(betState(snapOf({ status: 'Settled', winning: 5 }).market, pos(5, 1), NOW)).toBe('won');
    expect(betState(snapOf({ status: 'Settled', winning: 6 }).market, pos(5, 1), NOW)).toBe('lost');
    expect(betState(snapOf({ status: 'Voided' }).market, pos(5, 1), NOW)).toBe('refund');
  });

  it('empty positions are not bets', () => {
    expect(toBet({ deployment: 'sandbox', mode: 'practice', snap: snapOf({}), position: Array(11).fill(0n) }, NOW)).toBeNull();
  });

  it('sorts collectable first and totals what can be collected', () => {
    const bets = aggregate(
      [
        { deployment: 'sandbox', mode: 'practice', snap: snapOf({ id: 1 }), position: pos(5, 18.11), paid: 10 },
        { deployment: 'sandbox', mode: 'practice', snap: snapOf({ id: 2, status: 'Settled', winning: 5, open_price: 10_010_000n }), position: pos(5, 9.99) },
        { deployment: 'sandbox', mode: 'practice', snap: snapOf({ id: 3, status: 'Voided' }), position: pos(5, 4), voidPrices: Array(11).fill(0.5) },
        { deployment: 'sandbox', mode: 'practice', snap: snapOf({ id: 4, status: 'Settled', winning: 9, open_price: 10_434_000n }), position: pos(5, 18.11), paid: 10 },
      ],
      NOW,
    );
    expect(bets.map((b) => [b.marketId, b.state])).toEqual([
      [2, 'won'],
      [3, 'refund'],
      [1, 'open'],
      [4, 'lost'],
    ]);
    expect(collectable(bets)).toBeCloseTo(11.99, 2);
  });
});

describe('bet fields', () => {
  it('names practice symbols, describes the range and keeps the settled price', () => {
    const b = toBet({ deployment: 'sandbox', mode: 'practice', snap: snapOf({ symbol: 'SYNTH_A' }), position: pos(5, 18.11), paid: 10 }, NOW)!;
    expect(b.name).toBe('Stock A');
    expect(b.where).toBe('between $99.50 and $100.50');
    expect([b.payMin, b.payMax, b.paid]).toEqual([18.11, 18.11, 10]);
    const won = toBet({ deployment: 'main', mode: 'live', snap: snapOf({ status: 'Settled', winning: 5, open_price: 10_010_000n }), position: pos(5, 18.11) }, NOW)!;
    expect([won.settledAt, won.collect, won.paid]).toEqual([100.1, 18.11, null]);
  });
});

describe('portfolio summary', () => {
  it('counts open stakes, lost stakes and collected profit', () => {
    const open = toBet({ deployment: 'main', mode: 'live', snap: snapOf({}), position: pos(5, 18.11), paid: 10 }, NOW)!;
    const lost = toBet({ deployment: 'main', mode: 'live', snap: snapOf({ status: 'Settled', winning: 9, open_price: 10_434_000n }), position: pos(5, 18.11), paid: 4 }, NOW)!;
    const s = summarize([open, lost], { 3: { paid: 5, collected: 12.5 }, 9: { paid: 2 } });
    expect(s).toEqual({ inOpen: 10, pnl: 3.5 });
  });

  it('counts wins waiting to be collected, and skips bets whose price paid is unknown', () => {
    const won = toBet({ deployment: 'main', mode: 'live', snap: snapOf({ status: 'Settled', winning: 5, open_price: 10_010_000n }), position: pos(5, 18.11), paid: 6 }, NOW)!;
    const unknown = toBet({ deployment: 'main', mode: 'live', snap: snapOf({ status: 'Settled', winning: 5, open_price: 10_010_000n }), position: pos(5, 5) }, NOW)!;
    expect(summarize([won, unknown], { 4: { paid: 0, collected: 9 } }).pnl).toBe(12.11);
  });
});

describe('ledger', () => {
  it('nets buys and sells and remembers collects', () => {
    const mem = new Map<string, string>();
    const store = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
    recordTrade('C1', 'G1', 7, 10, { symbol: 'SYNTH_A' }, store);
    recordTrade('C1', 'G1', 7, -4.2, {}, store);
    recordCollect('C1', 'G1', 7, 18.11, {}, 5, store);
    expect(readLedger('C1', 'G1', store)[7]).toEqual({ paid: 5.8, symbol: 'SYNTH_A', collected: 18.11, collectedAt: 5 });
    expect(readLedger('C1', 'G2', store)).toEqual({});
  });
});
