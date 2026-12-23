import { describe, expect, it } from 'vitest';
import { leadRows, leadsWithFeed, weekendFlag } from './feedLead';
import type { Market, MarketSnapshot, Status } from '../lib/types';

const at = (iso: string) => new Date(iso);

describe('weekendFlag', () => {
  it('reads ?weekend= from the search or the hash query', () => {
    expect(weekendFlag('?weekend=1', '')).toBe(true);
    expect(weekendFlag('', '#/?weekend=1')).toBe(true);
    expect(weekendFlag('?deployment=sandbox&weekend=0', '#/')).toBe(false);
    expect(weekendFlag('?weekend=true', '')).toBe(true);
    expect(weekendFlag('', '#/markets')).toBeNull();
    expect(weekendFlag('?weekend=maybe', '')).toBeNull();
  });
  it('lets the hash win over the search', () => {
    expect(weekendFlag('?weekend=1', '#/?weekend=0')).toBe(false);
  });
});

describe('leadsWithFeed', () => {
  it('leads with the feed from the Christmas early close (Thu 18:00 UTC) to the Monday bell (14:30 UTC)', () => {
    expect(leadsWithFeed(at('2026-12-24T17:59:00Z'))).toBe(false);
    expect(leadsWithFeed(at('2026-12-24T18:00:00Z'))).toBe(true);
    expect(leadsWithFeed(at('2026-12-26T12:00:00Z'))).toBe(true);
    expect(leadsWithFeed(at('2026-12-28T14:29:00Z'))).toBe(true);
    expect(leadsWithFeed(at('2026-12-28T14:30:00Z'))).toBe(false);
  });
  it('a normal weekend runs Fri 21:00 UTC to Mon 14:30 UTC (winter time)', () => {
    expect(leadsWithFeed(at('2027-01-08T20:59:00Z'))).toBe(false);
    expect(leadsWithFeed(at('2027-01-08T21:00:00Z'))).toBe(true);
    expect(leadsWithFeed(at('2027-01-11T14:30:00Z'))).toBe(false);
  });
  it('the preview flag overrides the clock both ways', () => {
    expect(leadsWithFeed(at('2026-12-23T12:00:00Z'), '?weekend=1')).toBe(true);
    expect(leadsWithFeed(at('2026-12-26T12:00:00Z'), '', '#/?weekend=0')).toBe(false);
  });
});

function snap(id: number, symbol: string, o: { status?: Status; replay?: boolean; open?: number; ref?: number; implied?: number } = {}): MarketSnapshot {
  const market = {
    id,
    symbol,
    ref_price: BigInt(Math.round((o.ref ?? 100) * 1e5)),
    exponent: -5,
    open_ts_us: BigInt(o.open ?? 1_000) * 1_000_000n,
    close_ts: 500n,
    status: o.status ?? 'Open',
    replay: o.replay ?? false,
  } as unknown as Market;
  return { market, odds: [], impliedOpen: o.implied ?? 101 };
}

describe('leadRows', () => {
  it('one row per symbol, in the given order, from the newest open market', () => {
    const rows = leadRows(
      [snap(1, 'TSLA', { open: 1_000, ref: 400, implied: 405 }), snap(2, 'TSLA', { open: 2_000, ref: 410, implied: 412.5 }), snap(3, 'QQQ', { ref: 600, implied: 598 })],
      ['TSLA', 'QQQ', 'VOO'],
    );
    expect(rows.map((r) => r.symbol)).toEqual(['TSLA', 'QQQ', 'VOO']);
    expect(rows[0].friday).toBeCloseTo(410, 6);
    expect(rows[0]).toMatchObject({ forecast: 412.5, marketId: 2 });
    expect(rows[1].friday).toBeCloseTo(600, 6);
    expect(rows[1]).toMatchObject({ forecast: 598, marketId: 3 });
    expect(rows[2]).toEqual({ symbol: 'VOO', friday: null, forecast: null, marketId: null });
  });
  it('skips settled, voided and replay markets', () => {
    const rows = leadRows([snap(1, 'TSLA', { status: 'Settled' }), snap(2, 'TSLA', { status: 'Voided' }), snap(3, 'TSLA', { replay: true })], ['TSLA']);
    expect(rows[0].marketId).toBeNull();
  });
  it('drops a forecast that is not a positive number', () => {
    expect(leadRows([snap(1, 'TSLA', { implied: Number.NaN })], ['TSLA'])[0].forecast).toBeNull();
  });
});
