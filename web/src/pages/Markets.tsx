import { useCallback, useEffect, useRef, useState } from 'react';
import { isRolling, localTime } from '../lib/rolling';
import { useApp, useNow } from '../state';
import { PythCredit } from '../components/PythCredit';
import { LiveBotsNote } from '../components/BotLabel';
import { oracleKind } from '../lib/oracle';
import { bucketRanges, closeDate, nyStamp, openDate, openUsd, phaseOf, toUsdc, usd } from '../lib/format';
import { weekendWindow } from '../lib/nytime';
import { isNoticeablyStale } from '../lib/snapshots';
import { displayName, isPracticeSymbol, siteMode, type SiteMode } from '../copy';
import { useBets } from '../bets/BetsProvider';
import { nextRoundAt, type Schedule } from '../trade/schedule';
import { presetBuckets } from '../trade/presets';
import { deploymentHref } from '../onboarding/site';
import { Avatar } from '../components/ui/Avatar';
import { Icon } from '../components/ui/Icon';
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

/** "43m", "2h 10m", "3d 4h": compact, for pills. */
export function shortIn(ms: number): string {
  const min = Math.max(0, Math.floor(ms / 60_000));
  if (min < 1) return '<1m';
  if (min < 60) return `${min}m`;
  const h = Math.floor(min / 60);
  if (h < 48) return `${h}h${min % 60 ? ` ${min % 60}m` : ''}`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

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
  const nothingOpen = markets !== null && counts.open === 0;

  return (
    <div className="page markets">
      <header className="page-head">
        <div>
          <h1 className="page-title">Markets</h1>
          <p className="page-sub">Bet on where a stock opens next. Pay up front, can&rsquo;t lose more.</p>
        </div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setHowOpen(true)}>
          <Icon name="info" size={16} />
          How it works
        </button>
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

      {markets && shown.length > 0 && (
        <div className="market-grid">
          {shown.map(({ s, phase }) => (
            <MarketCard key={s.market.id} s={s} phase={phase} now={now} mode={mode} bet={byId.get(s.market.id)} />
          ))}
        </div>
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

/** Percent of the market's odds on the Up (or Down) side. */
function sideChance(s: MarketSnapshot, side: 'higher' | 'lower'): number {
  const p = presetBuckets(s.market.edges_bps, side);
  return p.buckets.reduce((a, k) => a + (s.odds[k] ?? 0), 0);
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
  const settled = phase === 'Settled' || phase === 'Voided';
  const up = sideChance(s, 'higher');
  const down = sideChance(s, 'lower');
  const inBets = Math.max(0, toUsdc(m.collateral - m.deposit));

  const pill =
    phase === 'Trading' ? (
      <span className={`pill ${left < SOON_MS ? 'pill-brand' : 'pill-muted'}`}>
        <Icon name="clock" size={12} />
        Closes in {shortIn(left)}
      </span>
    ) : phase === 'Closed' ? (
      <span className="pill pill-muted">Awaiting price</span>
    ) : phase === 'Settled' ? (
      <span className="pill pill-muted">Settled</span>
    ) : (
      <span className="pill pill-muted">Refunded</span>
    );

  const result = bet?.state === 'won' ? 'won' : bet?.state === 'lost' ? 'lost' : null;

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

      {settled ? (
        <div className="market-card-result">
          {phase === 'Settled' ? (
            <p>
              <span className="muted">{weekendish ? 'Opened at' : 'Ended at'}</span> <span className="num market-card-big">{usd(openUsd(m))}</span>
            </p>
          ) : (
            <p className="muted">Called off. Everyone refunded.</p>
          )}
          {result === 'won' && <span className="tag-won">Won</span>}
          {result === 'lost' && <span className="tag-lost">Lost</span>}
          {bet?.state === 'refund' && <span className="tag-won">Refund</span>}
        </div>
      ) : (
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
              <a className="btn btn-up-outline" href={`${href}?pick=up`} aria-label={`Up on ${name}, ${pct0(up)} chance`}>
                Up <span className="num">{pct0(up)}</span>
              </a>
              <a className="btn btn-down-outline" href={`${href}?pick=down`} aria-label={`Down on ${name}, ${pct0(down)} chance`}>
                Down <span className="num">{pct0(down)}</span>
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
      )}

      <footer className="market-card-foot">
        <span className="num">{usd(inBets, 0)} in bets</span>
        {bet && !result && bet.state !== 'refund' && (
          <span className="market-card-mine">
            <span aria-hidden="true" className="dot" />
            You have a bet
          </span>
        )}
      </footer>
    </article>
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
