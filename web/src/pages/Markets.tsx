import { useCallback, useEffect, useState } from 'react';
import { ROLLING_SETTLED_SHOWN, isRolling, localTime } from '../lib/rolling';
import { useApp, useNow } from '../state';
import { MarketCurve } from '../components/MarketCurve';
import { PythCredit } from '../components/PythCredit';
import { LiveBotsNote } from '../components/BotLabel';
import { oracleKind } from '../lib/oracle';
import { closeDate, countdown, nyStamp, openDate, openUsd, phaseOf, refUsd, usd, weekendLabel } from '../lib/format';
import { weekendWindow } from '../lib/nytime';
import { isNoticeablyStale } from '../lib/snapshots';
import { copyFor, displayName, marketMode, siteMode, type SiteMode } from '../copy';
import { useBets } from '../bets/BetsProvider';
import { cadence, nextRoundAt, roundTimes, type Schedule } from '../trade/schedule';
import { deploymentHref } from '../onboarding/site';
import { Change } from '../components/Change';
import type { MarketSnapshot, Phase } from '../lib/types';
import type { Bet } from '../bets/aggregate';

const GROUPS: { phase: Phase; title: Record<'practice' | 'weekend', string> }[] = [
  { phase: 'Trading', title: { practice: 'Open now', weekend: 'Open now' } },
  { phase: 'Closed', title: { practice: 'Waiting for the price', weekend: 'Waiting for the Monday bell' } },
  { phase: 'Settled', title: { practice: 'Settled', weekend: 'Settled' } },
  { phase: 'Voided', title: { practice: 'Called off and refunded', weekend: 'Called off and refunded' } },
];

/** "in 4 min", "in 2 h 10 min", "in 3 days". */
export function inWords(ms: number): string {
  const min = Math.max(0, Math.round(ms / 60_000));
  if (min < 1) return 'in under a minute';
  if (min < 60) return `in ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 48) return `in ${h} h${min % 60 ? ` ${min % 60} min` : ''}`;
  return `in ${Math.round(h / 24)} days`;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function useMarkets() {
  const { client, version } = useApp();
  const [markets, setMarkets] = useState<MarketSnapshot[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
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
  }, [client, version, tries]);
  return { markets, error, retry: useCallback(() => setTries((n) => n + 1), []) };
}

/** The busiest round that is trading: most money in the pool, then the soonest to close. */
function busiest(list: MarketSnapshot[]): MarketSnapshot | null {
  return [...list].sort((a, b) => Number(b.market.collateral - a.market.collateral) || Number(a.market.close_ts - b.market.close_ts))[0] ?? null;
}

export function MarketsPage() {
  const { client, address, connect, connecting } = useApp();
  const now = useNow(1000);
  const mode = siteMode(client);
  const rolling = isRolling(client.deployments);
  const schedule = client.deployments?.schedule as Schedule | undefined;
  const { markets, error, retry } = useMarkets();
  const [showAll, setShowAll] = useState(false);
  const { here: bets } = useBets();
  const byId = new Map<number, Bet>(bets.map((b) => [b.marketId, b]));

  const trading = (markets ?? []).filter((m) => phaseOf(m.market, now) === 'Trading').sort((a, b) => Number(a.market.close_ts - b.market.close_ts));
  const hero = busiest(trading);
  const w = weekendWindow(new Date(now));

  return (
    <div className="page home">
      <header className="page-head home-head">
        <div className="home-pitch">
          <h1 className="question">Stocks stop trading on Friday. The news doesn&rsquo;t.</h1>
          <p className="page-dek">
            {mode === 'live'
              ? 'Bet on where a stock opens on Monday. You pay up front, you can’t lose more than that, and Pyth’s signed 09:30 price decides.'
              : mode === 'practice'
                ? 'Bet on where a stock opens on Monday. You pay up front and can’t lose more than that. Here you practise on made-up prices, and a test key sets each round’s final price.'
                : 'Bet on where a stock opens on Monday. You pay up front and can’t lose more than that. This demo runs in your browser on invented prices.'}
          </p>
          {mode === 'practice' && rolling && (
            <p className="home-try">
              Try it now on a practice round. Each one lasts {cadence(schedule).roundMin} minutes, with made-up prices and test money.
            </p>
          )}
          <p className="home-actions">
            {hero ? (
              <a className="btn btn-act" href={`#/market/${hero.market.id}`}>
                Trade {displayName(hero.market.symbol)}
              </a>
            ) : !address && client.mode === 'testnet' ? (
              <button className="btn btn-act" onClick={() => void connect()} disabled={connecting}>
                Get a test account
              </button>
            ) : null}
            <a className="btn-text" href="#/about">
              How it works
            </a>
          </p>
        </div>
        {hero ? (
          <HeroCurve snap={hero} now={now} mode={mode} />
        ) : markets && trading.length === 0 ? (
          <NothingTrading mode={mode} rolling={rolling} schedule={schedule} now={now} weekendOpens={w.fridayClose.getTime()} />
        ) : null}
      </header>

      {error && !markets && (
        <div className="notice notice-error" role="alert">
          <p>
            <b>Couldn&rsquo;t load markets.</b> Check your connection and try again.
          </p>
          <button className="btn btn-calm btn-sm" onClick={retry}>
            Try again
          </button>
          <details className="details">
            <summary>What the network said</summary>
            <p className="muted small">{error}</p>
          </details>
        </div>
      )}
      {markets && isNoticeablyStale(markets, now) && (
        <p className="muted small" role="status">
          Some of these figures are over a minute old. The network is slow to answer, so the page keeps trying.
        </p>
      )}
      {!markets && !error && (
        <p className="muted loading" role="status">
          Loading markets…
        </p>
      )}


      {markets && rolling && hero && <RoundTimeline snap={hero} schedule={schedule} now={now} />}

      {markets && markets.length === 0 && new URLSearchParams(window.location.search).has('debug') && (
        <p className="notice small">No markets on this contract. The keeper opens them with npm run open-weekend or npm run replay.</p>
      )}

      {markets &&
        GROUPS.map((g) => {
          const list = markets
            .filter((m) => phaseOf(m.market, now) === g.phase)
            .sort((a, b) => (g.phase === 'Trading' ? Number(a.market.close_ts - b.market.close_ts) : Number(b.market.open_ts_us - a.market.open_ts_us)));
          if (!list.length) return null;
          const capped = g.phase === 'Settled' && !showAll && list.length > (rolling ? ROLLING_SETTLED_SHOWN : 6);
          const shown = capped ? list.slice(0, rolling ? ROLLING_SETTLED_SHOWN : 6) : list;
          const noun = rolling ? 'round' : 'market';
          return (
            <section key={g.phase} className="section" aria-labelledby={`g-${g.phase}`}>
              <header className="section-head">
                <h2 id={`g-${g.phase}`}>{g.title[rolling ? 'practice' : 'weekend']}</h2>
                <span className="section-count">{plural(list.length, noun)}</span>
              </header>
              <ul className="market-list">
                {shown.map((s) => (
                  <MarketRow key={s.market.id} s={s} now={now} schedule={rolling ? schedule : undefined} bet={byId.get(s.market.id)} />
                ))}
              </ul>
              {capped && (
                <button className="btn-text" onClick={() => setShowAll(true)}>
                  Show all {list.length} settled {noun}s
                </button>
              )}
            </section>
          );
        })}

      {markets && markets.some((x) => x.market.status === 'Settled') && (
        <p className="score-link">
          <a href="#/scoreboard">How close has the crowd been to the real open? See the scoreboard.</a>
        </p>
      )}
      {client.mode === 'testnet' && oracleKind(client) === 'pyth' && <LiveBotsNote />}
      {markets && markets.length > 0 && <PythCredit what="Friday closes and Monday opens" />}
    </div>
  );
}

function HeroCurve({ snap, now, mode }: { snap: MarketSnapshot; now: number; mode: SiteMode }) {
  const m = snap.market;
  const name = displayName(m.symbol);
  const left = closeDate(m).getTime() - now;
  return (
    <figure className="home-hero">
      <a href={`#/market/${m.id}`} className="home-hero-link" aria-label={`Open ${name}`}>
        <MarketCurve snap={snap} variant="full" label={`The crowd's odds for ${name}`} refLabel={mode === 'practice' ? 'Start price' : 'Friday close'} />
      </a>
      <figcaption>
        {name} closes {inWords(left)}. The crowd expects <span className="fig">{usd(snap.impliedOpen)}</span>
        {mode === 'practice' ? `, from a start of ${usd(refUsd(m))}.` : `, against Friday’s close of ${usd(refUsd(m))}.`}
      </figcaption>
    </figure>
  );
}

/** A strong card when nothing can be bought: when the next round opens, and what to do meanwhile. */
function NothingTrading({ mode, rolling, schedule, now, weekendOpens }: { mode: SiteMode; rolling: boolean; schedule: Schedule | undefined; now: number; weekendOpens: number }) {
  const { client, address, available } = useApp();
  const at = rolling ? nextRoundAt(now, schedule) : weekendOpens;
  const when = rolling ? `${localTime(at)} your time` : `${nyStamp(new Date(at), false)} (${localTime(at)} your time)`;
  return (
    <section className="next-round" aria-labelledby="next-h">
      <h2 id="next-h">
        {rolling ? `Nothing’s trading right now. The next round opens at ${when}` : `No real-price market is open. The next weekend opens ${when}`}, in{' '}
        <span className="fig">{countdown(at - now)}</span>.
      </h2>
      {!address && client.mode === 'testnet' && <p>Get your test account now, so you&rsquo;re ready when it opens.</p>}
      {mode === 'live' && available.includes('sandbox') && (
        <>
          <p>Meanwhile, practice rounds run all week on made-up prices, and one is always open.</p>
          <p>
            <a className={`btn ${!address && client.mode === 'testnet' ? 'btn-calm' : 'btn-act'}`} href={deploymentHref('sandbox')}>
              Try a practice round
            </a>
          </p>
        </>
      )}
    </section>
  );
}

/** The only numbered sequence in the app: buy, wait, collect, at the hero round's real times (the round the chart above shows). */
function RoundTimeline({ snap, schedule, now }: { snap: MarketSnapshot; schedule: Schedule | undefined; now: number }) {
  const t = roundTimes(snap, schedule);
  const step = now < t.closesAt ? 0 : now < t.priceAt ? 1 : 2;
  return (
    <ol className="timeline" aria-label="How a practice round goes">
      <li aria-current={step === 0 ? 'step' : undefined}>
        <span className="fig">{localTime(Number(snap.market.ref_ts_us / 1000n))}</span> Buy a range while the round is open.
      </li>
      <li aria-current={step === 1 ? 'step' : undefined}>
        <span className="fig">{localTime(t.closesAt)}</span> Trading stops. Wait for the price.
      </li>
      <li aria-current={step === 2 ? 'step' : undefined}>
        <span className="fig">{localTime(t.priceAt)}</span> The price is taken. If it lands in your range, collect.
      </li>
    </ol>
  );
}

function rowWhen(s: MarketSnapshot, now: number, schedule: Schedule | undefined): string {
  const m = s.market;
  const phase = phaseOf(m, now);
  const practice = !!schedule;
  if (phase === 'Trading') return `closes ${inWords(closeDate(m).getTime() - now)}`;
  if (phase === 'Closed') {
    if (practice) {
      const t = roundTimes(s, schedule);
      return now < t.priceAt ? `price taken at ${localTime(t.priceAt)}` : `price taken at ${localTime(t.priceAt)}, paying out shortly`;
    }
    return openDate(m).getTime() > now ? `bell ${inWords(openDate(m).getTime() - now)}` : 'bell rang, waiting for the price';
  }
  if (phase === 'Settled') return `${practice ? 'settled' : 'opened'} at ${usd(openUsd(m))}`;
  return 'called off, refunds open';
}

function MarketRow({ s, now, schedule, bet }: { s: MarketSnapshot; now: number; schedule: Schedule | undefined; bet?: Bet }) {
  const { client } = useApp();
  const m = s.market;
  const mode = marketMode(client, m);
  const c = copyFor(mode);
  const phase = phaseOf(m, now);
  const name = displayName(m.symbol);
  const shown = phase === 'Settled' ? openUsd(m) : s.impliedOpen;
  const ref = refUsd(m);
  const sub =
    mode === 'practice'
      ? `Round ${m.id}`
      : mode === 'mock'
        ? 'Simulated weekend'
        : mode === 'replay'
          ? `Replay of ${weekendLabel(m)}`
          : `Weekend after ${weekendLabel(m)}`;
  const when = rowWhen(s, now, schedule);
  const mine =
    bet?.state === 'won'
      ? `You won ${usd(bet.collect)}`
      : bet?.state === 'refund'
        ? `Refund of ${usd(bet.collect)} waiting`
        : bet?.state === 'lost'
          ? 'Your range missed'
          : bet
            ? 'You have a bet here'
            : null;
  const figLabel = phase === 'Settled' ? c.settledLabel.toLowerCase() : 'expected';
  return (
    <li className="market-item" data-phase={phase.toLowerCase()}>
      <a
        className="market-link"
        href={`#/market/${m.id}`}
        aria-label={`${name}, ${sub}. ${figLabel} ${usd(shown)}. ${when}.${mine ? ` ${mine}.` : ''}`}
      >
        <span className="market-name">
          {name} <span className="market-sub">{sub}</span>
        </span>
        <span className="market-figure fig">
          {usd(shown)} <Change from={ref} to={shown} />
        </span>
        <MarketCurve snap={s} variant="mini" label="" />
        <span className="market-when">
          {when}
          {mine && <span className={bet?.state === 'won' || bet?.state === 'refund' ? 'won' : 'market-mine'}>{mine}</span>}
        </span>
      </a>
    </li>
  );
}
