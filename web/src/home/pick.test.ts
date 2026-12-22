import { describe, expect, it } from 'vitest';
import { pickHero } from './pick';
import type { Market, MarketSnapshot } from '../lib/types';

const NOW = 1_800_000_000_000;
function s(id: number, symbol: string, closeInMin: number, opts: Partial<Market> = {}): MarketSnapshot {
  const close = Math.floor(NOW / 1000) + closeInMin * 60;
  const market = {
    id,
    symbol,
    status: 'Open',
    close_ts: BigInt(close),
    open_ts_us: BigInt(close + 300) * 1_000_000n,
    replay: false,
    ...opts,
  } as Market;
  return { market, odds: [], impliedOpen: 0 };
}

describe('home hero pick', () => {
  it('leads with the preferred trading symbol and lists one market per other symbol', () => {
    const snaps = [s(1, 'US100', 10), s(2, 'TSLA', -2), s(3, 'TSLA', 20), s(4, 'US500', 15), s(5, 'TSLA', -60, { status: 'Settled' })];
    const p = pickHero(snaps, NOW, ['TSLA', 'US100', 'US500'], false);
    expect(p.hero?.market.id).toBe(3);
    expect(p.others.map((o) => o.market.id)).toEqual([1, 4]);
  });

  it('falls back to another trading symbol, then to one waiting for its price', () => {
    expect(pickHero([s(1, 'TSLA', -2), s(2, 'US500', 5)], NOW, ['TSLA'], false).hero?.market.id).toBe(2);
    expect(pickHero([s(1, 'TSLA', -2)], NOW, ['TSLA'], false).hero?.market.id).toBe(1);
    expect(pickHero([], NOW, ['TSLA'], false).hero).toBeNull();
  });

  it('dedupes the preference list and keeps to the deployment’s symbols', () => {
    const snaps = [s(1, 'TSLA', 10), s(2, 'US100', 10), s(3, 'SYNTH_A', 10)];
    const p = pickHero(snaps, NOW, ['TSLA', 'US100', 'TSLA', 'US100'], false, ['TSLA', 'US100']);
    expect(p.hero?.market.id).toBe(1);
    expect(p.others.map((o) => o.market.id)).toEqual([2]);
  });

  it('never leads with a replay on the weekend site', () => {
    const p = pickHero([s(1, 'TSLA', 30, { replay: true }), s(2, 'QQQ', 30)], NOW, ['TSLA', 'QQQ'], true);
    expect(p.hero?.market.id).toBe(2);
    expect(p.others).toEqual([]);
  });
});
