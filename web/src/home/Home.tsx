import '../styles/home.css';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useApp, useNow } from '../state';
import { Avatar } from '../components/ui/Avatar';
import { Icon } from '../components/ui/Icon';
import { PythCredit } from '../components/PythCredit';
import { displayName, siteMode } from '../copy';
import { closeDate, countdown, nyDate, openDate, phaseOf, refDate, refUsd, shortIn, usd } from '../lib/format';
import { weekendWindow } from '../lib/nytime';
import { localTime } from '../lib/rolling';
import { useMarkets } from '../lib/useMarkets';
import { useHlPrice } from '../lib/useHlPrice';
import { deploymentSymbols, symbolInfo } from '../lib/symbols';
import { forecastHistory, type Point } from '../lib/forecastHistory';
import { changeVs } from '../marks/band';
import { chanceLabel } from '../trade/words';
import { multipleText, sideQuote, type Side, type SideQuote } from '../trade/sides';
import type { MarketSnapshot } from '../lib/types';
import { pickHero } from './pick';
import { Sparkline } from './Sparkline';
import { ProofStrip } from './ProofStrip';
import { BetweenWeekends } from './BetweenWeekends';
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
  const dismissed = typeof window !== 'undefined' && window.localStorage.getItem(SAVE_KEY) === '1';
  const [hideSave, setHideSave] = useState(dismissed);

  return (
    <div className="page home">
      {hero ? (
        <Hero snap={hero} kind={kind} now={now} onPick={onPick} flash={flash?.id === hero.market.id ? flash.dir : null} sticky={!ticket} onHow={() => setHow(true)} />
      ) : markets === null ? (
        error ? (
          <div className="notice notice-error" role="alert">
            <p className="grow">Couldn&rsquo;t reach Stellar testnet. Check your connection.</p>
            <button className="btn btn-secondary btn-sm" onClick={retry}>
              Try again
            </button>
          </div>
        ) : (
          <div className="card hero hero-skel" aria-busy="true" aria-label="Loading">
            <span className="skeleton" style={{ height: 18, width: '40%' }} />
            <span className="skeleton" style={{ height: 36, width: '80%' }} />
            <span className="skeleton" style={{ height: 48, width: '50%' }} />
            <span className="skeleton" style={{ height: 56 }} />
          </div>
        )
      ) : (
        kind === 'weekend' && client.mode === 'testnet' ? <BetweenWeekends now={now} current={markets} /> : <NothingOpen kind={kind} now={now} />
      )}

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
            <p className="after-text muted">Bet placed. It shows in Portfolio.</p>
          )}
          <a className="btn-text" href={`#/market/${after.marketId}`}>
            Pick an exact range for bigger payouts ›
          </a>
        </section>
      )}

      {others.length > 0 && (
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
            {others.map((s) => (
              <MiniCard key={s.market.id} snap={s} kind={kind} now={now} onPick={onPick} />
            ))}
          </div>
        </section>
      )}

      <ProofStrip />

      <HowSheet open={how} onClose={() => setHow(false)} />
      {ticket && <QuickTicket key={`${ticket.snap.market.id}${ticket.side}`} snap={ticket.snap} side={ticket.side} resumed={ticket.resumed} onClose={() => setTicket(null)} onDone={done} />}
    </div>
  );
}

const SAVE_KEY = 'weekend-bell.save-prompt.dismissed';

/** Up/down buttons for one market: chance and what $10 pays. */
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
        {q && <span className="side-pct num">{chanceLabel(q.chance)}</span>}
      </span>
      {q && <span className="side-sub num">pays {multipleText(q.multiple)}</span>}
    </button>
  );
  return (
    <div className={`side-btns side-btns-${size}`}>
      {one(up, 'higher')}
      {one(down, 'lower')}
    </div>
  );
}

function Hero({ snap, kind, now, onPick, flash, sticky, onHow }: { snap: MarketSnapshot; kind: HeroKind; now: number; onPick: (p: Pick) => void; flash: 'up' | 'down' | null; sticky: boolean; onHow: () => void }) {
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
  const hl = useHlPrice(practice ? info.hlCoin : undefined, startMs);
  const fc = useForecastLine(snap, !(practice && info.hlCoin));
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
  // Practice symbols without a Hyperliquid coin (older synthetic rounds) show the crowd's expected price.
  const live = practice && !!info.hlCoin;
  const big = live ? hl.price : snap.impliedOpen;
  const ch = big !== null ? changeVs(ref, big) : null;
  const mins = Math.max(1, Math.ceil((endsAt - now) / 60_000));
  const headline = practice ? `${name} in ${mins} minute${mins === 1 ? '' : 's'}: higher or lower?` : mock ? `${name} is closed. Call the open.` : 'Stocks are closed. Call Monday’s open.';
  const sub = practice
    ? ww.inWeekend
      ? 'Practice free now, on prices that trade around the clock.'
      : `Practice free now. Real weekend markets open ${etShort(ww.fridayClose)}.`
    : 'Every trade moves a live price that lending apps on Stellar use.';
  const points: Point[] = live ? hl.candles.filter((c) => c.T >= startMs - 60_000).map((c) => ({ t: c.T, v: c.c })) : fc;
  const status = practice ? (
    <>
      {live && (
        <span className="hero-live">
          <span className="live-dot" aria-hidden="true" />
          Live
        </span>
      )}
      <span>Ends {localTime(endsAt)}</span>
      <span aria-hidden="true">·</span>
      <span className="num">{trading ? `bets close in ${countdown(closesAt - now)}` : 'bets closed'}</span>
    </>
  ) : (
    <>
      <span>Market closed</span>
      <span aria-hidden="true">·</span>
      <span className="num">{mock ? 'simulated' : `opens in ${shortIn(ww.mondayBell.getTime() - now)}`}</span>
    </>
  );

  return (
    <>
      <section className="card hero" aria-labelledby="hero-h">
        <div className="hero-main">
          <p className="hero-status">
            <Avatar symbol={m.symbol} size="sm" />
            <strong>{name}</strong>
            {status}
          </p>
          <h1 id="hero-h" className="hero-title">
            {headline}
          </h1>
          <p className="hero-sub">{sub}</p>

          <div className="hero-figure">
            <p className="hero-label muted">{live ? 'Live price' : practice ? 'Crowd expects' : 'Monday open forecast'}</p>
            <p className="hero-num">
              <span className={`num${flash ? ` flash-${flash}` : ''}`}>
                {big !== null ? usd(big) : hl.down ? '–' : <span className="skeleton" style={{ display: 'inline-block', width: 140, height: 36 }} />}
              </span>
              {ch && <span className={`hero-change num ${ch.dir}`}>{ch.text}</span>}
            </p>
            <p className="hero-ref muted num">
              {practice ? 'Start price' : mock ? 'Last close' : 'Friday close'} {usd(ref)}
            </p>
          </div>

          {live && hl.down && <p className="notice notice-warn small hero-down">Hyperliquid isn&rsquo;t answering, so the live price is paused. We never invent one.</p>}

          <div ref={btnRef} className="hero-btns">
            <SideButtons snap={snap} onPick={onPick} disabled={!trading} />
          </div>
          {!mock && (
            <p className="hero-why small">
              <a href="#/developers">
                {practice ? 'Weekend markets turn these bets into a price that lending apps on Stellar read' : 'These bets make the weekend price that lending apps on Stellar read'}{' '}
                ›
              </a>
            </p>
          )}
          {!trading && <p className="muted small hero-closed">{practice ? 'Bets on this round are closed. The next round opens in a moment.' : 'Trading has closed. The result comes at the 09:30 ET open.'}</p>}

          <div className="hero-foot">
            {live ? (
              <p className="hero-honest muted small">Practice price from Hyperliquid (24/7). Not the official exchange.</p>
            ) : practice ? (
              <p className="hero-honest muted small">Practice round on made-up prices, settled by our test key.</p>
            ) : (
              <a className="hero-chip" href="#/developers">
                <Icon name="zap" size={14} />
                Live on Stellar: used by a lender ›
              </a>
            )}
            <button type="button" className="btn-text small" onClick={onHow}>
              How it works (20 s)
            </button>
          </div>
        </div>

        <div className="hero-chart">
          <Sparkline
            points={points}
            line={ref}
            label={live ? `${name} price since the round started, against the start price` : `Forecast since Friday, against Friday's close`}
          />
          <p className="hero-chart-legend muted small">
            <span className="legend-line" aria-hidden="true" /> {live ? 'Price' : 'Forecast'}
            <span className="legend-dash" aria-hidden="true" /> {practice ? 'Start' : 'Friday close'}
          </p>
          {!practice && <PythCredit what="Friday close" />}
        </div>
      </section>

      {stuck && trading && sticky && (
        <div className="sticky-sides" role="region" aria-label={`${name}: higher or lower`}>
          <span className="sticky-sides-name">
            <Avatar symbol={m.symbol} size="sm" />
            <span className="num">{big !== null ? usd(big) : name}</span>
          </span>
          <SideButtons snap={snap} onPick={onPick} size="sm" />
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
  return (
    <article className="card mini">
      <header className="mini-head">
        <Avatar symbol={m.symbol} size="sm" />
        <div className="grow">
          <h3 className="mini-title">
            <a href={`#/market/${m.id}`}>{practice ? `${name} at ${localTime(openDate(m).getTime())}` : `${name} at Monday's open`}</a>
          </h3>
          <p className="muted small">{practice ? (info.note ?? 'Practice') : `Forecast ${usd(snap.impliedOpen)}`}</p>
        </div>
        <span className={`pill ${trading ? 'pill-live' : 'pill-muted'}`}>{trading ? shortIn(closeDate(m).getTime() - now) : 'Closed'}</span>
      </header>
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
