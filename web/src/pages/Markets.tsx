import { useCallback, useEffect, useRef, useState } from 'react';
import { isRolling, localTime } from '../lib/rolling';
import { useApp, useNow } from '../state';
import { PythCredit } from '../components/PythCredit';
import { LiveBotsNote } from '../components/BotLabel';
import { oracleKind } from '../lib/oracle';
import { shortIn, bucketRanges, closeDate, nyStamp, openDate, openUsd, phaseOf, signedPct, toUsdc, usd } from '../lib/format';
import { weekendWindow } from '../lib/nytime';
import { isNoticeablyStale } from '../lib/snapshots';
import { displayName, isPracticeSymbol, siteMode, type SiteMode } from '../copy';
import { useBets } from '../bets/BetsProvider';
import { nextRoundAt, type Schedule } from '../trade/schedule';
import { presetBuckets } from '../trade/presets';
import { deploymentHref } from '../onboarding/site';
import { Avatar } from '../components/ui/Avatar';
import { Icon } from '../components/ui/Icon';
import { VerifiedBadge } from '../marks/Verified';
import type { MarketSnapshot, Phase } from '../lib/types';
import type { Bet } from '../bets/aggregate';

type Filter = 'all' | 'open' | 'soon' | 'settled';
const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'open', label: 'Open' },
  { id: 'soon', label: 'Closing soon' },
  { id: 'settled', label: 'Settled' },
];
const SOON_MS = 60 * 60_000;
const SETTLED_SHOWN = 8;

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

const PHASE_ORDER: Record<Phase, number> = { Trading: 0, Closed: 1, Settled: 2, Voided: 3 };

export function MarketsPage() {
  const { client } = useApp();
  const now = useNow(1000);
  const mode = siteMode(client);
  const rolling = isRolling(client.deployments);
  const schedule = client.deployments?.schedule as Schedule | undefined;
  const { markets, error, retry } = useMarkets();
  const [filter, setFilter] = useState<Filter>('all');
  const [showAll, setShowAll] = useState(false);
  const [howOpen, setHowOpen] = useState(false);
  const { here: bets } = useBets();
  const byId = new Map<number, Bet>(bets.map((b) => [b.marketId, b]));

  const list = (markets ?? [])
    .map((s) => ({ s, phase: phaseOf(s.market, now) }))
    .sort(
      (a, b) =>
        PHASE_ORDER[a.phase] - PHASE_ORDER[b.phase] ||
        (a.phase === 'Trading' || a.phase === 'Closed'
          ? Number(a.s.market.close_ts - b.s.market.close_ts)
          : Number(b.s.market.open_ts_us - a.s.market.open_ts_us)),
    );
  const done = (p: Phase) => p === 'Settled' || p === 'Voided';
  const counts: Record<Filter, number> = {
    all: list.length,
    open: list.filter((x) => x.phase === 'Trading').length,
    soon: list.filter((x) => x.phase === 'Trading' && closeDate(x.s.market).getTime() - now < SOON_MS).length,
    settled: list.filter((x) => done(x.phase)).length,
  };
  const filtered = list.filter((x) =>
    filter === 'all'
      ? true
      : filter === 'open'
        ? x.phase === 'Trading'
        : filter === 'soon'
          ? x.phase === 'Trading' && closeDate(x.s.market).getTime() - now < SOON_MS
          : done(x.phase),
  );
  // Settled history can run long (practice rounds every 30 min): cap it unless asked.
  let settledSeen = 0;
  const shown = showAll ? filtered : filtered.filter((x) => !done(x.phase) || ++settledSeen <= SETTLED_SHOWN);
  const hidden = filtered.length - shown.length;
  const active = shown.filter((x) => !done(x.phase));
  const past = shown.filter((x) => done(x.phase));
  const nothingOpen = markets !== null && counts.open === 0;

  return (
    <div className="page markets">
      <header className="page-head">
        <div>
          <h1 className="page-title">Markets</h1>
          <p className="page-sub">
            {mode === 'practice'
              ? 'Short rounds on live Hyperliquid prices, all week. Higher or lower, or pick an exact range.'
              : mode === 'live'
                ? 'Where will each stock open after the weekend? Settles on the official open.'
                : 'Invented stocks, simulated in this browser.'}
          </p>
        </div>
        <div className="row">
          <ModeSwitch />
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setHowOpen(true)}>
            <Icon name="info" size={16} />
            How it works
          </button>
        </div>
      </header>

      {nothingOpen && <NextOpen mode={mode} rolling={rolling} schedule={schedule} now={now} />}

      <div className="tabs" role="tablist" aria-label="Filter markets">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            role="tab"
            className="tab"
            aria-selected={filter === f.id}
            onClick={() => {
              setFilter(f.id);
              setShowAll(false);
            }}
          >
            {f.label}
            {markets && <span className="tab-count">{counts[f.id]}</span>}
          </button>
        ))}
      </div>

      {error && !markets && (
        <div className="notice notice-error" role="alert">
          <p className="grow">Couldn&rsquo;t load markets. Check your connection.</p>
          <button className="btn btn-secondary btn-sm" onClick={retry}>
            Try again
          </button>
        </div>
      )}
      {markets && isNoticeablyStale(markets, now) && (
        <p className="muted small" role="status">
          Some figures are over a minute old. Retrying.
        </p>
      )}

      {!markets && !error && (
        <div className="market-grid" aria-busy="true" aria-label="Loading markets">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="card market-card">
              <div className="row">
                <span className="skeleton" style={{ width: 36, height: 36, borderRadius: '50%' }} />
                <span className="skeleton grow" style={{ height: 16 }} />
              </div>
              <span className="skeleton" style={{ height: 14, width: '70%' }} />
              <span className="skeleton" style={{ height: 14, width: '55%' }} />
              <span className="skeleton" style={{ height: 40 }} />
            </div>
          ))}
        </div>
      )}

      {markets && active.length > 0 && (
        <div className="market-grid">
          {active.map(({ s, phase }) => (
            <MarketCard key={s.market.id} s={s} phase={phase} now={now} mode={mode} bet={byId.get(s.market.id)} />
          ))}
        </div>
      )}
      {markets && past.length > 0 && (
        <section className="markets-settled" aria-labelledby="settled-h">
          {filter !== 'settled' && (
            <h3 id="settled-h" className="section-title">
              Settled
            </h3>
          )}
          <div className="market-grid market-grid-compact" aria-label={filter === 'settled' ? 'Settled markets' : undefined}>
            {past.map(({ s, phase }) => (
              <SettledCard key={s.market.id} s={s} phase={phase} mode={mode} bet={byId.get(s.market.id)} />
            ))}
          </div>
        </section>
      )}
      {markets && shown.length === 0 && !nothingOpen && (
        <div className="empty">
          <p className="empty-title">Nothing here</p>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setFilter('all')}>
            Show all markets
          </button>
        </div>
      )}
      {hidden > 0 && (
        <button type="button" className="btn btn-secondary market-more" onClick={() => setShowAll(true)}>
          Show {hidden} more settled
        </button>
      )}

      <div className="markets-foot">
        {client.mode === 'testnet' && oracleKind(client) === 'pyth' && <LiveBotsNote />}
        {markets && markets.length > 0 && <PythCredit what="Prices" />}
      </div>

      <HowItWorks open={howOpen} onClose={() => setHowOpen(false)} mode={mode} />
    </div>
  );
}

/**
 * The Up (or Down) quick pick: the same ranges the market page selects. When the market has no 0% edge,
 * the range around the start belongs to neither side, so the two chances don't add to 100%. That's why the
 * buttons carry no %: the chance and what it covers are in the tooltip.
 */
function side(s: MarketSnapshot, id: 'higher' | 'lower', verb: string): { hint: string } {
  const p = presetBuckets(s.market.edges_bps, id);
  const chance = p.buckets.reduce((a, k) => a + (s.odds[k] ?? 0), 0);
  const e = s.market.edges_bps;
  const k = id === 'higher' ? p.buckets[0] - 1 : p.buckets[p.buckets.length - 1];
  const edge = e[k] ?? 0;
  const where = edge === 0 ? (id === 'higher' ? 'at or above the start' : 'below the start') : `${id === 'higher' ? 'above' : 'below'} ${signedPct(edge, edge % 100 === 0 ? 0 : 1)}`;
  return { hint: `${pct0(chance)} chance it ${verb} ${where}` };
}

const pct0 = (p: number) => `${Math.round(p * 100)}%`;

function MarketCard({ s, phase, now, mode, bet }: { s: MarketSnapshot; phase: Phase; now: number; mode: SiteMode; bet?: Bet }) {
  const m = s.market;
  const name = displayName(m.symbol);
  const practice = isPracticeSymbol(m.symbol);
  const weekendish = mode !== 'practice';
  const title = weekendish ? `${name} at Monday's open` : `${name} at ${localTime(openDate(m).getTime())}`;
  const href = `#/market/${m.id}`;
  const ranges = bucketRanges(m);
  const top = s.odds
    .map((p, k) => ({ p, k }))
    .sort((a, b) => b.p - a.p)
    .slice(0, 2);
  const left = closeDate(m).getTime() - now;
  const verb = weekendish ? 'opens' : 'ends';
  const up = side(s, 'higher', verb);
  const down = side(s, 'lower', verb);
  const inBets = Math.max(0, toUsdc(m.collateral - m.deposit));

  const pill =
    phase === 'Trading' ? (
      <span className={`pill ${left < SOON_MS ? 'pill-brand' : 'pill-muted'}`}>
        <Icon name="clock" size={12} />
        Closes in {shortIn(left)}
      </span>
    ) : phase === 'Closed' ? (
      <span className="pill pill-muted">Awaiting price</span>
    ) : null;

  return (
    <article className="card market-card" data-phase={phase.toLowerCase()}>
      <header className="market-card-head">
        <Avatar symbol={m.symbol} />
        <div className="grow">
          <h2 className="market-card-title">
            <a className="stretched" href={href}>
              {title}
            </a>
          </h2>
          <div className="market-card-meta">
            {pill}
            {practice && <span className="pill pill-practice">{mode === 'mock' ? 'Demo' : 'Practice'}</span>}
          </div>
        </div>
      </header>

      <>
          <ul className="market-card-odds" aria-label="Most likely ranges">
            {top.map(({ p, k }) => (
              <li key={k}>
                <span className="num">{ranges[k]?.priceLabel}</span>
                <span className="num market-card-pct">{pct0(p)}</span>
              </li>
            ))}
          </ul>
          {phase === 'Trading' ? (
            <div className="market-card-actions">
              <a className="btn btn-up-outline" href={`${href}?pick=up`} title={up.hint} aria-label={`Up on ${name}. ${up.hint}`}>
                <Icon name="arrowUp" size={16} />
                Up
              </a>
              <a className="btn btn-down-outline" href={`${href}?pick=down`} title={down.hint} aria-label={`Down on ${name}. ${down.hint}`}>
                <Icon name="arrowDown" size={16} />
                Down
              </a>
            </div>
          ) : (
            <div className="market-card-actions">
              <a className="btn btn-secondary btn-block" href={href}>
                View market
              </a>
            </div>
          )}
      </>

      <footer className="market-card-foot">
        <span className="num">{usd(inBets, 0)} in bets</span>
        {bet && (
          <span className="market-card-mine">
            <span aria-hidden="true" className="dot" />
            You have a bet
          </span>
        )}
      </footer>
    </article>
  );
}

/** A settled (or called-off) market: the result in one line, your Won/Lost tag, and the winning range. */
function SettledCard({ s, phase, mode, bet }: { s: MarketSnapshot; phase: Phase; mode: SiteMode; bet?: Bet }) {
  const m = s.market;
  const name = displayName(m.symbol);
  const weekendish = mode !== 'practice';
  const title = weekendish ? `${name} at Monday's open` : `${name} at ${localTime(openDate(m).getTime())}`;
  const voided = phase === 'Voided';
  const range = voided ? null : bucketRanges(m)[m.winning]?.priceLabel;
  const tag =
    bet?.state === 'won' ? (
      <span className="tag-won">Won</span>
    ) : bet?.state === 'lost' ? (
      <span className="tag-lost">Lost</span>
    ) : bet?.state === 'refund' ? (
      <span className="tag-won">Refund</span>
    ) : null;
  return (
    <article className="card market-card market-card-done" data-phase={phase.toLowerCase()}>
      <header className="market-card-head">
        <Avatar symbol={m.symbol} size="sm" />
        <h2 className="market-card-title grow">
          <a className="stretched" href={`#/market/${m.id}`}>
            {title}
          </a>
        </h2>
        {tag}
      </header>
      {voided ? (
        <p className="muted small">Called off. Everyone refunded.</p>
      ) : (
        <p className="market-card-line">
          <span className="muted">{weekendish ? 'Opened at' : 'Ended at'}</span> <span className="num market-card-big">{usd(openUsd(m))}</span>
          {range && <span className="muted small num market-card-range">Winning range {range}</span>}
        </p>
      )}
      {phase === 'Settled' && (
        <div className="market-card-verified">
          <VerifiedBadge market={m} compact />
        </div>
      )}
    </article>
  );
}

/** Practice rounds | Weekend markets: the only mode switch, quiet, on this page. The clock picks the default. */
function ModeSwitch() {
  const { client, available, deployment } = useApp();
  if (client.mode !== 'testnet' || deployment === 'demo' || !available.includes('sandbox') || !available.includes('main')) return null;
  return (
    <nav className="segmented" aria-label="Which markets">
      <a className="seg" href={deploymentHref('sandbox').replace('#/', '#/markets')} aria-current={deployment === 'sandbox' ? 'page' : undefined}>
        Practice rounds
      </a>
      <a className="seg" href={deploymentHref('main').replace('#/', '#/markets')} aria-current={deployment === 'main' ? 'page' : undefined}>
        Weekend markets
      </a>
    </nav>
  );
}

/** Shown above the grid when nothing can be bought: when the next market opens, and a way to try practice. */
function NextOpen({ mode, rolling, schedule, now }: { mode: SiteMode; rolling: boolean; schedule: Schedule | undefined; now: number }) {
  const { client, available } = useApp();
  const at = rolling ? nextRoundAt(now, schedule) : weekendWindow(new Date(now)).fridayClose.getTime();
  const when = rolling ? `${localTime(at)}` : nyStamp(new Date(at), false);
  return (
    <section className="card card-lg next-open" aria-labelledby="next-h">
      <div className="next-open-icon">
        <Icon name="clock" size={22} />
      </div>
      <div className="grow">
        <h2 id="next-h" className="section-title">
          {rolling ? `Next market opens at ${when}` : `Next live markets open ${when}`}
        </h2>
        <p className="muted">
          In <span className="num">{shortIn(at - now)}</span>
          {mode === 'live' ? '. Practice markets run all week with fake prices.' : '.'}
        </p>
      </div>
      {mode === 'live' && client.mode === 'testnet' && available.includes('sandbox') && (
        <a className="btn btn-primary" href={deploymentHref('sandbox')}>
          Try practice
        </a>
      )}
    </section>
  );
}

function HowItWorks({ open, onClose, mode }: { open: boolean; onClose: () => void; mode: SiteMode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  const steps: { icon: 'target' | 'shield' | 'coins'; title: string; text: string }[] = [
    { icon: 'target', title: 'Pick a price range', text: mode === 'practice' ? 'Where will the stock be when the market ends?' : 'Where will the stock open on Monday?' },
    { icon: 'shield', title: 'Pay up front', text: 'What you pay is the most you can lose.' },
    { icon: 'coins', title: 'Collect if you’re right', text: 'Each winning share pays $1.' },
  ];
  return (
    <dialog ref={ref} className="modal" aria-labelledby="how-h" onClose={onClose} onClick={(e) => e.target === ref.current && onClose()}>
      <div className="modal-head">
        <h2 id="how-h" className="modal-title">
          How it works
        </h2>
        <button type="button" className="modal-close" aria-label="Close" onClick={onClose}>
          <Icon name="x" size={18} />
        </button>
      </div>
      <ol className="how-steps">
        {steps.map((s, i) => (
          <li key={s.title}>
            <span className="how-icon">
              <Icon name={s.icon} size={18} />
            </span>
            <div>
              <p className="how-title">
                {i + 1}. {s.title}
              </p>
              <p className="muted">{s.text}</p>
            </div>
          </li>
        ))}
      </ol>
      <div className="modal-foot">
        <a className="btn btn-ghost" href="#/about" onClick={onClose}>
          Learn more
        </a>
        <button type="button" className="btn btn-primary" onClick={onClose}>
          Got it
        </button>
      </div>
    </dialog>
  );
}
