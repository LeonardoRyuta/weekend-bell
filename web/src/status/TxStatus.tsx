// One status toast per transaction: confirm → sending → done ✓, or failed with a plain reason and
// a retry. Buy, sell, collect, collect-all and refund all go through runTx. It only needs a function
// that returns a TxResult, so it stays independent of how the client signs and submits.

import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { useApp } from '../state';
import type { TxResult } from '../lib/types';
import { explainError, type Explained } from './errors';

export type TxVerb = 'Buy' | 'Sell' | 'Collect' | 'Refund' | 'Settle';
export type TxPhase = 'confirm' | 'sending' | 'done' | 'failed';

export const VERB_FORMS: Record<TxVerb, { ing: string; past: string }> = {
  Buy: { ing: 'Buying', past: 'Bought' },
  Sell: { ing: 'Selling', past: 'Sold' },
  Collect: { ing: 'Collecting', past: 'Collected' },
  Refund: { ing: 'Refunding', past: 'Refunded' },
  Settle: { ing: 'Settling', past: 'Settled' },
};

export interface TxItem {
  id: number;
  verb: TxVerb;
  /** What it is about, e.g. "$10.00 on $99.50 to $100.50". Shown after the verb. */
  what: string;
  phase: TxPhase;
  /** Who has to confirm, e.g. "your passkey". Only while phase = confirm. */
  confirmWith?: string;
  /** Sentence shown when done (defaults to "<Past> <what>."). */
  doneText?: string;
  hash?: string;
  error?: Explained;
  retry?: () => void;
}

export interface RunTxArgs {
  verb: TxVerb;
  what: string;
  /** Blocks a second submit with the same key while one is in flight. */
  key?: string;
  run: () => Promise<TxResult>;
  done?: (r: TxResult) => string;
  /** Called after success, before the views refresh. */
  onDone?: (r: TxResult) => void;
}

interface TxApi {
  items: TxItem[];
  runTx: (a: RunTxArgs) => Promise<TxResult | null>;
  /** True while a tx with this key is in flight. */
  busy: (key: string) => boolean;
  dismissTx: (id: number) => void;
  /** Number of transactions in flight. */
  pending: number;
}

const Ctx = createContext<TxApi | null>(null);

export function useTx(): TxApi {
  const v = useContext(Ctx);
  if (!v) throw new Error('useTx outside TxStatusProvider');
  return v;
}

/** Plain-language sentence for a phase (also used by tests and screen-reader text). */
export function txSentence(t: Pick<TxItem, 'verb' | 'what' | 'phase' | 'confirmWith' | 'doneText' | 'error'>): string {
  const f = VERB_FORMS[t.verb];
  const what = t.what ? ` ${t.what}` : '';
  switch (t.phase) {
    case 'confirm':
      return `${t.verb}${what}. Confirm with ${t.confirmWith ?? 'your wallet'}.`;
    case 'sending':
      return `${f.ing}${what}. This takes a few seconds.`;
    case 'done':
      return t.doneText ?? `${f.past}${what}.`;
    case 'failed':
      return `${t.verb} failed. ${t.error?.text ?? ''}${t.error?.charged ? ` ${t.error.charged}` : ''}`.trim();
  }
}

let nextId = 0;

export function TxStatusProvider({ children }: { children: ReactNode }) {
  const { wallet, quickTrades, bump, refreshWallet, client } = useApp();
  const [items, setItems] = useState<TxItem[]>([]);
  const inFlight = useRef(new Set<string>());
  const [pending, setPending] = useState(0);

  const patch = useCallback((id: number, p: Partial<TxItem>) => setItems((xs) => xs.map((x) => (x.id === id ? { ...x, ...p } : x))), []);
  const dismissTx = useCallback((id: number) => setItems((xs) => xs.filter((x) => x.id !== id)), []);

  /** Who confirms, if anyone has to: passkeys (without Quick trades) and extension wallets prompt. */
  const confirmWith =
    client.mode === 'mock'
      ? null
      : wallet?.kind === 'passkey'
        ? quickTrades.status === 'on'
          ? null
          : 'your passkey'
        : wallet?.prompts
          ? wallet.label
          : null;

  const runTx = useCallback(
    async (a: RunTxArgs, reuseId?: number): Promise<TxResult | null> => {
      if (a.key && inFlight.current.has(a.key)) return null;
      if (a.key) inFlight.current.add(a.key);
      setPending((n) => n + 1);
      const id = reuseId ?? ++nextId;
      const item: TxItem = { id, verb: a.verb, what: a.what, phase: confirmWith ? 'confirm' : 'sending', confirmWith: confirmWith ?? undefined };
      setItems((xs) => (reuseId ? xs.map((x) => (x.id === id ? item : x)) : [...xs.slice(-3), item]));
      // A prompting wallet hands back control once the person confirms; we can't see that moment,
      // so after a short while say we are sending (the copy stays true either way).
      const toSending = confirmWith ? setTimeout(() => patch(id, { phase: 'sending' }), 12_000) : null;
      try {
        const r = await a.run();
        if (toSending) clearTimeout(toSending);
        patch(id, { phase: 'done', hash: r.hash || undefined, doneText: a.done?.(r) });
        setTimeout(() => dismissTx(id), 8000);
        a.onDone?.(r);
        bump();
        void refreshWallet();
        return r;
      } catch (e) {
        if (toSending) clearTimeout(toSending);
        const error = explainError(e);
        patch(id, { phase: 'failed', error, retry: error.retry ? () => void runTx(a, id) : undefined });
        return null;
      } finally {
        if (a.key) inFlight.current.delete(a.key);
        setPending((n) => n - 1);
      }
    },
    [confirmWith, patch, dismissTx, bump, refreshWallet],
  );

  const busy = useCallback((key: string) => inFlight.current.has(key), []);
  const value = useMemo<TxApi>(() => ({ items, runTx: (a) => runTx(a), busy, dismissTx, pending }), [items, runTx, busy, dismissTx, pending]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
