import { useEffect, useState } from 'react';
import { useApp, useNow } from '../state';
import { countdown, toUsdc, usd } from '../lib/format';
import type { MarketSnapshot, Phase } from '../lib/types';
import { displayName } from '../copy';
import { useCollect } from '../bets/useCollect';
import { useBets } from '../bets/BetsProvider';
import { useTx } from '../status/TxStatus';
import { whereNoun } from './ticket';

interface Props {
  snap: MarketSnapshot;
  phase: Phase;
  position: bigint[] | null;
  /** When the price is taken (ms). */
  priceAt: number;
}

/** The trade panel once trading has closed: waiting, then "Your result". */
export function ResultPanel({ snap, phase, position, priceAt }: Props) {
  const { client, address, connect } = useApp();
  const { runTx, busy } = useTx();
  const { collect } = useCollect();
  const { here } = useBets();
  const now = useNow(1000);
  const m = snap.market;
  const name = displayName(m.symbol);
  const bet = here.find((b) => b.marketId === m.id);
  const [collected, setCollected] = useState<number | null>(null);
  const [frozen, setFrozen] = useState<number[] | null>(null);
  useEffect(() => {
    if (phase === 'Voided') void client.voidPrices(m.id).then(setFrozen);
  }, [client, m.id, phase]);

  const heldAny = !!position && position.some((x) => x > 0n);
  const payMax = position ? Math.max(0, ...position.map(toUsdc)) : 0;
  const key = `collect:${m.id}`;

  const signIn = (
    <button type="button" className="btn btn-primary btn-lg btn-block" onClick={() => void connect()}>
      Sign in to see your result
    </button>
  );

  let body;
  if (phase === 'Closed') {
    const taken = priceAt <= now;
    body = (
      <>
        <p className="tp-big">{taken ? 'Settling…' : `Settles in ${countdown(priceAt - now)}`}</p>
        <p className="muted">Trading has closed.</p>
        {heldAny && (
          <div className="tp-payout">
            <span className="tp-label">Payout if right</span>
            <span className="tp-payout-num">{usd(payMax)}</span>
            {bet && <span className="muted small">{whereNoun(bet.where)}</span>}
          </div>
        )}
        {taken && client.mode === 'mock' && (
          <button
            type="button"
            className="btn btn-primary btn-lg btn-block"
            disabled={busy(`settle:${m.id}`)}
            onClick={() =>
              void (async () => {
                const user = address ?? (await connect({ continuing: true }));
                if (user) await runTx({ verb: 'Settle', what: `${name} (simulated)`, key: `settle:${m.id}`, run: () => client.settle(user, m.id, '') });
              })()
            }
          >
            Settle now (simulated)
          </button>
        )}
        {!address && signIn}
      </>
    );
  } else if (phase === 'Voided') {
    const value = frozen && position ? Math.floor(position.reduce((a, s, i) => a + toUsdc(s) * frozen[i], 0) * 100) / 100 : null;
    body = (
      <>
        <p className="tp-big">Called off</p>
        <p className="muted">No valid price arrived in time. Everyone gets refunded at the last chances.</p>
        {!address ? (
          signIn
        ) : !heldAny ? (
          <p className="tp-result-none">No bet</p>
        ) : (
          <button
            type="button"
            className="btn btn-primary btn-lg btn-block"
            disabled={busy(key) || !value}
            onClick={() => void collect({ marketId: m.id, symbol: m.symbol, amount: value ?? 0, kind: 'refund' })}
          >
            {busy(key) ? 'Refunding…' : value !== null ? `Refund ${usd(value)}` : 'Refund'}
          </button>
        )}
      </>
    );
  } else {
    const claimable = position ? (position[m.winning] ?? 0n) : 0n;
    const paid = bet?.paid ?? null;
    body = !address ? (
      signIn
    ) : collected !== null ? (
      <>
        <p className="tp-big up">Collected {usd(collected)}</p>
        <a className="btn btn-secondary btn-block" href="#/">
          See open markets
        </a>
      </>
    ) : claimable > 0n ? (
      <>
        <p className="tp-big up">You won {usd(toUsdc(claimable))}</p>
        {paid !== null && paid > 0.004 && <p className="muted">You paid {usd(paid)}.</p>}
        <button
          type="button"
          className="btn btn-primary btn-lg btn-block"
          disabled={busy(key)}
          onClick={() =>
            void collect({ marketId: m.id, symbol: m.symbol, amount: toUsdc(claimable), kind: 'won', where: bet?.where }).then((r) => {
              if (r) setCollected(typeof r.value === 'bigint' ? toUsdc(r.value) : toUsdc(claimable));
            })
          }
        >
          {busy(key) ? 'Collecting…' : `Collect ${usd(toUsdc(claimable))}`}
        </button>
      </>
    ) : heldAny ? (
      <>
        <p className="tp-big down">{paid !== null && paid > 0.004 ? `You lost ${usd(paid)}` : 'You lost'}</p>
        {bet && <p className="muted">Your range: {whereNoun(bet.where)}</p>}
        <a className="btn btn-secondary btn-block" href="#/">
          See open markets
        </a>
      </>
    ) : (
      <>
        <p className="tp-result-none">No bet</p>
        <a className="btn btn-secondary btn-block" href="#/">
          See open markets
        </a>
      </>
    );
  }

  return (
    <div className="tp">
      <h2 className="tp-title">{phase === 'Settled' ? 'Your result' : phase === 'Voided' ? 'Refund' : 'Waiting for the price'}</h2>
      {body}
    </div>
  );
}
