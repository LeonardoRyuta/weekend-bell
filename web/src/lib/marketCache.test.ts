import { describe, expect, it } from 'vitest';
import { MarketCache, type MarketReads } from './marketCache';
import type { Market } from './types';

const noWait = () => Promise.resolve();

/** A fake chain: markets by id, counting every read by kind. */
function chain(n: number) {
  const ms = new Map<number, Market>();
  for (let id = 0; id < n; id++) ms.set(id, { id, status: id < n - 3 ? 'Settled' : 'Open', shares: [0n, 0n] } as unknown as Market);
  const calls = { count: 0, market: 0, derived: 0 };
  let clock = 0;
  const reads: MarketReads = {
    count: async () => (calls.count++, ms.size),
    market: async (id) => (calls.market++, { ...ms.get(id)!, shares: [...ms.get(id)!.shares] }),
    derived: async (m) => (calls.derived++, { odds: [0.5, 0.5], impliedOpen: 100 + Number(m.shares[0]) }),
  };
  return {
    ms,
    calls,
    reads,
    tick: (ms_: number) => (clock += ms_),
    now: () => clock,
  };
}

describe('MarketCache', () => {
  it('reads every market once, then only open markets, and only get_market unless shares moved', async () => {
    const c = chain(36);
    const cache = new MarketCache(c.reads, { now: c.now, freshMs: 3000, wait: noWait });
    const first = await cache.list(36);
    expect(first).toHaveLength(36);
    expect(first[0].market.id).toBe(35);
    expect(c.calls).toEqual({ count: 1, market: 36, derived: 36 });

    c.tick(15_000);
    await cache.list(36);
    // 33 settled markets are final: only market_count + 3 open get_market reads.
    expect(c.calls).toEqual({ count: 2, market: 39, derived: 36 });

    // A trade on market 35 moves its shares: odds and implied_open are read again for it only.
    c.ms.get(35)!.shares = [5n, 0n];
    c.tick(15_000);
    const third = await cache.list(36);
    expect(c.calls).toEqual({ count: 3, market: 42, derived: 37 });
    expect(third[0].impliedOpen).toBe(105);
  });

  it('settling an open market reads its odds once more, then never again', async () => {
    const c = chain(4);
    const cache = new MarketCache(c.reads, { now: c.now, wait: noWait });
    await cache.list(null);
    c.ms.get(3)!.status = 'Settled';
    c.tick(10_000);
    await cache.list(null);
    expect(c.calls.derived).toBe(5);
    c.tick(10_000);
    await cache.list(null);
    expect(c.calls.market).toBe(4 + 3 + 2);
  });

  it('shares reads between views asking at the same time', async () => {
    const c = chain(10);
    const cache = new MarketCache(c.reads, { now: c.now, wait: noWait });
    await Promise.all([cache.list(10), cache.list(10), cache.list(10)]);
    expect(c.calls).toEqual({ count: 1, market: 10, derived: 10 });
    // Within freshMs nothing is read again.
    c.tick(1000);
    await cache.list(10);
    expect(c.calls).toEqual({ count: 1, market: 10, derived: 10 });
  });

  it('reads ids outside the window when asked (old bets), and keeps them cached', async () => {
    const c = chain(50);
    const cache = new MarketCache(c.reads, { now: c.now, wait: noWait });
    const res = await cache.list(36, [2, 5, 49, 999]);
    expect(res.map((s) => s.market.id)).toContain(2);
    expect(res.map((s) => s.market.id)).toContain(5);
    expect(res).toHaveLength(38);
    c.tick(20_000);
    await cache.list(36, [2, 5]);
    expect(c.calls.market).toBe(38 + 3);
  });

  it('keeps the last good snapshot (marked stale) when a read keeps failing', async () => {
    const c = chain(4);
    const cache = new MarketCache(c.reads, { now: c.now, wait: noWait });
    await cache.list(null);
    c.tick(10_000);
    const orig = c.reads.market;
    c.reads.market = async (id) => (id === 3 ? Promise.reject(new Error('busy')) : orig(id));
    const res = await cache.list(null);
    expect(res).toHaveLength(4);
    expect(res[0].staleSinceMs).toBe(0);
  });
});
