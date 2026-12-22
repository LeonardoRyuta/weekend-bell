import { describe, expect, it } from 'vitest';
import { newCaches, positionReusable, readSource } from './sources';
import { knownMarketIds, recordTrade } from './ledger';
import type { Market, MarketSnapshot, WeekendBellClient } from '../lib/types';

function memStore() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
}

const snap = (id: number, status: Market['status'] = 'Settled'): MarketSnapshot =>
  ({
    market: { id, symbol: 'TSLA', status, winning: 0, shares: [0n, 0n], edges_bps: [0], ref_price: 100n, exponent: 0, open_price: 100n, open_ts_us: 0n, close_ts: 0n, collateral: 0n, deposit: 0n, fee_bps: 0, prior_bps: [5000, 5000], b: 1n, replay: true },
    odds: [0.5, 0.5],
    impliedOpen: 100,
  }) as unknown as MarketSnapshot;

function fakeClient(held: Record<number, bigint[]>) {
  const reads = { position: 0, include: [] as number[] };
  const client = {
    mode: 'testnet',
    contractId: 'CSB',
    deployments: { rolling: true },
    listMarkets: async (o?: { include?: readonly number[] }) => {
      reads.include.push(...(o?.include ?? []));
      return (o?.include ?? []).map((id) => snap(id));
    },
    position: async (id: number) => (reads.position++, held[id] ?? [0n, 0n]),
    voidPrices: async () => null,
  } as unknown as WeekendBellClient;
  return { client, reads };
}

describe('portfolio reads', () => {
  it('reads a bet older than the rolling window explicitly, so it can still be collected', async () => {
    const store = memStore();
    recordTrade('CSB', 'GME', 3, 10, {}, store);
    const { client, reads } = fakeClient({ 3: [5n, 0n] });
    const window = Array.from({ length: 36 }, (_, i) => snap(100 + i));
    const bets = await readSource({ name: 'sandbox', client }, 'GME', newCaches(), 0, async () => window, store);
    expect(reads.include).toEqual([3]);
    expect(bets.map((b) => b.snap.market.id)).toEqual([3]);
    expect(bets[0].paid).toBe(10);
  });

  it('remembers markets where a position was seen, and skips settled zero positions next time', async () => {
    const store = memStore();
    const { client, reads } = fakeClient({ 101: [0n, 2n] });
    const window = [snap(100), snap(101), snap(102, 'Open')];
    const caches = newCaches();
    await readSource({ name: 'sandbox', client }, 'GME', caches, 0, async () => window, store);
    expect(knownMarketIds('CSB', 'GME', store)).toEqual([101]);
    expect(reads.position).toBe(3);
    // Same version: settled positions are reused, the open market is read again.
    await readSource({ name: 'sandbox', client }, 'GME', caches, 0, async () => window, store);
    expect(reads.position).toBe(4);
    // After a write (claim) the held settled position is read again; the zero one never.
    await readSource({ name: 'sandbox', client }, 'GME', caches, 1, async () => window, store);
    expect(reads.position).toBe(6);
  });

  it('never reuses a position on an open market', () => {
    expect(positionReusable({ pos: [0n], status: 'Open', version: 0 }, snap(1, 'Open'), 0)).toBe(false);
    expect(positionReusable({ pos: [0n], status: 'Open', version: 0 }, snap(1, 'Settled'), 0)).toBe(false);
    expect(positionReusable({ pos: [0n], status: 'Settled', version: 0 }, snap(1, 'Settled'), 5)).toBe(true);
  });
});
