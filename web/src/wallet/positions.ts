// "My bets": the signed-in account's positions across markets, and what it can collect.
// Works for the testnet client and the mock client (only WeekendBellClient methods are used).
//
//   const { positions, claimable, loading, reload, collectAll } = useMyPositions();
//   positions: one entry per market where the account holds shares, newest market first.

import { useCallback, useEffect, useRef, useState } from 'react';
import { useApp } from '../state';
import { phaseOf } from '../lib/format';
import type { MarketSnapshot, Phase, WeekendBellClient } from '../lib/types';

export type PositionState =
  /** Trading or waiting for the price: nothing to do yet. */
  | 'open'
  /** Settled and the account holds winning shares: claim pays `claimable`. */
  | 'claim'
  /** Voided: refund pays `claimable` (shares × frozen odds). */
  | 'refund'
  /** Settled and none of the account's ranges won (or already claimed). */
  | 'lost';

export interface MyPosition {
  snap: MarketSnapshot;
  phase: Phase;
  /** Shares per range (token base units; 10_000_000 = 1 share = pays 1 test dollar). */
  shares: bigint[];
  state: PositionState;
  /** What claim/refund pays now, in token base units (0n unless state is claim or refund). */
  claimable: bigint;
}

/** Runs `fn` over `items` with at most `n` in flight (the public testnet RPC rate-limits bursts). */
async function pool<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) {
        const k = i++;
        out[k] = await fn(items[k]);
      }
    }),
  );
  return out;
}

export async function fetchMyPositions(client: WeekendBellClient, user: string, nowMs = Date.now()): Promise<MyPosition[]> {
  const markets = await client.listMarkets();
  const rows = await pool(markets, 4, async (snap): Promise<MyPosition | null> => {
    const shares = await client.position(snap.market.id, user).catch(() => null);
    if (!shares || shares.every((x) => x === 0n)) return null;
    const m = snap.market;
    const phase = phaseOf(m, nowMs);
    let state: PositionState = 'open';
    let claimable = 0n;
    if (m.status === 'Settled') {
      claimable = shares[m.winning] ?? 0n;
      state = claimable > 0n ? 'claim' : 'lost';
    } else if (m.status === 'Voided') {
      const frozen = await client.voidPrices(m.id).catch(() => null);
      const odds = frozen ?? snap.odds;
      claimable = shares.reduce((acc, x, j) => acc + BigInt(Math.floor(Number(x) * (odds[j] ?? 0))), 0n);
      state = 'refund';
    }
    return { snap, phase, shares, state, claimable };
  });
  return rows.filter((r): r is MyPosition => r !== null).sort((a, b) => b.snap.market.id - a.snap.market.id);
}

/** The signed-in account's positions; re-reads after every write (state `version`). */
export function useMyPositions() {
  const { client, address, version, run, bump } = useApp();
  const [positions, setPositions] = useState<MyPosition[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);

  const reload = useCallback(async () => {
    if (!address) return setPositions([]);
    const n = ++seq.current;
    setLoading(true);
    try {
      const p = await fetchMyPositions(client, address);
      if (n === seq.current) {
        setPositions(p);
        setError(null);
      }
    } catch (e) {
      if (n === seq.current) setError((e as Error).message);
    } finally {
      if (n === seq.current) setLoading(false);
    }
  }, [client, address]);

  useEffect(() => {
    void reload();
  }, [reload, version]);

  const ready = positions.filter((p) => p.state === 'claim' || p.state === 'refund');
  const claimable = ready.reduce((a, p) => a + p.claimable, 0n);

  /** Claims and refunds everything collectable, one transaction per round, with a toast each. */
  const collectAll = useCallback(async () => {
    if (!address) return;
    for (const p of ready) {
      const id = p.snap.market.id;
      const label = `${p.state === 'claim' ? 'Collect' : 'Refund'} ${p.snap.market.symbol} round #${id}`;
      const r = await run(label, () => (p.state === 'claim' ? client.claim(address, id) : client.refund(address, id)));
      if (!r) break;
    }
    bump();
  }, [address, ready, run, client, bump]);

  return { positions, claimable, collectable: ready.length, loading, error, reload, collectAll };
}
