import '../styles/portfolio.css';
import { useState } from 'react';
import { useApp, useNow } from '../state';
import { useBets } from '../bets/BetsProvider';
import { useCollect, type Collectable } from '../bets/useCollect';
import { summarize, type Bet } from '../bets/aggregate';
import { displayName } from '../copy';
import { countdown, nyStamp, toUsdc, txUrl, usd } from '../lib/format';
import { localTime } from '../lib/rolling';
import { deploymentHref } from '../onboarding/site';
import { useTx } from '../status/TxStatus';
import { whereNoun } from '../trade/ticket';
import { Avatar } from '../components/ui/Avatar';
import type { DeploymentName } from '../lib/client';
import { Icon } from '../components/ui/Icon';
import { useMarkets } from '../lib/useMarkets';
import { statusText, useMarkPrice } from '../bets/YourBet';

/** Times in the viewer's zone for practice rounds, New York time for real weekends. */
export const whenFor = (b: Pick<Bet, 'mode'>) => (ms: number) => (b.mode === 'practice' ? localTime(ms) : nyStamp(new Date(ms), false));

const asCollectable = (b: Bet): Collectable => ({ marketId: b.marketId, symbol: b.symbol, where: b.where, amount: b.collect, kind: b.state === 'refund' ? 'refund' : 'won', paid: b.paid });

/** "between $99.50 and $100.50" -> "$99.50 – $100.50"; "at $106.00 or higher" -> "$106.00+". */
export const rangeText = (where: string) =>
  whereNoun(where)
    .replace(/(\$[\d,.]+) to (\$[\d,.]+)/g, '$1 – $2')
    .replace(/(\$[\d,.]+) or higher/g, '$1+')
    .replace(/\bbelow (\$)/g, 'Under $1');

const money = (x: number | null) => (x === null || Math.abs(x) < 0.005 ? '–' : usd(x));
/** Show "Paid" only when at least one row knows it: a column of dashes says nothing. */
const anyPaid = (xs: { paid: number | null }[]) => xs.some((x) => x.paid !== null && Math.abs(x.paid) >= 0.005);
const otherName = (d: string) => (d === 'main' ? 'live markets' : d === 'sandbox' ? 'practice markets' : `the ${d} deployment`);

/** "↑ Higher than $392.68" (one line per leg: a Higher and a Lower bet stay two lines). */
function BetLegs({ b }: { b: Bet }) {
  if (!b.legs.length) return <>{rangeText(b.where)}</>;
  return (
    <span className="pf-legs">
      {b.legs.map((l, i) => (
        <span key={i} className={`pf-leg pf-leg-${l.kind}`}>
          {l.kind !== 'range' && <Icon name={l.kind === 'higher' ? 'arrowUp' : 'arrowDown'} size={14} />}
          {l.long}
          {b.legs.length > 1 && <span className="muted small num"> pays {usd(l.payout)}</span>}
        </span>
      ))}
    </span>
  );
}

/** "Winning" / "Losing" right now, for a bet on the deployment in use. */
function LiveStatus({ b }: { b: Bet }) {
  const { markets } = useMarkets();
  const snap = markets?.find((s) => s.market.id === b.marketId);
  const mark = useMarkPrice(snap);
  if (!snap || mark.price === null || !b.legs.length) return null;
  const sts = b.legs.map((l) => statusText(l, mark.price!, mark.basis, b.mode === 'practice'));
  const win = sts.some((x) => x.winning);
  return <span className={`pf-live ${win ? 'up' : 'down'}`}>{win ? 'Winning' : 'Losing'}</span>;
}

function MarketCell({ b, href }: { b: Bet; href: string }) {
  return (
    <a className="pf-market" href={href}>
      <Avatar symbol={b.symbol} size="sm" />
      <span>
        <strong>{b.name}</strong>
        <span className="muted small">{b.mode === 'practice' ? 'Practice' : b.mode === 'mock' ? 'Demo' : 'Live'}</span>
      </span>
    </a>
  );
}

function CollectButton({ b }: { b: Bet }) {
  const { collect } = useCollect();
  const { busy } = useTx();
  const inFlight = busy(`collect:${b.marketId}`);
  return (
    <button className="btn btn-secondary btn-sm" disabled={inFlight} onClick={() => void collect(asCollectable(b))}>
      {inFlight ? 'Collecting…' : `${b.state === 'refund' ? 'Refund' : 'Collect'} ${usd(b.collect)}`}
    </button>
  );
}

function OpenTable({ bets, href, now, live = false }: { bets: Bet[]; href: (b: Bet) => string; now: number; live?: boolean }) {
  const paid = anyPaid(bets);
  return (
    <div className="table-wrap">
      <table className="table pf-table">
        <thead>
          <tr>
            <th scope="col">Market</th>
            <th scope="col">Bet</th>
            {paid && (
              <th scope="col" className="r">
                Paid
              </th>
            )}
            <th scope="col" className="r">
              Payout if right
            </th>
            <th scope="col" className="r">
              Status
            </th>
          </tr>
        </thead>
        <tbody>
          {bets.map((b) => (
            <tr key={`${b.deployment}:${b.marketId}`}>
              <td data-label="Market">
                <MarketCell b={b} href={href(b)} />
              </td>
              <td className="pf-range" data-label="Bet">
                <BetLegs b={b} />
              </td>
              {paid && (
                <td className="num" data-label="Paid">
                  {money(b.paid)}
                </td>
              )}
              <td className="num up pf-strong" data-label="Payout if right">
                {b.payMax - b.payMin < 0.005 ? usd(b.payMax) : `${usd(b.payMin)}–${usd(b.payMax)}`}
              </td>
              <td className="num pf-status" data-label="Status">
                {live && (b.state === 'open' || b.state === 'waiting') && <LiveStatus b={b} />}
                {b.state === 'won' ? (
                  <span className="tag-won">Won</span>
                ) : b.state === 'lost' ? (
                  <span className="tag-lost">Lost</span>
                ) : b.state === 'refund' ? (
                  <span className="pill pill-muted">Refund</span>
                ) : (
                  <span className={`pill ${b.state === 'open' ? 'pill-live' : 'pill-muted'}`}>
                    {b.state === 'open' ? `Closes in ${countdown(b.closesAt - now)}` : b.endsAt > now ? `Settles in ${countdown(b.endsAt - now)}` : 'Settling'}
                  </span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

interface Done {
  key: string;
  b?: Bet;
  name: string;
  symbol: string;
  href: string;
  range: string;
  paid: number | null;
  result: 'won' | 'refund' | 'lost' | 'collected';
  amount: number;
  hash?: string;
  /** Final price, when known. */
  ended?: number | null;
}

function SettledTable({ rows, testnet }: { rows: Done[]; testnet: boolean }) {
  const paid = anyPaid(rows);
  return (
    <div className="table-wrap">
      <table className="table pf-table">
        <thead>
          <tr>
            <th scope="col">Market</th>
            <th scope="col">Bet</th>
            {paid && (
              <th scope="col" className="r">
                Paid
              </th>
            )}
            <th scope="col" className="r">
              Result
            </th>
            <th scope="col" className="r">
              <span className="sr-only">Action</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              <td data-label="Market">
                <a className="pf-market" href={r.href}>
                  <Avatar symbol={r.symbol} size="sm" />
                  <span>
                    <strong>{r.name}</strong>
                    {r.ended != null && <span className="muted small num">ended {usd(r.ended)}</span>}
                  </span>
                </a>
              </td>
              <td className="pf-range" data-label="Bet">
                {r.b ? <BetLegs b={r.b} /> : r.range || '–'}
              </td>
              {paid && (
                <td className="num" data-label="Paid">
                  {money(r.paid)}
                </td>
              )}
              <td className="num" data-label="Result">
                {r.result === 'lost' ? (
                  <span className="tag-lost">Lost</span>
                ) : r.result === 'refund' ? (
                  <span className="pf-strong">Refund {usd(r.amount)}</span>
                ) : (
                  <span className="pf-result">
                    <span className="tag-won">Won</span> <span className="up pf-strong">{usd(r.amount)}</span>
                  </span>
                )}
              </td>
              <td className="num pf-act">
                {r.b && (r.result === 'won' || r.result === 'refund') ? (
                  <CollectButton b={r.b} />
                ) : r.result === 'collected' ? (
                  r.hash && testnet ? (
                    <a href={txUrl(r.hash)} target="_blank" rel="noreferrer" className="small">
                      Collected
                    </a>
                  ) : (
                    <span className="muted small">Collected</span>
                  )
                ) : (
                  <a href={r.href} className="small">
                    View
                  </a>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** #/bets: balance, what's in play, what's waiting to be collected, and every bet in two tables. */
export function BetsPage() {
  const { address, connect, connecting, client, balance } = useApp();
  const { bets, here, elsewhere, toCollect, ledger, error, reload } = useBets();
  const { collectAll, progress } = useCollect();
  const now = useNow(1000);
  const [picked, setTab] = useState<'open' | 'settled' | null>(null);
  const ready = here.filter((b) => (b.state === 'won' || b.state === 'refund') && b.collect > 0);
  const open = here.filter((b) => b.state === 'open' || b.state === 'waiting');
  const sum = summarize(here, ledger);
  const local = (b: Bet) => `#/market/${b.marketId}`;

  const settled: Done[] = [
    ...here
      .filter((b) => b.state === 'won' || b.state === 'refund' || b.state === 'lost')
      .map<Done>((b) => ({
        key: `b:${b.marketId}`,
        b,
        name: b.name,
        symbol: b.symbol,
        href: local(b),
        range: rangeText(b.where),
        paid: b.paid,
        result: b.state as 'won' | 'refund' | 'lost',
        amount: b.collect,
        ended: b.settledAt,
      })),
    ...Object.entries(ledger)
      .filter(([, e]) => e.collected !== undefined)
      .sort((a, b) => (b[1].collectedAt ?? 0) - (a[1].collectedAt ?? 0))
      .slice(0, 20)
      .map<Done>(([id, e]) => ({
        key: `l:${id}`,
        name: e.symbol ? displayName(e.symbol) : `Market ${id}`,
        symbol: e.symbol ?? '?',
        href: `#/market/${id}`,
        range: e.where ? rangeText(e.where) : '',
        paid: e.paid > 0.004 ? e.paid : null,
        result: 'collected',
        amount: e.collected ?? 0,
        hash: e.hash,
      })),
  ];

  // Until a tab is picked, open bets first, or settled ones when nothing is open.
  const tab = picked ?? (open.length === 0 && settled.length > 0 ? 'settled' : 'open');

  if (!address) {
    return (
      <div className="container pf">
        <h1 className="page-title">Portfolio</h1>
        <div className="card empty pf-empty">
          <p className="empty-title">Sign in to see your bets</p>
          <button className="btn btn-primary" onClick={() => void connect()} disabled={connecting}>
            {connecting ? 'Signing in…' : 'Sign in'}
          </button>
        </div>
      </div>
    );
  }

  const bal = balance === null ? null : balance < 0n ? 0 : toUsdc(balance);
  return (
    <div className="container pf">
      <h1 className="page-title">Portfolio</h1>

      <div className="pf-stats">
        <div className="card stat pf-stat">
          <span className="stat-label">Balance</span>
          <span className="stat-value">{bal === null ? '–' : usd(bal)}</span>
        </div>
        <div className="card stat pf-stat">
          <span className="stat-label">In open bets</span>
          <span className="stat-value">{usd(sum.inOpen)}</span>
          <span className="stat-sub">
            {open.length} {open.length === 1 ? 'bet' : 'bets'}
          </span>
        </div>
        <div className="card stat pf-stat">
          <span className="stat-label">To collect</span>
          <span className={`stat-value${toCollect > 0 ? ' up' : ''}`}>{usd(toCollect)}</span>
          {ready.length > 0 && (
            <button className="btn btn-primary btn-sm pf-collect" disabled={!!progress} onClick={() => void collectAll(ready.map(asCollectable))}>
              {progress ? `Collecting ${progress.done + 1} of ${progress.total}…` : 'Collect all'}
            </button>
          )}
        </div>
        <div className="card stat pf-stat">
          <span className="stat-label">All-time P&amp;L</span>
          <span className={`stat-value${sum.pnl > 0.004 ? ' up' : sum.pnl < -0.004 ? ' down' : ''}`}>
            {sum.pnl < -0.004 ? '−' : sum.pnl > 0.004 ? '+' : ''}
            {usd(Math.abs(sum.pnl))}
          </span>
          <span className="stat-sub">Settled bets</span>
        </div>
      </div>

      {bets === null ? (
        error ? (
          <div className="card empty pf-empty">
            <p className="empty-title">Couldn&rsquo;t load your bets</p>
            <button className="btn btn-secondary" onClick={reload}>
              Try again
            </button>
          </div>
        ) : (
          <div className="skeleton pf-skel" role="status" aria-label="Loading your bets" />
        )
      ) : (
        <>
          <div className="tabs pf-tabs" role="tablist" aria-label="Bets">
            <button type="button" role="tab" className="tab" aria-selected={tab === 'open'} onClick={() => setTab('open')}>
              Open<span className="tab-count">{open.length}</span>
            </button>
            <button type="button" role="tab" className="tab" aria-selected={tab === 'settled'} onClick={() => setTab('settled')}>
              Settled<span className="tab-count">{settled.length}</span>
            </button>
          </div>

          {tab === 'open' ? (
            open.length ? (
              <OpenTable bets={open} href={local} now={now} live />
            ) : (
              <div className="card empty pf-empty">
                <p className="empty-title">No open bets</p>
                <a className="btn btn-primary" href="#/">
                  Browse markets
                </a>
              </div>
            )
          ) : settled.length ? (
            <SettledTable rows={settled} testnet={client.mode === 'testnet'} />
          ) : (
            <div className="card empty pf-empty">
              <p className="empty-title">Nothing settled yet</p>
            </div>
          )}

          {elsewhere.length > 0 && (
            <section className="pf-else">
              <div className="pf-else-head">
                <h2 className="section-title">On {otherName(elsewhere[0].deployment)}</h2>
                <a className="link" href={deploymentHref(elsewhere[0].deployment as DeploymentName).replace('#/', '#/bets')}>
                  Switch to {otherName(elsewhere[0].deployment)}
                </a>
              </div>
              <OpenTable
                bets={elsewhere}
                href={(b) => deploymentHref(b.deployment as DeploymentName).replace('#/', `#/market/${b.marketId}`)}
                now={now}
              />
            </section>
          )}
        </>
      )}
    </div>
  );
}
