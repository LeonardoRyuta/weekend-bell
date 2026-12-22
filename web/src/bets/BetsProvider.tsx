// Reads the signed-in account's positions on every market the app knows about: the deployment in use
// (actionable) and, on testnet, the other one (practice or real prices, read-only here, with a link
// to switch). Shared by the header badge, the My bets page and the market pages.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useApp } from '../state';
import { DEPLOYMENT_FILES, loadDeployments, type DeploymentName } from '../lib/client';
import { toUsdc } from '../lib/format';
import type { MarketSnapshot, WeekendBellClient } from '../lib/types';
import { marketMode } from '../copy';
import { aggregate, collectable, type Bet, type BetInput } from './aggregate';
import { readLedger, type Ledger } from './ledger';
import { applyMarks, reconcileMarks } from './optimistic';

export interface BetsView {
  /** null until the first read finishes (or when signed out). */
  bets: Bet[] | null;
  /** Bets on the deployment in use (these can be collected here). */
  here: Bet[];
  /** Bets on the other deployment (switch to act on them). */
  elsewhere: Bet[];
  /** Total collectable on the deployment in use (USDC). */
  toCollect: number;
  /** This browser's history for the deployment in use. */
  ledger: Ledger;
  loading: boolean;
  error: string | null;
  reload: () => void;
  /** Call after a collect succeeds: the bet leaves the list at once, and later reads reconcile. */
  markCollected: (marketId: number) => void;
}

const Ctx = createContext<BetsView | null>(null);

export function useBets(): BetsView {
  const v = useContext(Ctx);
  if (!v) throw new Error('useBets outside BetsProvider');
  return v;
}

/** Runs fn over xs with at most n in flight. */
async function pool<T, R>(xs: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(xs.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, xs.length) }, async () => {
      while (next < xs.length) {
        const i = next++;
        out[i] = await fn(xs[i]);
      }
    }),
  );
  return out;
}

interface Source {
  name: string;
  client: WeekendBellClient;
}

/** Positions and what was paid, for every market one client lists. */
async function readSource(src: Source, address: string, paidCache: Map<string, number>): Promise<BetInput[]> {
  const { client } = src;
  const markets = await client.listMarkets();
  const ledger = readLedger(client.contractId, address);
  const rows = await pool(markets, 8, async (snap: MarketSnapshot) => {
    const position = await client.position(snap.market.id, address).catch(() => null);
    return position ? { snap, position } : null;
  });
  const held = rows.filter((r): r is { snap: MarketSnapshot; position: bigint[] } => !!r && r.position.some((s) => s > 0n));
  return pool(held, 4, async ({ snap, position }) => {
    const id = snap.market.id;
    let paid: number | null = ledger[id]?.paid ?? null;
    const cacheKey = `${client.contractId}:${id}:${address}`;
    if (paid === null && paidCache.has(cacheKey)) paid = paidCache.get(cacheKey)!;
    if (paid === null && client.recentTrades) {
      const trades = await client.recentTrades(id, 200).catch(() => []);
      const mine = trades.filter((t) => t.user === address);
      if (mine.length) {
        paid = mine.reduce((a, t) => a + (t.kind === 'buy' ? 1 : -1) * toUsdc(t.amount), 0);
        paidCache.set(cacheKey, paid);
      }
    }
    const voidPrices = snap.market.status === 'Voided' ? await client.voidPrices(id).catch(() => null) : null;
    return { deployment: src.name, mode: marketMode(client, snap.market), snap, position, paid, voidPrices };
  });
}

export function BetsProvider({ children }: { children: ReactNode }) {
  const { client, address, version, deployment, available } = useApp();
  const [bets, setBets] = useState<Bet[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [others, setOthers] = useState<Source[]>([]);
  const paidCache = useRef(new Map<string, number>());
  const here = client.mode === 'mock' ? 'mock' : deployment;
  // Collected in this session but maybe not yet visible to the network (marketId -> when).
  const [marks, setMarks] = useState<Map<number, number>>(() => new Map());
  useEffect(() => setMarks(new Map()), [client, address]);

  // The other deployment's client (testnet only): practice and real prices hold separate bets.
  useEffect(() => {
    if (client.mode !== 'testnet') return setOthers([]);
    let alive = true;
    const names = (['main', 'sandbox'] as DeploymentName[]).filter((n) => n !== deployment && (n === 'main' || available.includes(n)));
    void (async () => {
      const { StellarClient } = await import('../lib/contract');
      const out: Source[] = [];
      for (const n of names) {
        const d = await loadDeployments(DEPLOYMENT_FILES[n]);
        if (d && d.contractId !== client.contractId) out.push({ name: n, client: new StellarClient(d) });
      }
      if (alive) setOthers(out);
    })();
    return () => {
      alive = false;
    };
  }, [client, deployment, available]);

  useEffect(() => {
    if (!address) {
      setBets(null);
      return;
    }
    let alive = true;
    setLoading(true);
    const startedAt = Date.now();
    const sources: Source[] = [{ name: here, client }, ...others];
    void Promise.all(sources.map((s) => readSource(s, address, paidCache.current).catch((e: Error) => (s.client === client ? Promise.reject(e) : []))))
      .then((lists) => {
        if (!alive) return;
        const fresh = aggregate(lists.flat(), Date.now());
        setBets(fresh);
        setMarks((m) => (m.size ? reconcileMarks(m, fresh, here, startedAt, Date.now()) : m));
        setError(null);
      })
      .catch((e: Error) => alive && setError(e.message))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [client, address, version, tick, others, here]);

  // Re-read every 30 s so open bets move to waiting and then won or lost on their own.
  useEffect(() => {
    if (!address) return;
    const t = setInterval(() => setTick((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, [address]);

  const reload = useCallback(() => setTick((n) => n + 1), []);
  const markCollected = useCallback((marketId: number) => setMarks((m) => new Map(m).set(marketId, Date.now())), []);
  const value = useMemo<BetsView>(() => {
    const shown = bets ? applyMarks(bets, here, marks) : null;
    const list = shown ?? [];
    const mine = list.filter((b) => b.deployment === here);
    return {
      bets: shown,
      here: mine,
      elsewhere: list.filter((b) => b.deployment !== here),
      toCollect: collectable(mine),
      ledger: address ? readLedger(client.contractId, address) : {},
      loading,
      error,
      reload,
      markCollected,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bets, marks, here, loading, error, reload, markCollected, address, client.contractId, version]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
