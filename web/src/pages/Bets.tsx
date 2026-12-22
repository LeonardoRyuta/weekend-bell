import { useApp } from '../state';
import { useBets } from '../bets/BetsProvider';
import { useCollect, type Collectable } from '../bets/useCollect';
import { betSentence, type Bet, type BetState } from '../bets/aggregate';
import { copyFor, displayName, siteMode } from '../copy';
import { nyStamp, txUrl, usd } from '../lib/format';
import { localTime } from '../lib/rolling';
import { deploymentHref } from '../onboarding/site';
import { useTx } from '../status/TxStatus';
import type { DeploymentName } from '../lib/client';

/** Times in the viewer's zone for practice rounds, New York time for real weekends. */
export const whenFor = (b: Pick<Bet, 'mode'>) => (ms: number) => (b.mode === 'practice' ? localTime(ms) : nyStamp(new Date(ms), false));

const asCollectable = (b: Bet): Collectable => ({ marketId: b.marketId, symbol: b.symbol, where: b.where, amount: b.collect, kind: b.state === 'refund' ? 'refund' : 'won' });

function BetTitle({ b }: { b: Bet }) {
  return (
    <span className="bet-title">
      <strong>{b.name}</strong>
      <span className="muted small">
        {' '}
        {copyFor(b.mode).noun} {b.marketId}
      </span>
    </span>
  );
}

function BetRow({ b, href, act }: { b: Bet; href: string; act: boolean }) {
  const { collect } = useCollect();
  const { busy } = useTx();
  const can = act && (b.state === 'won' || b.state === 'refund') && b.collect > 0;
  const inFlight = busy(`collect:${b.marketId}`);
  return (
    <li className={`bet is-${b.state}`}>
      <a className="bet-link" href={href}>
        <BetTitle b={b} />
      </a>
      <p className="bet-text">{betSentence(b, whenFor(b))}</p>
      {can && (
        <button className="btn btn-calm btn-sm" disabled={inFlight} onClick={() => void collect(asCollectable(b))}>
          {inFlight ? 'Collecting…' : `${b.state === 'refund' ? 'Refund' : 'Collect'} ${usd(b.collect)}`}
        </button>
      )}
    </li>
  );
}

const SECTIONS: { states: BetState[]; title: string }[] = [
  { states: ['open'], title: 'Still trading' },
  { states: ['waiting'], title: 'Waiting for the result' },
  { states: ['lost'], title: 'Did not win' },
];

const otherName = (d: string) => (d === 'main' ? 'real-price markets' : d === 'sandbox' ? 'practice rounds' : `the ${d} deployment`);

/** #/bets: every position this account holds, and one button to collect what it won. */
export function BetsPage() {
  const { address, connect, connecting, client } = useApp();
  const { bets, here, elsewhere, toCollect, ledger, error, reload } = useBets();
  const { collectAll, progress } = useCollect();
  const ready = here.filter((b) => (b.state === 'won' || b.state === 'refund') && b.collect > 0);
  const history = Object.entries(ledger)
    .filter(([, e]) => e.collected !== undefined)
    .sort((a, b) => (b[1].collectedAt ?? 0) - (a[1].collectedAt ?? 0))
    .slice(0, 8);
  const noun = siteMode(client) === 'practice' ? 'round' : 'market';

  return (
    <div className="page bets">
      <h1 className="page-title">My bets</h1>

      {!address ? (
        <div className="empty-state">
          <p>Sign in to see your bets and collect what you won.</p>
          <button className="btn btn-act" onClick={() => void connect()} disabled={connecting}>
            {connecting ? 'Signing in…' : 'Sign in'}
          </button>
        </div>
      ) : bets === null ? (
        error ? (
          <div className="empty-state">
            <p>Could not read your bets. Check your connection.</p>
            <button className="btn btn-calm" onClick={reload}>
              Try again
            </button>
          </div>
        ) : (
          <p className="muted loading" role="status">
            Reading your bets…
          </p>
        )
      ) : (
        <>
          {ready.length > 0 && (
            <section className="bets-collect" aria-labelledby="collect-h">
              <h2 id="collect-h">
                You have {usd(toCollect)} to collect
                {ready.length > 1 ? ` from ${ready.length} ${ready.every((b) => b.mode === 'practice') ? 'rounds' : 'markets'}` : ''}.
              </h2>
              {ready.length > 1 && (
                <p>
                  <button className="btn btn-act" disabled={!!progress} onClick={() => void collectAll(ready.map(asCollectable))}>
                    {progress ? `Collecting ${progress.done + 1} of ${progress.total}…` : `Collect all ${usd(toCollect)}`}
                  </button>
                </p>
              )}
              <ul className="bets-list">
                {ready.map((b) => (
                  <BetRow key={`${b.deployment}:${b.marketId}`} b={b} href={`#/market/${b.marketId}`} act />
                ))}
              </ul>
            </section>
          )}

          {here.length === 0 && (
            <div className="empty-state">
              <p>No bets here yet. Pick a range on anything that is trading and it will show up on this page.</p>
              <a className="btn btn-calm" href="#/">
                See what is trading
              </a>
            </div>
          )}

          {SECTIONS.map((s) => {
            const list = here.filter((b) => s.states.includes(b.state));
            if (!list.length) return null;
            return (
              <section key={s.title} className="bets-sec" aria-labelledby={`bets-${s.states[0]}`}>
                <h2 id={`bets-${s.states[0]}`}>{s.title}</h2>
                <ul className="bets-list">
                  {list.map((b) => (
                    <BetRow key={`${b.deployment}:${b.marketId}`} b={b} href={`#/market/${b.marketId}`} act />
                  ))}
                </ul>
              </section>
            );
          })}

          {history.length > 0 && (
            <section className="bets-sec" aria-labelledby="bets-history">
              <h2 id="bets-history">Collected in this browser</h2>
              <ul className="bets-list">
                {history.map(([id, e]) => (
                  <li key={id} className="bet is-collected">
                    <a className="bet-link" href={`#/market/${id}`}>
                      {e.symbol ? `${displayName(e.symbol)}, ${noun} ${id}` : `${noun[0].toUpperCase()}${noun.slice(1)} ${id}`}
                    </a>
                    <p className="bet-text">
                      Collected {usd(e.collected ?? 0)}
                      {e.paid > 0.004 ? ` on a ${usd(e.paid)} bet` : ''}
                      {e.collectedAt ? ` at ${localTime(e.collectedAt)}` : ''}.
                      {e.hash && client.mode === 'testnet' && (
                        <>
                          {' '}
                          <a href={txUrl(e.hash)} target="_blank" rel="noreferrer">
                            Receipt
                          </a>
                        </>
                      )}
                    </p>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {elsewhere.length > 0 && (
            <section className="bets-sec bets-elsewhere" aria-labelledby="bets-elsewhere">
              <h2 id="bets-elsewhere">Bets on {otherName(elsewhere[0].deployment)}</h2>
              <p className="muted">
                These live on a different contract.{' '}
                <a href={deploymentHref(elsewhere[0].deployment as DeploymentName).replace('#/', '#/bets')}>Switch to {otherName(elsewhere[0].deployment)}</a> to
                collect or sell.
              </p>
              <ul className="bets-list">
                {elsewhere.map((b) => (
                  <BetRow
                    key={`${b.deployment}:${b.marketId}`}
                    b={b}
                    href={deploymentHref(b.deployment as DeploymentName).replace('#/', `#/market/${b.marketId}`)}
                    act={false}
                  />
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  );
}
