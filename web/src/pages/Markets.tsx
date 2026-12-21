import { useEffect, useState } from 'react';
import { ROLLING_SETTLED_SHOWN } from '../lib/rolling';
import { useApp, useNow, useRoute } from '../state';
import { ScoreboardPage } from './Scoreboard';
import { WeekendClock } from '../components/WeekendClock';
import { OddsSpark } from '../components/OddsSpark';
import { PythCredit } from '../components/PythCredit';
import { PracticeSchedule } from '../components/PracticeSchedule';
import { LiveBotsNote } from '../components/BotLabel';
import { isRolling, localTime, nextRun, practiceStage, settleTimes } from '../lib/rolling';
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
import type { MarketSnapshot, Phase, RollingSchedule } from '../lib/types';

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
  const rolling = isRolling(client.deployments);
  const schedule = client.deployments?.schedule;
  const [markets, setMarkets] = useState<MarketSnapshot[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);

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
      {rolling && <PracticeSchedule markets={markets} now={now} schedule={schedule} />}
      {client.mode === 'testnet' && oracleKind(client) === 'pyth' && <LiveBotsNote />}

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
          const capped = rolling && g.phase === 'Settled' && !showAll && list.length > ROLLING_SETTLED_SHOWN;
          const shown = capped ? list.slice(0, ROLLING_SETTLED_SHOWN) : list;
          const title = rolling && g.phase === 'Closed' ? 'Waiting to settle' : g.title;
          const empty =
            rolling && g.phase === 'Trading'
              ? `No practice round is trading right now. The next one opens at ${localTime(nextRun(now, schedule))} (your time).`
              : g.empty;
          return (
            <section key={g.phase} className="group" aria-labelledby={`g-${g.phase}`}>
              <h2 id={`g-${g.phase}`} className="group-title">
                {title} <span className="count">{list.length}</span>
              </h2>
              {list.length === 0 ? (
                <div className="empty-state">
                  <p className="muted">{empty}</p>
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
                    <span>{rolling ? 'Start price' : 'Friday close'}</span>
                    <span>{g.phase === 'Settled' ? (rolling ? 'Settle price' : 'Monday open') : 'Weekend mark'}</span>
                    <span>{rolling ? 'Where the market thinks it settles' : 'Where the market thinks it opens'}</span>
                    <span>{rolling ? 'Timing (your time)' : 'Timing (New York)'}</span>
                  </div>
                  {shown.map((s) => (
                    <MarketRow
                      key={s.market.id}
                      s={s}
                      now={now}
                      phase={g.phase}
                      synthetic={oracleKind(client) !== 'pyth'}
                      practice={rolling ? { schedule } : null}
                    />
                  ))}
                </div>
              )}
              {capped && (
                <button className="link-btn" onClick={() => setShowAll(true)}>
                  Show all {list.length} settled rounds
                </button>
              )}
            </section>
          );
        })}
    </div>
  );
}

function MarketRow({
  s,
  now,
  phase,
  synthetic,
  practice,
}: {
  s: MarketSnapshot;
  now: number;
  phase: Phase;
  synthetic: boolean;
  /** Rolling sandbox round: practice wording and times in the viewer's zone. */
  practice: { schedule: RollingSchedule | undefined } | null;
}) {
  const m = s.market;
  const ref = refUsd(m);
  const shown = phase === 'Settled' ? openUsd(m) : s.impliedOpen;
  const moveBps = ((shown - ref) / ref) * 10_000;
  const toClose = closeDate(m).getTime() - now;
  const toOpen = openDate(m).getTime() - now;
  const replay = !practice && isReplay(m);
  if (practice) return <PracticeRow s={s} now={now} phase={phase} schedule={practice.schedule} />;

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

/** A rolling-sandbox round: "Practice round — settles at HH:MM (your time)", then Claim. */
function PracticeRow({ s, now, phase, schedule }: { s: MarketSnapshot; now: number; phase: Phase; schedule: RollingSchedule | undefined }) {
  const m = s.market;
  const ref = refUsd(m);
  const shown = phase === 'Settled' ? openUsd(m) : s.impliedOpen;
  const moveBps = ((shown - ref) / ref) * 10_000;
  const { priceAt, settleRun } = settleTimes(m, schedule);
  const stage = practiceStage(m, now);
  const at = localTime(priceAt);
  return (
    <a className="row" role="listitem" href={`#/market/${m.id}`}>
      <span className="row-sym">
        <strong>{m.symbol}</strong>
        <span className="muted small">
          Practice round #{m.id}
          <em className="chip chip-synth">synthetic</em>
        </span>
      </span>
      <span className="row-num" data-label="Start price">
        {usd(ref)}
      </span>
      <span className="row-num" data-label={phase === 'Settled' ? 'Settle price' : 'Weekend mark'}>
        {usd(shown)}{' '}
        <span className={moveBps > 0 ? 'up' : moveBps < 0 ? 'down' : 'muted'}>{signedPct(moveBps)}</span>
      </span>
      <span className="row-spark">
        <OddsSpark odds={s.odds} winning={phase === 'Settled' ? m.winning : undefined} />
      </span>
      <span className="row-time">
        {stage === 'trading' && (
          <>
            <span>
              Practice round — settles at <strong>{at}</strong> (your time)
            </span>
            <span className="muted small">Trading closes in {countdown(closeDate(m).getTime() - now)}</span>
          </>
        )}
        {stage === 'closed' && (
          <>
            <span>
              Settles at <strong>{at}</strong> (your time)
            </span>
            <span className="muted small">Trading closed · price fixed in {countdown(priceAt - now)}</span>
          </>
        )}
        {stage === 'settling' && (
          <>
            <span>Settling at the keeper run</span>
            <span className="muted small">
              {settleRun > now ? `on-chain in about ${countdown(settleRun - now)}` : 'due now (GitHub runs can start a few minutes late)'}
            </span>
          </>
        )}
        {stage === 'settled' && (
          <>
            <span>
              Settled {signedPct(moveBps)} · <strong className="claim-cue">Claim</strong> if you won
            </span>
            <span className="muted small">Next round opens at {localTime(nextRun(now, schedule))} (your time)</span>
          </>
        )}
        {stage === 'voided' && <span>Not settled in time: traders can take a refund</span>}
      </span>
    </a>
  );
}
