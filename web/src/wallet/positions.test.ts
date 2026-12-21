import { describe, expect, it } from 'vitest';
import { fetchMyPositions } from './positions';
import type { Market, MarketSnapshot, WeekendBellClient } from '../lib/types';

const U = 10_000_000n;
function snap(id: number, status: Market['status'], winning = 0, closeInS = -60): MarketSnapshot {
  const market = { id, symbol: `S${id}`, status, winning, close_ts: BigInt(Math.floor(Date.now() / 1000) + closeInS) } as unknown as Market;
  return { market, odds: [0.25, 0.75], impliedOpen: 1 };
}

describe('fetchMyPositions', () => {
  it('labels open, claimable, lost and refundable positions and skips empty ones', async () => {
    const pos: Record<number, bigint[]> = { 1: [2n * U, 0n], 2: [0n, 3n * U], 3: [0n, 5n * U], 4: [4n * U, 4n * U], 5: [0n, 0n] };
    const client = {
      listMarkets: async () => [snap(1, 'Open', 0, 600), snap(2, 'Settled', 1), snap(3, 'Settled', 0), snap(4, 'Voided'), snap(5, 'Settled', 1)],
      position: async (id: number) => pos[id],
      voidPrices: async () => [0.5, 0.5],
    } as unknown as WeekendBellClient;
    const r = await fetchMyPositions(client, 'CX');
    expect(r.map((p) => [p.snap.market.id, p.state, p.claimable])).toEqual([
      [4, 'refund', 4n * U],
      [3, 'lost', 0n],
      [2, 'claim', 3n * U],
      [1, 'open', 0n],
    ]);
    expect(r.find((p) => p.snap.market.id === 1)?.phase).toBe('Trading');
  });
});
