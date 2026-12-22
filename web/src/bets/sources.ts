// Reading one deployment's positions for the portfolio, as cheaply as the chain allows:
//  - markets: the shared list (newest rounds) plus every market this browser knows the address
//    bet on (ledger + positions seen before), so a bet older than the rolling window can always
//    be collected;
//  - positions: re-read on open markets; on a settled market a zero position is final, and a
//    non-zero one only changes when this app writes (claim / refund), so it is re-read after a write.
// Tested in sources.test.ts.

import { toUsdc } from '../lib/format';
import type { MarketSnapshot, WeekendBellClient } from '../lib/types';
import { marketMode } from '../copy';
import type { BetInput } from './aggregate';
import { knownMarketIds, readLedger, rememberHeld } from './ledger';
import { mapLimit } from '../lib/snapshots';

export interface Source {
  name: string;
  client: WeekendBellClient;
}

export interface PositionMemo {
  pos: bigint[];
  status: string;
  version: number;
}

export interface ReadCaches {
  paid: Map<string, number>;
  positions: Map<string, PositionMemo>;
}

export const newCaches = (): ReadCaches => ({ paid: new Map(), positions: new Map() });

/** Whether a remembered position can be reused for this market (see the file comment). */
export function positionReusable(memo: PositionMemo | undefined, snap: MarketSnapshot, version: number): boolean {
  if (!memo || snap.market.status === 'Open' || memo.status !== snap.market.status) return false;
  return memo.pos.every((s) => s === 0n) || memo.version === version;
}

/**
 * Positions and what was paid, for every market of one deployment the address may hold.
 * `list` gives the deployment's current markets (shared with the rest of the app).
 */
export async function readSource(
  src: Source,
  address: string,
  caches: ReadCaches,
  version: number,
  list: () => Promise<MarketSnapshot[]>,
  store?: Parameters<typeof readLedger>[2],
): Promise<BetInput[]> {
  const { client } = src;
  const ledger = readLedger(client.contractId, address, store);
  const shown = await list();
  const have = new Set(shown.map((s) => s.market.id));
  const missing = knownMarketIds(client.contractId, address, store).filter((id) => !have.has(id));
  const extra = missing.length ? (await client.listMarkets({ include: missing })).filter((s) => !have.has(s.market.id)) : [];
  const markets = [...shown, ...extra];
  const rows = await mapLimit(markets, 6, async (snap: MarketSnapshot) => {
    const key = `${client.contractId}:${snap.market.id}:${address}`;
    const memo = caches.positions.get(key);
    if (positionReusable(memo, snap, version)) return { snap, position: memo!.pos };
    const position = await client.position(snap.market.id, address).catch(() => null);
    if (position) caches.positions.set(key, { pos: position, status: snap.market.status, version });
    return position ? { snap, position } : null;
  });
  const held = rows.filter((r): r is { snap: MarketSnapshot; position: bigint[] } => !!r && r.position.some((s) => s > 0n));
  if (held.length) rememberHeld(client.contractId, address, held.map((h) => h.snap.market.id), store);
  return mapLimit(held, 4, async ({ snap, position }) => {
    const id = snap.market.id;
    let paid: number | null = ledger[id]?.paid ?? null;
    const cacheKey = `${client.contractId}:${id}:${address}`;
    // Events are scanned once per market; NaN remembers "none found" so it isn't scanned again.
    if (paid === null && caches.paid.has(cacheKey)) {
      const v = caches.paid.get(cacheKey)!;
      paid = Number.isNaN(v) ? null : v;
    } else if (paid === null && client.recentTrades) {
      const trades = await client.recentTrades(id, 200).catch(() => null);
      const mine = (trades ?? []).filter((t) => t.user === address);
      if (mine.length) paid = mine.reduce((a, t) => a + (t.kind === 'buy' ? 1 : -1) * toUsdc(t.amount), 0);
      if (trades) caches.paid.set(cacheKey, paid ?? NaN);
    }
    const voidPrices = snap.market.status === 'Voided' ? await client.voidPrices(id).catch(() => null) : null;
    return { deployment: src.name, mode: marketMode(client, snap.market), snap, position, paid, voidPrices };
  });
}
