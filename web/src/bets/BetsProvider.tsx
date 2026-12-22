// Reads the signed-in account's positions on every market the app knows about: the deployment in use
// (actionable) and, on testnet, the other one (practice or real prices, read-only here, with a link
// to switch). Shared by the header badge, the My bets page and the market pages.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useApp } from '../state';
import { DEPLOYMENT_FILES, loadDeployments, type DeploymentName } from '../lib/client';
import { marketsFeed } from '../lib/useMarkets';
import { aggregate, collectable, type Bet } from './aggregate';
import { readLedger, type Ledger } from './ledger';
import { newCaches, readSource, type Source } from './sources';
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

export function BetsProvider({ children }: { children: ReactNode }) {
  const { client, address, version, deployment, available } = useApp();
  const [bets, setBets] = useState<Bet[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [others, setOthers] = useState<Source[]>([]);
  const caches = useRef(newCaches());
  const here = client.mode === 'mock' ? 'mock' : deployment;
  // Collected in this session but maybe not yet visible to the network (marketId -> when).
  const [marks, setMarks] = useState<Map<number, number>>(() => new Map());
  useEffect(() => setMarks(new Map()), [client, address]);

  // The other deployment's client (testnet only): practice and real prices hold separate bets.
  useEffect(() => {
    if (client.mode !== 'testnet') return setOthers([]);
    let alive = true;
    const names = (['main', 'sandbox'] as DeploymentName[]).filter((n) => n !== deployment && available.includes(n));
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
    // The deployment in use shares the app's markets feed (one poller); the other one is read on
    // demand at most once a minute. Settled markets come from the shared cache either way.
    const list = (s: Source) => () => marketsFeed(s.client).latest(s.client === client ? 20_000 : 60_000);
    void Promise.all(
      sources.map((s) => readSource(s, address, caches.current, version, list(s)).catch((e: Error) => (s.client === client ? Promise.reject(e) : []))),
    )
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

  // Re-read every 30 s (not while the tab is hidden) so open bets move to waiting and then won or lost on their own.
  useEffect(() => {
    if (!address) return;
    const t = setInterval(() => document.visibilityState !== 'hidden' && setTick((n) => n + 1), 30_000);
    const vis = () => document.visibilityState === 'visible' && setTick((n) => n + 1);
    document.addEventListener('visibilitychange', vis);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', vis);
    };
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
