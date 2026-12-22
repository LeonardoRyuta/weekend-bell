import { useEffect, useState } from 'react';
import { useApp } from '../state';
import { parseScoreboard, type ScoreboardMarket } from '../scoreboard/schema';
import { SAMPLE_SCOREBOARD } from '../scoreboard/sample';

export interface ScoreboardLoad {
  /** null while loading. */
  markets: ScoreboardMarket[] | null;
  /** The offline demo shows invented example data, never the published results. */
  sample: boolean;
}

let cache: Promise<unknown | null> | null = null;
function fetchScoreboard(): Promise<unknown | null> {
  cache ??= fetch(`${import.meta.env.BASE_URL}scoreboard.json`, { cache: 'no-store' })
    .then(async (res) => (res.ok && (res.headers.get('content-type') ?? '').includes('json') ? res.json() : null))
    .catch(() => null);
  return cache;
}

/** public/scoreboard.json (written by the keeper after each settled weekend). */
export function useScoreboard(): ScoreboardLoad {
  const { client } = useApp();
  const mock = client.mode === 'mock';
  const [markets, setMarkets] = useState<ScoreboardMarket[] | null>(() => (mock ? (parseScoreboard(SAMPLE_SCOREBOARD).file?.markets ?? []) : null));
  useEffect(() => {
    if (mock) return;
    let alive = true;
    void fetchScoreboard().then((raw) => alive && setMarkets(raw ? (parseScoreboard(raw).file?.markets ?? []) : []));
    return () => {
      alive = false;
    };
  }, [mock]);
  return { markets, sample: mock };
}

/** Live (Pyth-settled, not replayed) results, newest weekend first. */
export const liveResults = (ms: ScoreboardMarket[]) =>
  ms.filter((m) => m.oracle === 'pyth' && !m.replay).sort((a, b) => b.weekend.localeCompare(a.weekend) || a.symbol.localeCompare(b.symbol));
