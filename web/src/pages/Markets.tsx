import { useEffect, useState } from 'react';
import { useApp, useNow, useRoute } from '../state';
import { ScoreboardPage } from './Scoreboard';
import { WeekendClock } from '../components/WeekendClock';
import { OddsSpark } from '../components/OddsSpark';
import { PythCredit } from '../components/PythCredit';
import { oracleKind } from '../lib/oracle';
import {
  closeDate,
  countdown,
  isReplay,
  nyStamp,
  openDate,
  openUsd,
  phaseOf,
  refUsd,
  signedPct,
  usd,
  weekendLabel,
} from '../lib/format';
import type { MarketSnapshot, Phase } from '../lib/types';

const GROUPS: { phase: Phase; title: string; empty: string }[] = [
  { phase: 'Trading', title: 'Trading now', empty: 'No market is taking trades right now. New markets open every Friday at 16:00 New York time.' },
  { phase: 'Closed', title: 'Waiting for the bell', empty: '' },
  { phase: 'Settled', title: 'Settled', empty: '' },
  { phase: 'Voided', title: 'Voided and refunded', empty: '' },
];

/**
 * App.tsx renders this page for every route it does not know, so #/scoreboard is
 * served from here until App.tsx registers it directly.
 */
export function MarketsPage() {
  const route = useRoute();
  return route[0] === 'scoreboard' ? <ScoreboardPage /> : <MarketsList />;
}

function MarketsList() {
  const { client, version, deployment, available } = useApp();
  const now = useNow(1000);
  const [markets, setMarkets] = useState<MarketSnapshot[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    const load = () =>
      client
        .listMarkets()
        .then((m) => live && (setMarkets(m), setError(null)))
        .catch((e: Error) => live && setError(e.message));
    void load();
    const t = setInterval(load, 15_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [client, version]);

  return (
    <div className="page">
      <WeekendClock now={now} markets={markets} />

      {error && <p className="notice notice-error">Could not read markets from the contract. {error}</p>}
      {!markets && !error && <p className="muted loading">Reading markets…</p>}
      {markets && markets.length === 0 && (
        <p className="notice">No markets exist on this contract yet. The keeper opens them with <code>npm run open-weekend</code> or <code>npm run replay</code>.</p>
      )}

      {markets && markets.length > 0 && <PythCredit what="Friday closes and Monday opens" />}
      {markets && markets.some((x) => x.market.status === 'Settled') && (
        <p className="small score-link">
          <a href="#/scoreboard">Scoreboard: was the weekend crowd closer to the open than Friday&rsquo;s close?</a>
        </p>
      )}
      {markets &&
        GROUPS.map((g) => {
          const list = markets
            .filter((m) => phaseOf(m.market, now) === g.phase)
            .sort((a, b) =>
              g.phase === 'Trading' ? Number(a.market.close_ts - b.market.close_ts) : Number(b.market.open_ts_us - a.market.open_ts_us),
            );
          if (!list.length && !g.empty) return null;
          return (
            <section key={g.phase} className="group" aria-labelledby={`g-${g.phase}`}>
              <h2 id={`g-${g.phase}`} className="group-title">
                {g.title} <span className="count">{list.length}</span>
              </h2>
              {list.length === 0 ? (
                <div className="empty-state">
                  <p className="muted">{g.empty}</p>
                  {g.phase === 'Trading' && available.includes('sandbox') && deployment !== 'sandbox' && (
                    <p>
                      <a className="btn btn-brass btn-small" href="?deployment=sandbox">
                        Try the practice sandbox now
                      </a>{' '}
                      <span className="muted small">Same contract code on testnet, with synthetic prices and free test USDC.</span>
                    </p>
                  )}
                </div>
              ) : (
                <div className="ledger" role="list">
                  <div className="ledger-head" aria-hidden="true">
                    <span>Stock</span>
                    <span>Friday close</span>
                    <span>{g.phase === 'Settled' ? 'Monday open' : 'Weekend mark'}</span>
                    <span>Where the market thinks it opens</span>
                    <span>Timing (New York)</span>
                  </div>
                  {list.map((s) => (
                    <MarketRow key={s.market.id} s={s} now={now} phase={g.phase} synthetic={oracleKind(client) !== 'pyth'} />
                  ))}
                </div>
              )}
            </section>
          );
        })}
    </div>
  );
}

function MarketRow({ s, now, phase, synthetic }: { s: MarketSnapshot; now: number; phase: Phase; synthetic: boolean }) {
  const m = s.market;
  const ref = refUsd(m);
  const shown = phase === 'Settled' ? openUsd(m) : s.impliedOpen;
  const moveBps = ((shown - ref) / ref) * 10_000;
  const toClose = closeDate(m).getTime() - now;
  const toOpen = openDate(m).getTime() - now;
  const replay = isReplay(m);

  return (
    <a className="row" role="listitem" href={`#/market/${m.id}`}>
      <span className="row-sym">
        <strong>{m.symbol}</strong>
        <span className="muted small">
          After the close of {weekendLabel(m)}
          {replay && <em className="chip chip-replay">replay</em>}
          {synthetic && <em className="chip chip-synth">synthetic</em>}
        </span>
      </span>
      <span className="row-num" data-label="Friday close">
        {usd(ref)}
      </span>
      <span className="row-num" data-label={phase === 'Settled' ? 'Monday open' : 'Weekend mark'}>
        {usd(shown)}{' '}
        <span className={moveBps > 0 ? 'up' : moveBps < 0 ? 'down' : 'muted'}>{signedPct(moveBps)}</span>
      </span>
      <span className="row-spark">
        <OddsSpark odds={s.odds} winning={phase === 'Settled' ? m.winning : undefined} />
      </span>
      <span className="row-time">
        {phase === 'Trading' && (
          <>
            <span>
              Trading closes in <strong>{countdown(toClose)}</strong>
            </span>
            <span className="muted small">
              {replay ? `Settles on the archived open of ${nyStamp(openDate(m))}` : toOpen > 0 ? `Bell in ${countdown(toOpen)}` : ''}
            </span>
          </>
        )}
        {phase === 'Closed' && (
          <>
            <span>{toOpen > 0 ? <>Bell in <strong>{countdown(toOpen)}</strong></> : 'Ready to settle'}</span>
            <span className="muted small">{nyStamp(openDate(m))}</span>
          </>
        )}
        {phase === 'Settled' && (
          <>
            <span>Opened {signedPct(moveBps)}</span>
            <span className="muted small">{nyStamp(openDate(m))}</span>
          </>
        )}
        {phase === 'Voided' && <span>Not settled in time: traders can take a refund</span>}
      </span>
    </a>
  );
}
