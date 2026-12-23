// Home's lead while US stocks are shut (a weekend or the Christmas closure): the weekend price feed
// first, per stock (Friday's close, the crowd's forecast for the reopening, what lenders read from
// Weekend Guard), with the forecast chart for the first stock that trades. The practice game sits
// below. `?weekend=1` previews it on a weekday (see feedLead.ts).

import { useEffect, useState } from 'react';
import { useApp } from '../state';
import { useLiveClient } from '../lib/useLiveClient';
import { GUARD_V2 } from '../marks/onchain';
import { guardUsd, guardWords } from '../lib/guard';
import { nyDate, refDate, shortIn, usd } from '../lib/format';
import { weekendWindow } from '../lib/nytime';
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
import { leadRows, type LeadRow } from './feedLead';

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

export function WeekendLead({ now }: { now: number }) {
  const { client } = useApp();
  const { live, ready } = useLiveClient();
  const feed = useFeed(live);
  const snaps = useLiveMarkets(live);
  const mock = client.mode === 'mock';
  // The offline demo trades made-up stocks, not the guard's: show those.
  const symbols = mock ? [...new Set((snaps ?? []).filter((s) => s.market.status === 'Open').map((s) => s.market.symbol))].slice(0, 3) : SYMBOLS;
  const rows = leadRows(snaps ?? [], symbols);
  const ww = weekendWindow(new Date(now));
  const shut = ww.inWeekend;
  const onLive = !!live && live.contractId === client.contractId;
  const first = rows.find((r) => r.marketId !== null) ?? null;
  const firstSnap = first ? (snaps?.find((s) => s.market.id === first.marketId) ?? null) : null;
  const pts = useForecast(live, firstSnap);
  const href = (r: LeadRow | null) => (r?.marketId != null ? (onLive ? `#/market/${r.marketId}` : `${deploymentHref('main').replace(/#\/$/, '')}#/market/${r.marketId}`) : deploymentHref('main'));
  const loading = !ready || (!!live && snaps === null);

  return (
    <section className="card hero lead" aria-labelledby="lead-h">
      <div className="hero-main">
        <div className="hero-status">
          <span className="badge badge-weekend">{shut ? 'Weekend' : 'Preview'}</span>
          <span className="clock-chip num">
            <Icon name="clock" size={14} />
            {shut ? (
              <>
                Stocks reopen in <b>{shortIn(ww.mondayBell.getTime() - now)}</b>
              </>
            ) : (
              <>
                Weekend starts <b>{etAt(ww.fridayClose)}</b>
              </>
            )}
          </span>
          <span className="muted hero-result-at">Result {etAt(ww.mondayBell)}</span>
        </div>
        <h1 id="lead-h" className="hero-title">
          The weekend stock price Stellar lenders read
        </h1>
        <p className="hero-sub">{shut ? 'Stocks are shut. Bets set the forecast for the reopening, and lending apps read it.' : 'How Home looks while stocks are shut: bets set the forecast for the reopening, and lending apps read it.'}</p>
        <div className="lead-ctas">
          <a className="btn btn-primary" href={href(first)}>
            Move the forecast
          </a>
          {!onLive && (
            <button type="button" className="btn btn-secondary" onClick={() => document.getElementById('practice')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
              Practice free
            </button>
          )}
          <a className="btn-text small" href="#/developers">
            For developers ›
          </a>
        </div>
      </div>

      <div className="lead-side">
        <div className="lead-table" role="table" aria-label="Weekend price feed">
          <div className="lead-tr lead-th muted small" role="row">
            <span role="columnheader">Stock</span>
            <span role="columnheader">Friday close</span>
            <span role="columnheader">Forecast</span>
            {!mock && <span role="columnheader">Lenders get</span>}
          </div>
          {rows.map((r) => {
            const q = feed?.find((f) => f.symbol === r.symbol)?.quote;
            const w = q ? guardWords(q.verdict) : null;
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
                    {q === undefined && canGuard(live) ? (
                      <span className="skeleton" style={{ width: 90, height: 14 }} />
                    ) : (
                      <>
                        <span className="num">{q?.price != null ? usd(guardUsd(q.price)) : '–'}</span>
                        <span className={`feed-state feed-${w?.tone ?? 'refused'}`}>
                          <span className="feed-dot" aria-hidden="true" />
                          {w?.state ?? 'Couldn’t read the guard'}
                        </span>
                      </>
                    )}
                  </span>
                )}
              </a>
            );
          })}
        </div>
        {first && first.friday !== null && pts.length > 1 && (
          <PriceChart points={pts} line={first.friday} lineLabel="Friday close" height={140} label={`${displayName(first.symbol)} forecast since Friday, against Friday's close`} />
        )}
        <PythCredit what="Friday close and weekday prices" real={!mock} />
      </div>
    </section>
  );
}
