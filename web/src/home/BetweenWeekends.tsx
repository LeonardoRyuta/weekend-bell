import { useEffect, useState } from 'react';
import { useApp } from '../state';
import { Avatar } from '../components/ui/Avatar';
import { Icon } from '../components/ui/Icon';
import { PythCredit } from '../components/PythCredit';
import { displayName } from '../copy';
import { isReplay, nyDate, openDate, openUsd, refUsd, shortIn, txUrl, usd } from '../lib/format';
import { weekendWindow } from '../lib/nytime';
import { nextOpenMs } from '../lib/liveStatus';
import { useLiveStatus } from '../lib/useLiveStatus';
import { useLiveClient } from '../lib/useLiveClient';
import { useScoreboard } from '../lib/useScoreboard';
import { deploymentHref } from '../onboarding/site';
import { scoredForecast } from './feedLead';
import type { MarketSnapshot } from '../lib/types';
import type { ScoreboardMarket } from '../scoreboard/schema';

export interface LastResult {
  snap: MarketSnapshot;
  contractId: string;
  score: ScoreboardMarket | null;
}

/** Newest settled, non-replay market per symbol across contracts (current first, then older ones). */
export function lastResults(lists: { contractId: string; snaps: MarketSnapshot[] }[], scores: ScoreboardMarket[]): LastResult[] {
  const best = new Map<string, LastResult>();
  for (const { contractId, snaps } of lists) {
    for (const s of snaps) {
      const m = s.market;
      if (m.status !== 'Settled' || isReplay(m)) continue;
      const cur = best.get(m.symbol);
      if (cur && cur.snap.market.open_ts_us >= m.open_ts_us) continue;
      const score = scores.find((x) => x.marketId === m.id && (!x.contractId || x.contractId === contractId)) ?? null;
      best.set(m.symbol, { snap: s, contractId, score });
    }
  }
  return [...best.values()].sort((a, b) => a.snap.market.symbol.localeCompare(b.snap.market.symbol));
}

const etShort = (d: Date) => `${nyDate(d, { weekday: 'short', day: 'numeric', month: 'short' })}, ${nyDate(d, { hour: 'numeric', minute: '2-digit', hour12: true })} ET`;

/**
 * Between weekends on the live site: when the next weekend markets open (the runner's status file,
 * else the NYSE calendar), the last real result per stock (weekend 1 from the previous contract
 * included) and a way into practice. With no next open and no settlement key: a calm "Last verified
 * weekend" page.
 */
export function BetweenWeekends({ now, current, compact = false }: { now: number; current: MarketSnapshot[] | null; compact?: boolean }) {
  const { client, available } = useApp();
  const status = useLiveStatus();
  const { previous } = useLiveClient();
  const { markets: scores } = useScoreboard();
  const [prevSnaps, setPrevSnaps] = useState<MarketSnapshot[] | null>(null);

  useEffect(() => {
    if (!previous) return;
    let alive = true;
    previous.listMarkets().then(
      (s) => alive && setPrevSnaps(s),
      () => alive && setPrevSnaps([]),
    );
    return () => {
      alive = false;
    };
  }, [previous]);

  const ww = weekendWindow(new Date(now));
  const next = nextOpenMs(status ?? null, now, ww.inWeekend ? weekendWindow(new Date(ww.mondayBell.getTime() + 60_000)).fridayClose.getTime() : ww.fridayClose.getTime());
  // Inside a weekend with nothing open yet (and no word from the runner): it opens shortly.
  const soon = ww.inWeekend && next.source === 'calendar';
  // Judging period: the runner says no key covers settlement and names no next open.
  const calm = status?.keyOk === false && !status.nextOpen;
  const results = lastResults(
    [
      { contractId: client.contractId, snaps: current ?? [] },
      ...(previous && prevSnaps ? [{ contractId: previous.contractId, snaps: prevSnaps }] : []),
    ],
    scores ?? [],
  );
  const practice = client.mode === 'testnet' && available.includes('sandbox');
  // Under the weekend lead (which already shows the last weekend) this is a short second card.
  const H = compact ? 'h2' : 'h1';

  return (
    <section className={`card hero hero-calm between${compact ? ' between-compact' : ''}`} aria-labelledby="between-h">
      <div className="hero-main">
        <p className="hero-status">
          <Icon name="clock" size={14} />
          <span>{calm ? 'No weekend market is scheduled' : soon ? "This weekend's markets haven't opened yet" : `Next weekend markets: ${etShort(new Date(next.at))}`}</span>
          {!calm && !soon && <span className="num">· in {shortIn(next.at - now)}</span>}
        </p>
        <H id="between-h" className={`hero-title${compact ? ' hero-title-2' : ''}`}>
          {calm ? 'Last verified weekend' : ww.inWeekend ? "Stocks are closed. This weekend's markets haven't opened yet." : `Stocks are trading. Weekend markets open ${nyDate(new Date(next.at), { weekday: 'long' })}.`}
        </H>
        <p className="hero-sub">
          {calm
            ? 'Each result below was settled on-chain on the official opening price. New weekend markets open when settlement is covered again.'
            : compact
              ? 'Practice rounds run all week in the meantime.'
              : 'Here is how the last weekend ended. Practice rounds run all week in the meantime.'}
        </p>
        {practice && (
          <p>
            <a className="btn btn-primary" href={deploymentHref('sandbox')}>
              Practice now, free
            </a>
          </p>
        )}
      </div>
      {!compact && (
      <div className="between-results">
        {results.length === 0 ? (
          <p className="muted">{current === null || (previous && prevSnaps === null) ? 'Loading the last results…' : 'No weekend has settled yet.'}</p>
        ) : (
          <ul className="between-list">
            {results.map((r) => {
              const m = r.snap.market;
              const open = openUsd(m);
              // No trades: the market only showed its starting spread, so there is no forecast to show.
              const noBets = r.score?.trades === 0;
              const fc = scoredForecast(open, r.score);
              return (
                <li key={`${r.contractId}${m.id}`} className="between-row">
                  <span className="proof-name">
                    <Avatar symbol={m.symbol} size="sm" />
                    {displayName(m.symbol)}
                  </span>
                  <span className="proof-cell">
                    <span className="muted small">Opened {nyDate(openDate(m), { weekday: 'short', day: 'numeric', month: 'short' })}</span>
                    <span className="num">{usd(open)}</span>
                  </span>
                  <span className="proof-cell">
                    <span className="muted small">Forecast</span>
                    {noBets ? <span className="muted small">No trades</span> : <span className="num">{fc !== null ? usd(fc) : '–'}</span>}
                  </span>
                  <span className="proof-cell">
                    <span className="muted small">Friday close</span>
                    <span className="num">{usd(refUsd(m))}</span>
                  </span>
                  {r.score?.settleTx && (
                    <a className="btn-text small" href={txUrl(r.score.settleTx)} target="_blank" rel="noreferrer">
                      Verified ›
                    </a>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {results.length > 0 && <PythCredit what="Prices" real />}
      </div>
      )}
    </section>
  );
}
