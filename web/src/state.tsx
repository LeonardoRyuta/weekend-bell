import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { TxResult, WeekendBellClient } from './lib/types';
import type { DeploymentName } from './lib/client';

export interface Toast {
  id: number;
  kind: 'ok' | 'error' | 'info';
  text: string;
  hash?: string;
}

interface AppState {
  client: WeekendBellClient;
  mockReason: string | null;
  deployment: DeploymentName;
  demoAvailable: boolean;
  address: string | null;
  balance: bigint | null;
  connecting: boolean;
  connect: () => Promise<string | null>;
  refreshWallet: () => Promise<void>;
  /** Bumped after every successful write, so views re-read the chain. */
  version: number;
  bump: () => void;
  toasts: Toast[];
  notify: (t: Omit<Toast, 'id'>) => number;
  dismiss: (id: number) => void;
  /** Runs a write with a pending toast, a result toast and a refresh. */
  run: (label: string, fn: () => Promise<TxResult>, doneText?: (r: TxResult) => string) => Promise<TxResult | null>;
}

const Ctx = createContext<AppState | null>(null);

export function useApp(): AppState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useApp outside provider');
  return v;
}

let toastId = 0;

export function AppProvider({
  client,
  mockReason,
  deployment,
  demoAvailable,
  children,
}: {
  client: WeekendBellClient;
  mockReason: string | null;
  deployment: DeploymentName;
  demoAvailable: boolean;
  children: ReactNode;
}) {
  const [address, setAddress] = useState<string | null>(null);
  const [balance, setBalance] = useState<bigint | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [version, setVersion] = useState(0);
  const [toasts, setToasts] = useState<Toast[]>([]);

  const dismiss = useCallback((id: number) => setToasts((ts) => ts.filter((t) => t.id !== id)), []);
  const notify = useCallback(
    (t: Omit<Toast, 'id'>) => {
      const id = ++toastId;
      setToasts((ts) => [...ts.slice(-3), { ...t, id }]);
      if (t.kind !== 'error') setTimeout(() => dismiss(id), 9000);
      return id;
    },
    [dismiss],
  );
  const bump = useCallback(() => setVersion((v) => v + 1), []);

  const refreshWallet = useCallback(async () => {
    if (!address) return;
    setBalance(await client.balance(address).catch(() => null));
  }, [address, client]);

  useEffect(() => {
    void refreshWallet();
  }, [refreshWallet, version]);

  const connect = useCallback(async () => {
    setConnecting(true);
    try {
      const a = await client.connect();
      setAddress(a);
      return a;
    } catch (e) {
      notify({ kind: 'error', text: (e as Error).message });
      return null;
    } finally {
      setConnecting(false);
    }
  }, [client, notify]);

  const run = useCallback(
    async (label: string, fn: () => Promise<TxResult>, doneText?: (r: TxResult) => string) => {
      const pending = notify({ kind: 'info', text: client.mode === 'mock' ? `${label}…` : `${label}: confirm in Freighter, then wait a few seconds for the ledger.` });
      try {
        const r = await fn().finally(() => dismiss(pending));
        notify({ kind: 'ok', text: doneText ? doneText(r) : `${label}: done.`, hash: r.hash || undefined });
        bump();
        return r;
      } catch (e) {
        notify({ kind: 'error', text: `${label} failed. ${(e as Error).message}` });
        return null;
      }
    },
    [bump, client.mode, notify, dismiss],
  );

  const value = useMemo<AppState>(
    () => ({ client, mockReason, deployment, demoAvailable, address, balance, connecting, connect, refreshWallet, version, bump, toasts, notify, dismiss, run }),
    [client, mockReason, deployment, demoAvailable, address, balance, connecting, connect, refreshWallet, version, bump, toasts, notify, dismiss, run],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Re-renders every `ms` with the current time. */
export function useNow(ms = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

/** Minimal hash router: #/, #/market/<id>, #/about. */
export function useRoute(): string[] {
  const read = () => window.location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const on = () => {
      setRoute(read());
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}
