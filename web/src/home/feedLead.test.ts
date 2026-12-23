import { describe, expect, it } from 'vitest';
import { lastRows, leadRows, leadsWithFeed, leadView, scoredForecast, weekendFlag } from './feedLead';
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

function snap(id: number, symbol: string, o: { status?: Status; replay?: boolean; open?: number; ref?: number; implied?: number; opened?: number; shares?: bigint[] } = {}): MarketSnapshot {
  const market = {
    id,
    symbol,
    ref_price: BigInt(Math.round((o.ref ?? 100) * 1e5)),
    open_price: BigInt(Math.round((o.opened ?? 102) * 1e5)),
    ref_ts_us: 1_766_091_600_000_000n,
    exponent: -5,
    open_ts_us: BigInt(o.open ?? 1_000) * 1_000_000n,
    close_ts: 500n,
    status: o.status ?? 'Open',
    replay: o.replay ?? false,
    shares: o.shares ?? [0n, 5n, 0n],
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

describe('lastRows', () => {
  const v2 = 'CPREV';
  it('takes the newest settled, non-replay market per symbol across contracts', () => {
    const rows = lastRows(
      [
        { contractId: 'CNOW', snaps: [snap(1, 'TSLA', { status: 'Settled', open: 1_000, ref: 390, opened: 395, implied: 391 }), snap(2, 'TSLA', { status: 'Settled', replay: true, open: 9_000 })] },
        { contractId: v2, snaps: [snap(2, 'TSLA', { status: 'Settled', open: 2_000, ref: 393.28, opened: 401.38, implied: 393.33 }), snap(3, 'QQQ', { status: 'Open' })] },
      ],
      ['TSLA', 'QQQ'],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].symbol).toBe('TSLA');
    expect(rows[0].friday).toBeCloseTo(393.28, 6);
    expect(rows[0].open).toBeCloseTo(401.38, 6);
    expect(rows[0].forecast).toBeCloseTo(393.33, 6);
    expect(rows[0].settleTx).toBeNull();
    expect(rows[0].ref.toISOString()).toBe('2025-12-18T21:00:00.000Z');
  });
  it('prefers the scoreboard forecast and settle tx for the same contract and id', () => {
    const lists = [{ contractId: v2, snaps: [snap(4, 'VOO', { status: 'Settled', opened: 600, implied: 1 })] }];
    const [r] = lastRows(lists, ['VOO'], [{ contractId: 'OTHER', marketId: 4, crowdErrorBps: 999 }, { contractId: v2, marketId: 4, crowdErrorBps: -50, settleTx: 'abc' }]);
    expect(r.forecast).toBeCloseTo(597, 6);
    expect(r.settleTx).toBe('abc');
  });
  it('drops a forecast that is not a positive number', () => {
    expect(lastRows([{ contractId: v2, snaps: [snap(4, 'VOO', { status: 'Settled', implied: 0 })] }], ['VOO'])[0].forecast).toBeNull();
  });
  it('shows no forecast for a market nobody bet on (its starting spread is not a forecast)', () => {
    // Weekend 1: the scoreboard says 0 trades, and its crowd error is just the prior's.
    const lists = [{ contractId: v2, snaps: [snap(2, 'TSLA', { status: 'Settled', implied: 393.33 })] }];
    const [byScore] = lastRows(lists, ['TSLA'], [{ contractId: v2, marketId: 2, crowdErrorBps: -200.5, trades: 0, settleTx: 'bf60' }]);
    expect(byScore).toMatchObject({ noBets: true, forecast: null, settleTx: 'bf60' });
    // No scoreboard entry: no shares were ever bought.
    const [byShares] = lastRows([{ contractId: v2, snaps: [snap(2, 'TSLA', { status: 'Settled', shares: [0n, 0n, 0n] })] }], ['TSLA']);
    expect(byShares).toMatchObject({ noBets: true, forecast: null });
    // Traded: the forecast stays.
    const [traded] = lastRows(lists, ['TSLA'], [{ contractId: v2, marketId: 2, crowdErrorBps: -50, trades: 14 }]);
    expect(traded.noBets).toBe(false);
    expect(traded.forecast).not.toBeNull();
  });
});

describe('scoredForecast', () => {
  it('is the open moved by the crowd error, or null with no score or no bets', () => {
    expect(scoredForecast(600, { crowdErrorBps: -50, trades: 3 })).toBeCloseTo(597, 6);
    expect(scoredForecast(600, { crowdErrorBps: -50 })).toBeCloseTo(597, 6);
    expect(scoredForecast(600, { crowdErrorBps: -50, trades: 0 })).toBeNull();
    expect(scoredForecast(600, null)).toBeNull();
  });
});

describe('leadView', () => {
  it('shows the open weekend when any symbol has one', () => {
    const v = leadView([snap(1, 'TSLA'), snap(2, 'QQQ', { status: 'Settled' })], [], 'CNOW', ['TSLA', 'QQQ']);
    expect(v.kind).toBe('open');
    expect(v.rows.map((r) => r.symbol)).toEqual(['TSLA', 'QQQ']);
  });
  it('falls back to the last settled weekend, the previous contract included', () => {
    const v = leadView([snap(1, 'TSLA', { status: 'Voided' })], [{ contractId: 'CPREV', snaps: [snap(2, 'TSLA', { status: 'Settled' })] }], 'CNOW', ['TSLA', 'QQQ']);
    expect(v.kind).toBe('last');
    expect(v.rows.map((r) => r.symbol)).toEqual(['TSLA']);
  });
  it('is empty when nothing ever settled', () => {
    const v = leadView([], [], 'CNOW', ['TSLA']);
    expect(v).toEqual({ kind: 'none', rows: [{ symbol: 'TSLA', friday: null, forecast: null, marketId: null }] });
  });
});
