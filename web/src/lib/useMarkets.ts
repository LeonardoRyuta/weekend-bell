import { useCallback, useEffect, useState } from 'react';
import { useApp } from '../state';
import type { MarketSnapshot } from './types';

/** Every market on this deployment, re-read every 15 s and after each write. */
export function useMarkets() {
  const { client, version } = useApp();
  const [markets, setMarkets] = useState<MarketSnapshot[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let live = true;
    const load = () =>
      client
        .listMarkets()
        .then((m) => live && (setMarkets(m), setError(null)))
        .catch((e: Error) => live && setError(e.message));
    void load();
    const t = setInterval(load, 15_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [client, version, tries]);
  return { markets, error, retry: useCallback(() => setTries((n) => n + 1), []) };
}
