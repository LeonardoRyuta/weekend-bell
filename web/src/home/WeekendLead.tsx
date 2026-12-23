// Home's lead, every day: the weekend price feed per stock (Friday's close, the market's forecast for
// the reopening, what lenders read from Weekend Guard now), with the forecast chart for the first
// stock that trades, and the two ways in for a judge: Try to fake it and For developers. The
// practice game sits below. With no weekend market open (a weekday, or between weekends) it shows
// how the last settled weekend went, labelled as such. `?weekend=0` hides it (see feedLead.ts).

import { useEffect, useState } from 'react';
import { useApp } from '../state';
import { useLiveClient } from '../lib/useLiveClient';
import { GUARD_V2 } from '../marks/onchain';
import { guardUsd, guardWords } from '../lib/guard';
import { nyDate, refDate, shortIn, txUrl, usd } from '../lib/format';
import { marketSession, weekendWindow } from '../lib/nytime';
import { forecastHistory, type Point } from '../lib/forecastHistory';
import { changeVs } from '../marks/band';
import { displayName } from '../copy';
import { deploymentHref } from '../onboarding/site';
import { Avatar } from '../components/ui/Avatar';
import { Icon } from '../components/ui/Icon';
import { PriceChart } from '../components/PriceChart';
import { PythCredit } from '../components/PythCredit';
import type { MarketSnapshot, WeekendBellClient } from '../lib/types';
import { canGuard, useFeed } from './FeedPanel';
import { useScoreboard } from '../lib/useScoreboard';
import { leadView, type LastRow, type LeadRow } from './feedLead';

const SYMBOLS = GUARD_V2.assets.map((a) => a.symbol);

/** "Mon 09:30 ET" */
const etAt = (d: Date) => `${nyDate(d, { weekday: 'short' })} ${nyDate(d, { hour: '2-digit', minute: '2-digit', hour12: false })} ET`;

/** The live deployment's markets, re-read every 30 s while the tab is visible. */
function useLiveMarkets(live: WeekendBellClient | null): MarketSnapshot[] | null {
  const [snaps, setSnaps] = useState<MarketSnapshot[] | null>(null);
  useEffect(() => {
    if (!live) return;
    let alive = true;
    const load = () =>
      live.listMarkets().then(
        (s) => alive && setSnaps(s),
        () => alive && setSnaps((x) => x ?? []),
      );
    void load();
    const t = setInterval(() => document.visibilityState !== 'hidden' && void load(), 30_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [live]);
  return snaps;
}

/** The forecast over the weekend for one market, from its trades. */
function useForecast(live: WeekendBellClient | null, snap: MarketSnapshot | null): Point[] {
  const [pts, setPts] = useState<Point[]>([]);
  const m = snap?.market;
  useEffect(() => {
    if (!live?.recentTrades || !m) return;
    let alive = true;
    const start = m.created_at ? Number(m.created_at) * 1000 : refDate(m).getTime();
    live.recentTrades(m.id, 200).then(
      (t) => alive && setPts(forecastHistory(m, t, start, Date.now())),
      () => undefined,
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, m?.id, m?.shares.join(',')]);
  return pts;
}

/** The previous contract's markets (weekend 1 ran on v2), read once. */
function usePreviousMarkets(previous: WeekendBellClient | null): MarketSnapshot[] | null {
  const [snaps, setSnaps] = useState<MarketSnapshot[] | null>(null);
  useEffect(() => {
    if (!previous) return;
    let alive = true;
    previous.listMarkets().then(
      (s) => alive && setSnaps(s),
      () => alive && setSnaps([]),
    );
    return () => {
      alive = false;
    };
  }, [previous]);
  return snaps;
}

/** The guard's answer for one stock: the price lenders get and a one-word badge (full words on hover). */
function GuardCell({ q, loading, now }: { q: { price: bigint | null; verdict: string; timestamp?: bigint | null } | null | undefined; loading: boolean; now: number }) {
  if (q === undefined && loading) return <span className="skeleton" style={{ width: 90, height: 14 }} />;
  const w = q ? guardWords(q.verdict, { session: marketSession(new Date(now)), at: q.timestamp ? Number(q.timestamp) * 1000 : null, now }) : null;
  return (
    <>
      <span className="lead-guard-label muted small">Lenders get now</span>
      <span className="num">{q?.price != null ? usd(guardUsd(q.price)) : '–'}</span>
      <span className={`badge badge-guard feed-${w?.tone ?? 'refused'}`} title={w?.state ?? 'Couldn’t read the guard'}>
        <span className="feed-dot" aria-hidden="true" />
        {w?.chip ?? 'Unread'}
      </span>
    </>
  );
}

export function WeekendLead({ now }: { now: number }) {
  const { client } = useApp();
  const { live, previous, ready } = useLiveClient();
  const feed = useFeed(live);
  const snaps = useLiveMarkets(live);
  const prevSnaps = usePreviousMarkets(previous);
  const { markets: scores } = useScoreboard();
  const mock = client.mode === 'mock';
  // The offline demo trades made-up stocks, not the guard's: show those.
  const symbols = mock ? [...new Set((snaps ?? []).filter((s) => s.market.status === 'Open').map((s) => s.market.symbol))].slice(0, 3) : SYMBOLS;
  const view = leadView(snaps ?? [], previous && prevSnaps ? [{ contractId: previous.contractId, snaps: prevSnaps }] : [], live?.contractId ?? client.contractId, symbols, mock ? [] : (scores ?? []));
  const rows = view.kind === 'last' ? [] : view.rows;
  const ww = weekendWindow(new Date(now));
  const shut = ww.inWeekend;
  const onLive = !!live && live.contractId === client.contractId;
  const first = rows.find((r) => r.marketId !== null) ?? null;
  const firstSnap = first ? (snaps?.find((s) => s.market.id === first.marketId) ?? null) : null;
  const pts = useForecast(live, firstSnap);
  const href = (r: LeadRow | null) => (r?.marketId != null ? (onLive ? `#/market/${r.marketId}` : `${deploymentHref('main').replace(/#\/$/, '')}#/market/${r.marketId}`) : deploymentHref('main'));
  const loading = !ready || (!!live && snaps === null) || (view.kind !== 'open' && !!previous && prevSnaps === null);
  const last = view.kind === 'last' ? view.rows : null;

  return (
    <section className="card hero lead" aria-labelledby="lead-h">
      <div className="hero-main">
        <div className="hero-status">
          <span className={`badge ${shut ? 'badge-weekend' : 'badge-muted'}`}>{shut ? 'Weekend' : 'Weekday'}</span>
          <span className="clock-chip num">
            <Icon name="clock" size={14} />
            {shut ? (
              <>
                Stocks reopen in <b>{shortIn(ww.mondayBell.getTime() - now)}</b>
              </>
            ) : (
              <>
                Next weekend from <b>{etAt(ww.fridayClose)}</b>
              </>
            )}
          </span>
          <span className="muted hero-result-at">Graded {etAt(ww.mondayBell)}</span>
        </div>
        <h1 id="lead-h" className="hero-title">
          A weekend stock price for Stellar lenders
        </h1>
        <p className="hero-sub">Expensive to fake, capped for safety, graded by Monday&rsquo;s bell.</p>
        <div className="lead-ctas">
          <a className="btn btn-primary" href="#/fake">
            <Icon name="shieldCheck" size={16} />
            Try to fake it
          </a>
          <a className="btn btn-secondary" href="#/developers">
            For developers
          </a>
          {first ? (
            <a className="btn-text small" href={href(first)}>
              Move the forecast ›
            </a>
          ) : (
            !onLive && (
              <button type="button" className="btn-text small" onClick={() => document.getElementById('practice')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
                Practice free ›
              </button>
            )
          )}
        </div>
      </div>

      <div className="lead-side">
        {last ? (
          <LastTable rows={last} feed={feed} live={live} mock={mock} now={now} />
        ) : (
          <div className="lead-table" role="table" aria-label="Weekend price feed">
            <div className="lead-tr lead-th muted small" role="row">
              <span role="columnheader">Stock</span>
              <span role="columnheader">Friday close</span>
              <span role="columnheader">Forecast</span>
              {!mock && <span role="columnheader">Lenders get</span>}
            </div>
            {rows.map((r) => {
              const q = feed?.find((f) => f.symbol === r.symbol)?.quote;
              const ch = r.friday !== null && r.forecast !== null ? changeVs(r.friday, r.forecast) : null;
              return (
                <a key={r.symbol} className="lead-tr" role="row" href={href(r)}>
                  <span className="lead-stock" role="cell">
                    <Avatar symbol={r.symbol} size="sm" />
                    <strong>{displayName(r.symbol)}</strong>
                  </span>
                  <span className="num" role="cell">
                    {loading ? <span className="skeleton" style={{ width: 64, height: 14 }} /> : r.friday !== null ? usd(r.friday) : '–'}
                  </span>
                  <span className="num lead-fc" role="cell">
                    {loading ? (
                      <span className="skeleton" style={{ width: 64, height: 14 }} />
                    ) : r.forecast !== null ? (
                      <>
                        {usd(r.forecast)} {ch && <span className={`small ${ch.dir}`}>{ch.text}</span>}
                      </>
                    ) : (
                      <span className="muted small">{shut ? 'No market' : 'Opens at the close'}</span>
                    )}
                  </span>
                  {!mock && (
                    <span className="lead-guard" role="cell">
                      <GuardCell q={q} loading={canGuard(live)} now={now} />
                    </span>
                  )}
                </a>
              );
            })}
          </div>
        )}
        {first && first.friday !== null && pts.length > 1 && (
          <PriceChart points={pts} line={first.friday} lineLabel="Friday close" height={140} label={`${displayName(first.symbol)} forecast since Friday, against Friday's close`} />
        )}
        <PythCredit what={last ? 'Friday close and Monday open' : 'Friday close and weekday prices'} real={!mock} />
      </div>
    </section>
  );
}

/** The last settled weekend: Friday's close, the closing forecast ("No trades" when nobody traded) and the Monday open it settled on. */
export function LastTable({ rows, feed, live, mock, now = Date.now() }: { rows: LastRow[]; feed: ReturnType<typeof useFeed>; live: WeekendBellClient | null; mock: boolean; now?: number }) {
  const when = nyDate(rows[0].ref, { weekday: 'short', day: 'numeric', month: 'short' });
  return (
    <div className="lead-table lead-last" role="table" aria-label={`Last weekend, from ${when}`}>
      <p className="lead-caption small">
        <span className="badge badge-muted">Last weekend</span>
        <span className="muted">From the close {when}</span>
      </p>
      <div className="lead-tr lead-th muted small" role="row">
        <span role="columnheader">Stock</span>
        <span role="columnheader">Friday close</span>
        <span role="columnheader">Forecast</span>
        <span role="columnheader">Opened</span>
        {!mock && <span role="columnheader">Lenders get now</span>}
      </div>
      {rows.map((r) => {
        const q = feed?.find((f) => f.symbol === r.symbol)?.quote;
        const fc = r.forecast !== null ? changeVs(r.friday, r.forecast) : null;
        const op = changeVs(r.friday, r.open);
        return (
          <div key={r.symbol} className="lead-tr" role="row">
            <span className="lead-stock" role="cell">
              <Avatar symbol={r.symbol} size="sm" />
              <strong>{displayName(r.symbol)}</strong>
            </span>
            <span className="num" role="cell">
              {usd(r.friday)}
            </span>
            <span className="num lead-fc" role="cell">
              {r.noBets ? (
                <span className="muted small" title="Nobody traded, so there was no forecast, only the starting spread">
                  No trades
                </span>
              ) : r.forecast !== null ? (
                <>
                  {usd(r.forecast)} {fc && <span className={`small ${fc.dir}`}>{fc.text}</span>}
                </>
              ) : (
                '–'
              )}
            </span>
            <span className="num lead-open" role="cell">
              {r.settleTx ? (
                <a href={txUrl(r.settleTx)} target="_blank" rel="noreferrer" title="Settled on-chain on this price">
                  {usd(r.open)}
                </a>
              ) : (
                usd(r.open)
              )}{' '}
              <span className={`small ${op.dir}`}>{op.text}</span>
            </span>
            {!mock && (
              <span className="lead-guard" role="cell">
                <GuardCell q={q} loading={canGuard(live)} now={now} />
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}
