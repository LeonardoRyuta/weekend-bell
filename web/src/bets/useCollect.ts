// Collect winnings or refunds: one market, or every collectable bet in turn. Each goes through the
// transaction status layer (one toast per transaction), and the browser ledger keeps a record.

import { useCallback, useState } from 'react';
import { useApp } from '../state';
import { toUsdc, usd } from '../lib/format';
import { displayName } from '../copy';
import { useTx } from '../status/TxStatus';
import { recordCollect } from './ledger';
import { useBets } from './BetsProvider';

export interface Collectable {
  marketId: number;
  symbol: string;
  where?: string;
  /** Expected amount (USDC), for the button and the toast. */
  amount: number;
  kind: 'won' | 'refund';
  /** What was paid, when known: kept with the collect so P&L survives the position leaving the contract. */
  paid?: number | null;
}

export function useCollect() {
  const { client, address, connect } = useApp();
  const { runTx } = useTx();
  const { markCollected } = useBets();
  const [all, setAll] = useState<{ done: number; total: number } | null>(null);

  const one = useCallback(
    async (c: Collectable, user?: string) => {
      const who = user ?? address ?? (await connect({ continuing: true }));
      if (!who) return null;
      const refund = c.kind === 'refund';
      return runTx({
        verb: refund ? 'Refund' : 'Collect',
        what: `${usd(c.amount)} from ${displayName(c.symbol)}`,
        key: `collect:${c.marketId}`,
        run: () => (refund ? client.refund(who, c.marketId) : client.claim(who, c.marketId)),
        done: (r) => {
          const got = typeof r.value === 'bigint' ? toUsdc(r.value) : typeof r.value === 'number' ? r.value / 1e7 : c.amount;
          return `${refund ? 'Refunded' : 'Collected'} ${usd(got)} from ${displayName(c.symbol)}. It is in your account.`;
        },
        onDone: (r) => {
          const got = typeof r.value === 'bigint' ? toUsdc(r.value) : c.amount;
          recordCollect(client.contractId, who, c.marketId, got, { symbol: c.symbol, where: c.where, hash: r.hash, ...(c.paid ? { paid: c.paid } : {}) });
          // bets/ is the source of truth: drop the bet now, the next read confirms it.
          markCollected(c.marketId);
        },
      });
    },
    [client, address, connect, runTx, markCollected],
  );

  /** Collects each in turn; stops asking after a failure the person has to look at. */
  const collectAll = useCallback(
    async (list: Collectable[]) => {
      const user = address ?? (await connect({ continuing: true }));
      if (!user || !list.length) return;
      setAll({ done: 0, total: list.length });
      for (let i = 0; i < list.length; i++) {
        const r = await one(list[i], user);
        if (!r) break;
        setAll({ done: i + 1, total: list.length });
      }
      setAll(null);
    },
    [address, connect, one],
  );

  return { collect: one, collectAll, progress: all };
}
