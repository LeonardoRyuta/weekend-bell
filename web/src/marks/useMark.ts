import { useEffect, useState } from 'react';
import { useApp } from '../state';
import type { OracleView } from '../lib/types';

/** The contract's SEP-40 lastprice(Other(symbol)), refreshed every 15 s. undefined while loading, null if unreadable. */
export function useMark(symbol: string): OracleView | null | undefined {
  const { client, version } = useApp();
  const [view, setView] = useState<OracleView | null | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    const load = () =>
      client.oracle(symbol).then(
        (v) => alive && setView(v),
        () => alive && setView((old) => (old === undefined ? null : old)),
      );
    void load();
    const t = setInterval(load, 15_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [client, symbol, version]);
  return view;
}
