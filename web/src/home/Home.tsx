import '../styles/home.css';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useApp, useNow } from '../state';
import { Avatar } from '../components/ui/Avatar';
import { Icon } from '../components/ui/Icon';
import { PythCredit } from '../components/PythCredit';
import { displayName, siteMode } from '../copy';
import { closeDate, nyDate, openDate, phaseOf, refDate, refUsd, shortIn, usd } from '../lib/format';
import { weekendWindow } from '../lib/nytime';
import { localTime } from '../lib/rolling';
import { useMarkets } from '../lib/useMarkets';
import { pointsSince, useHlLive } from '../lib/hlStore';
import { PriceChart } from '../components/PriceChart';
import { YourBet, useBetOn, useMarkPrice } from '../bets/YourBet';
import { deploymentSymbols, symbolInfo } from '../lib/symbols';
import { forecastHistory, type Point } from '../lib/forecastHistory';
import { changeVs } from '../marks/band';
import { chanceLabel } from '../trade/words';
import { multipleText, sideQuote, type Side, type SideQuote } from '../trade/sides';
import type { MarketSnapshot } from '../lib/types';
import { pickHero } from './pick';
import { ProofStrip } from './ProofStrip';
import { PreHero } from './PreHero';
import { MyRounds } from './MyRounds';
import { FeedPanel } from './FeedPanel';
import { TradeTicker } from './TradeTicker';
import { deploymentHref } from '../onboarding/site';
import { BetweenWeekends } from './BetweenWeekends';
import { WeekendLead } from './WeekendLead';
import { leadsWithFeed } from './feedLead';
import { HowSheet } from '../pages/About';
import { QuickTicket, type Bought } from '../trade/QuickTicket';
import { loadPick } from '../trade/quickPick';

export type HeroKind = 'practice' | 'weekend';

/** What one tap on Higher / Lower opens. */
export interface Pick {
  snap: MarketSnapshot;
  side: Side;
}

const PREFER = ['TSLA', 'US100', 'US500', 'QQQ', 'VOO'];

/** The practice symbol the pre-chain hero shows: the first one the deployment lists with a Hyperliquid coin. */
function preHeroProps(d: Parameters<typeof deploymentSymbols>[0]) {
  for (const sym of [...deploymentSymbols(d), 'TSLA']) {
    const info = symbolInfo(sym, d);
    if (info.hlCoin) return { coin: info.hlCoin, symbol: sym, name: info.name };
  }
  return {};
}

/** "Fri 4 pm ET" / "Thu 1 pm ET" for the next weekend's start. */
function etShort(d: Date): string {
  const wd = nyDate(d, { weekday: 'short' });
  const h = Number(nyDate(d, { hour: 'numeric', hour12: false })) % 24;
  const m = nyDate(d, { minute: '2-digit' }).padStart(2, '0');
  const hh = h % 12 || 12;
  return `${wd} ${hh}${m !== '00' ? `:${m}` : ''} ${h < 12 ? 'am' : 'pm'} ET`;
}

/** The forecast over time, from the market's trades (re-read every 30 s). */
function useForecastLine(snap: MarketSnapshot | null, enabled: boolean): Point[] {
  const { client, version } = useApp();
  const [pts, setPts] = useState<Point[]>([]);
  const id = snap?.market.id;
  const m = snap?.market;
  useEffect(() => {
    setPts([]);
  }, [id]);
  useEffect(() => {
    if (!enabled || !m || !client.recentTrades) return;
    let alive = true;
    const start = m.created_at ? Number(m.created_at) * 1000 : refDate(m).getTime();
    const load = () =>
      client.recentTrades!(m.id, 200).then(
        (t) => alive && setPts(forecastHistory(m, t, start, Date.now())),
        () => undefined,
      );
    void load();
    const t = setInterval(load, 30_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, id, enabled, version, m?.shares.join(',')]);
  return pts;
}

export function HomePage() {
  const { client, connectWith, wallet } = useApp();
  const [ticket, setTicket] = useState<(Pick & { resumed?: boolean }) | null>(null);
  const [flash, setFlash] = useState<{ id: number; dir: 'up' | 'down'; n: number } | null>(null);
  const [after, setAfter] = useState<Bought | null>(null);
  const onPick = (p: Pick) => setTicket(p);
  const [how, setHow] = useState(false);
  const now = useNow(1000);
  const mode = siteMode(client);
  const kind: HeroKind = mode === 'practice' ? 'practice' : 'weekend';
  const { markets, error, retry } = useMarkets();
  const prefer = useMemo(() => [...deploymentSymbols(client.deployments), ...PREFER], [client]);
  const { hero, others } = useMemo(
    () => (markets ? pickHero(markets, now, prefer, kind === 'weekend', deploymentSymbols(client.deployments)) : { hero: null, others: [] }),
    // Re-pick every 10 s, not every second.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [markets, Math.floor(now / 10_000), prefer, kind, client],
  );

  // A pick saved before a reload or a failed step reopens its ticket (same market, still trading).
  const resumedOnce = useRef(false);
  useEffect(() => {
    if (resumedOnce.current || !markets) return;
    resumedOnce.current = true;
    const saved = loadPick();
    const s = saved && saved.contractId === client.contractId ? markets.find((x) => x.market.id === saved.marketId) : undefined;
    if (s && saved && phaseOf(s.market, Date.now()) === 'Trading') setTicket({ snap: s, side: saved.side, resumed: true });
  }, [markets, client.contractId]);

  const done = (b: Bought) => {
    setTicket(null);
    setFlash({ id: b.marketId, dir: b.moved >= 0 ? 'up' : 'down', n: Date.now() });
    setAfter(b);
  };
  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(null), 1400);
    return () => clearTimeout(t);
  }, [flash]);
  // The weekend price feed leads every day; the practice game is the second card. ?weekend=0 hides the lead.
  const lead = typeof window !== 'undefined' && leadsWithFeed(window.location.search, window.location.hash);
  const dismissed = typeof window !== 'undefined' && window.localStorage.getItem(SAVE_KEY) === '1';
  const [hideSave, setHideSave] = useState(dismissed);

  return (
    <div className="page home">
      <MyRounds />
      {lead && <WeekendLead now={now} />}
      <div id="practice" className="home-practice">
      {hero ? (
        <Hero snap={hero} kind={kind} now={now} onPick={onPick} flash={flash?.id === hero.market.id ? flash.dir : null} sticky={!ticket} onHow={() => setHow(true)} second={lead} />
      ) : markets === null ? (
        error ? (
          <div className="notice notice-error" role="alert">
            <p className="grow">Couldn&rsquo;t reach Stellar testnet. Check your connection.</p>
            <button className="btn btn-secondary btn-sm" onClick={retry}>
              Try again
            </button>
          </div>
        ) : kind === 'practice' && client.mode === 'testnet' ? (
          <PreHero {...preHeroProps(client.deployments)} />
        ) : (
          <div className="card hero hero-skel" aria-busy="true" aria-label="Loading">
            <span className="skeleton" style={{ height: 18, width: '40%' }} />
            <span className="skeleton" style={{ height: 36, width: '80%' }} />
            <span className="skeleton" style={{ height: 48, width: '50%' }} />
            <span className="skeleton" style={{ height: 56 }} />
          </div>
        )
      ) : (
        kind === 'weekend' && client.mode === 'testnet' ? <BetweenWeekends now={now} current={markets} compact={lead} /> : <NothingOpen kind={kind} now={now} />
      )}
      </div>

      {after && (
        <section className="card after" aria-label="Next steps">
          {client.mode === 'testnet' && wallet?.kind === 'burner' && !hideSave ? (
            <>
              <p className="after-text">
                <strong>Keep your bets on any device?</strong>{' '}
                <span className="muted">This bet sits in a test wallet saved in this browser. A passkey account works anywhere.</span>
              </p>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => void connectWith('passkey')}>
                Save with passkey
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  window.localStorage.setItem(SAVE_KEY, '1');
                  setHideSave(true);
                }}
              >
                Not now
              </button>
            </>
          ) : (
            <p className="after-text muted">Trade placed. It shows in Portfolio.</p>
          )}
          <a className="btn-text" href={`#/market/${after.marketId}`}>
            Pick an exact range ›
          </a>
        </section>
      )}

      {markets && <TradeTicker />}

      <div className={`home-row${others.filter((s) => phaseOf(s.market, now) === 'Trading').length && !lead ? '' : ' home-row-solo'}`}>
        {others.filter((s) => phaseOf(s.market, now) === 'Trading').length > 0 && (
        <section className="home-more" aria-labelledby="more-h">
          <div className="home-more-head">
            <h2 id="more-h" className="section-title">
              {kind === 'practice' ? 'More rounds' : 'More stocks'}
            </h2>
            <a className="btn-text" href="#/markets">
              All markets ›
            </a>
          </div>
          <div className="home-more-grid">
            {others.filter((s) => phaseOf(s.market, now) === 'Trading').map((s) => (
              <MiniCard key={s.market.id} snap={s} kind={kind} now={now} onPick={onPick} />
            ))}
          </div>
        </section>
      )}

        {client.mode === 'testnet' && !lead && <FeedPanel />}
      </div>

      {markets && <ProofStrip />}

      <HowSheet open={how} onClose={() => setHow(false)} />
      {ticket && <QuickTicket key={`${ticket.snap.market.id}${ticket.side}`} snap={ticket.snap} side={ticket.side} resumed={ticket.resumed} onClose={() => setTicket(null)} onDone={done} />}
    </div>
  );
}

const SAVE_KEY = 'weekend-bell.save-prompt.dismissed';

/** Up/down buttons for one market. Chance and payout live in the ticket they open, not on Home. */
export function SideButtons({ snap, onPick, disabled, size = 'lg' }: { snap: MarketSnapshot; onPick: (p: Pick) => void; disabled?: boolean; size?: 'lg' | 'sm' }) {
  const up = sideQuote(snap, 'higher', 10);
  const down = sideQuote(snap, 'lower', 10);
  const one = (q: SideQuote | null, side: Side) => (
    <button
      type="button"
      className={`side-btn side-${side === 'higher' ? 'up' : 'down'} side-${size}`}
      disabled={disabled || !q}
      onClick={() => onPick({ snap, side })}
      aria-label={q ? `${side === 'higher' ? 'Higher' : 'Lower'}: ${chanceLabel(q.chance)} chance, pays ${multipleText(q.multiple)}` : undefined}
    >
      <span className="side-main">
        <Icon name={side === 'higher' ? 'arrowUp' : 'arrowDown'} size={size === 'lg' ? 18 : 14} />
        {side === 'higher' ? 'Higher' : 'Lower'}
      </span>
      {size === 'lg' && <span className="side-sub">{side === 'higher' ? 'moves the forecast up' : 'moves the forecast down'}</span>}
    </button>
  );
  return (
    <div className={`side-btns side-btns-${size}`}>
      {one(up, 'higher')}
      {one(down, 'lower')}
    </div>
  );
}

/** "28:52" / "1:04:10": the one countdown on the hero. */
function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

function Hero({ snap, kind, now, onPick, flash, sticky, onHow, second }: { snap: MarketSnapshot; kind: HeroKind; now: number; onPick: (p: Pick) => void; flash: 'up' | 'down' | null; sticky: boolean; onHow: () => void; second?: boolean }) {
  const { client } = useApp();
  const m = snap.market;
  const name = displayName(m.symbol);
  const info = symbolInfo(m.symbol, client.deployments);
  const practice = kind === 'practice';
  const mock = client.mode === 'mock';
  const ref = refUsd(m);
  const trading = phaseOf(m, now) === 'Trading';
  const endsAt = openDate(m).getTime();
  const closesAt = closeDate(m).getTime();
  const startMs = m.created_at ? Number(m.created_at) * 1000 : refDate(m).getTime();
  const live = practice && !!info.hlCoin;
  const hl = useHlLive(live ? info.hlCoin : undefined);
  const fc = useForecastLine(snap, !live);
  const bet = useBetOn(m.id);
  const mark = useMarkPrice(snap);
  const btnRef = useRef<HTMLDivElement>(null);
  const [stuck, setStuck] = useState(false);

  // Sticky Higher / Lower bar once the hero's buttons scroll away.
  useEffect(() => {
    const el = btnRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([e]) => setStuck(!e.isIntersecting && e.boundingClientRect.top < 0), { threshold: 0 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const ww = weekendWindow(new Date(now));
  // Practice symbols without a Hyperliquid coin (older synthetic rounds) show the market forecast.
  const paused = live && hl.down;
  const big = live ? hl.price : snap.impliedOpen;
  const ch = big !== null ? changeVs(ref, big) : null;
  const at = localTime(endsAt);
  const mins = Math.round((endsAt - startMs) / 60_000);
  const headline = practice
    ? `Practice: move a ${mins >= 5 && mins <= 180 ? `${mins}-minute` : 'short'} forecast`
    : mock
      ? `${name} is closed. Move the forecast for the open.`
      : `Move ${name}’s forecast for Monday’s open`;
  const question = practice ? `${name} at ${at}: higher or lower than ${usd(ref)}?` : mock ? null : `Higher or lower than Friday’s ${usd(ref)}?`;
  const sub = practice
    ? ww.inWeekend
      ? 'Free test money, on prices that trade around the clock.'
      : `Free test money, open 24/7. Real weekend markets open ${etShort(ww.fridayClose)}.`
    : 'Every trade moves the weekend price that lending apps on Stellar read.';
  const H = second ? 'h2' : 'h1';
  // Ten minutes of run-up, so the chart is never empty when a round starts.
  const chartFrom = startMs - 10 * 60_000;
  const points: Point[] = live ? pointsSince(hl.candles, chartFrom) : fc;
  const left = closesAt - now;
  const urgent = trading && left <= 120_000;
  const badge = paused ? (
    <span className="badge badge-warn">Paused</span>
  ) : !trading ? (
    <span className="badge badge-muted">Closed</span>
  ) : live ? (
    <span className="badge badge-live">
      <span className="live-dot" aria-hidden="true" />
      Live
    </span>
  ) : (
    <span className="badge badge-muted">{mock ? 'Simulated' : 'Weekend'}</span>
  );
  const singleSide = bet && bet.legs.length === 1 && bet.legs[0].kind !== 'range' ? bet.legs[0].kind : null;

  return (
    <>
      <section className="card hero" aria-labelledby="hero-h">
        <div className="hero-main">
          <div className="hero-status">
            <Avatar symbol={m.symbol} size="sm" />
            <strong>{name}</strong>
            {badge}
            <span className={`clock-chip num${urgent ? ' clock-urgent' : ''}`} aria-live="off">
              <Icon name="clock" size={14} />
              {trading ? (
                <>
                  Closes in <b>{practice ? clock(left) : shortIn(left)}</b>
                </>
              ) : (
                <>
                  Result in <b>{practice ? clock(endsAt - now) : shortIn(endsAt - now)}</b>
                </>
              )}
            </span>
            <span className="muted hero-result-at">{practice ? `Result ${at}` : mock ? '' : `Result ${etShort(openDate(m))}`}</span>
          </div>
          <H id="hero-h" className={`hero-title${second ? ' hero-title-2' : ''}`}>
            {headline}
          </H>
          {question && <p className="hero-q">{question}</p>}
          <p className="hero-sub">
            {sub}
            {practice && ww.inWeekend && client.mode === 'testnet' && (
              <>
                {' '}
                <a href={deploymentHref('main')}>The weekend market is open ›</a>
              </>
            )}
          </p>

          <div className="hero-figure">
            <p className="hero-label muted">{live ? 'Live price' : practice ? 'Forecast' : 'Monday open forecast'}</p>
            <p className="hero-num">
              <span className={`num${flash ? ` flash-${flash}` : ''}`}>
                {big !== null ? usd(big) : paused ? '–' : <span className="skeleton" style={{ display: 'inline-block', width: 140, height: 36 }} />}
              </span>
              {ch && <span className={`hero-change num ${ch.dir}`}>{ch.text}</span>}
            </p>
            <p className="hero-ref muted num">
              {practice ? 'Start price' : mock ? 'Last close' : 'Friday close'} {usd(ref)}
            </p>
          </div>

          {paused && <p className="notice notice-warn small hero-down">Hyperliquid isn&rsquo;t answering, so this round is paused. We never invent a price.</p>}

          {bet && (
            <div className="hero-bet">
              <YourBet bet={bet} mark={mark} practice={practice} closed={!trading} />
            </div>
          )}

          <div ref={btnRef} className="hero-btns">
            <SideButtons snap={snap} onPick={onPick} disabled={!trading || paused} />
          </div>
          {!trading && <p className="muted small hero-closed">{practice ? 'Trading on this round has closed. The next round opens in a moment.' : 'Trading has closed. The result comes at the 09:30 ET open.'}</p>}

          <div className="hero-foot">
            {!mock && !second && (
              <a className="hero-chip" href="#/developers">
                <Icon name="zap" size={14} />
                <span>{practice ? 'Weekend bets set a price lending apps read' : 'Live on Stellar: lending apps read this price'}&nbsp;›</span>
              </a>
            )}
            <button type="button" className="btn-text small" onClick={onHow}>
              How it works (20 s)
            </button>
          </div>
          {live ? (
            <p className="hero-honest muted small">Practice price from Hyperliquid (24/7), not the official exchange.</p>
          ) : practice ? (
            <p className="hero-honest muted small">Practice round, settled by our test key.</p>
          ) : null}
        </div>

        <div className="hero-chart">
          <PriceChart
            points={points}
            line={ref}
            lineLabel={singleSide ? `Your line (${singleSide === 'higher' ? 'Higher' : 'Lower'})` : practice ? 'Start' : 'Friday close'}
            from={live ? chartFrom : undefined}
            to={live ? endsAt : undefined}
            markers={live ? [{ at: startMs, label: 'Opened' }, ...(closesAt > startMs ? [{ at: closesAt, label: 'Closes' }] : [])] : []}
            label={live ? `${name} price since the round started, against the start price` : `Forecast since Friday, against Friday's close`}
          />
          {!practice && <PythCredit what="Friday close" />}
        </div>
      </section>

      {stuck && trading && sticky && (
        <div className="sticky-sides" role="region" aria-label={`${name}: higher or lower`}>
          <span className="sticky-sides-name">
            <Avatar symbol={m.symbol} size="sm" />
            <span className="num">{big !== null ? usd(big) : name}</span>
          </span>
          <SideButtons snap={snap} onPick={onPick} size="sm" disabled={paused} />
        </div>
      )}
    </>
  );
}

function MiniCard({ snap, kind, now, onPick }: { snap: MarketSnapshot; kind: HeroKind; now: number; onPick: (p: Pick) => void }) {
  const { client } = useApp();
  const m = snap.market;
  const name = displayName(m.symbol);
  const info = symbolInfo(m.symbol, client.deployments);
  const trading = phaseOf(m, now) === 'Trading';
  const practice = kind === 'practice';
  const bet = useBetOn(m.id);
  const mark = useMarkPrice(snap);
  return (
    <article className="card mini">
      <header className="mini-head">
        <Avatar symbol={m.symbol} size="sm" />
        <div className="grow">
          <h3 className="mini-title">
            <a href={`#/market/${m.id}`}>{practice ? `${name} at ${localTime(openDate(m).getTime())}` : `${name} at Monday's open`}</a>
          </h3>
          <p className="muted small num">{practice ? `Start ${usd(refUsd(m))}${info.note ? ` · ${info.note}` : ''}` : `Forecast ${usd(snap.impliedOpen)}`}</p>
        </div>
        <span className="clock-chip clock-sm num">{shortIn(closeDate(m).getTime() - now)}</span>
      </header>
      {bet && <YourBet bet={bet} mark={mark} practice={practice} compact />}
      <SideButtons snap={snap} onPick={onPick} size="sm" disabled={!trading} />
    </article>
  );
}

/** Practice (or the offline demo) with nothing open: rounds restart in a moment. */
function NothingOpen({ kind, now }: { kind: HeroKind; now: number }) {
  const ww = weekendWindow(new Date(now));
  return (
    <section className="card hero hero-calm" aria-labelledby="calm-h">
      <div className="hero-main">
        <h1 id="calm-h" className="hero-title">
          {kind === 'practice' ? 'The next round starts in a moment.' : 'No weekend market is open right now.'}
        </h1>
        <p className="hero-sub">
          {kind === 'practice' ? 'Rounds run back to back, all day.' : `Weekend markets open ${etShort(ww.fridayClose)}.`}
        </p>
      </div>
    </section>
  );
}
