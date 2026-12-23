import '../styles/lab.css';
import { useEffect, useMemo, useState } from 'react';
import { useLiveClient } from '../lib/useLiveClient';
import { pickMarks, type MarkPick } from '../marks/band';
import { displayName } from '../copy';
import { contractUrl, nyDate, openDate, refUsd, toUsdc, txUrl, usd } from '../lib/format';
import { Avatar } from '../components/ui/Avatar';
import { Icon } from '../components/ui/Icon';
import { GUARD_DEFAULTS, guardPath, minutesToFull } from './fakeSim';
import { LabSwitch } from './LabSwitch';
import { FakeStairs } from './FakeStairs';
import type { MarketSnapshot, WeekendBellClient } from '../lib/types';
import type { MarkCostView } from '../lib/contract';
import { PythCredit } from '../components/PythCredit';

const SYMBOLS = ['TSLA', 'QQQ', 'VOO'];
const PUSHES = [-20, -10, -5, 5, 10, 20];
/** The +20% closure run on testnet (docs/TESTNET_LOG.md): the attacker's buy, forecast $100 → $120. */
const WIDE_RUN = { cost: 3_074.97, tx: '2376916196df2b62a668a2192160b45e41ca7f7b5f27be9b4411a62f8dce6095' };
const pushText = (p: number) => `${p > 0 ? '+' : '−'}${Math.abs(p)}%`;

type CostReader = WeekendBellClient & { markCost(id: number, bps: number): Promise<MarkCostView | null> };
const canCost = (c: WeekendBellClient | null): c is CostReader => typeof (c as CostReader | null)?.markCost === 'function';

/** #/fake: pick a stock and a push, see what it costs on-chain and what lenders would read. Read-only. */
export function FakePage() {
  const { live } = useLiveClient();
  const [picks, setPicks] = useState<MarkPick[] | null>(null);
  const [all, setAll] = useState<MarketSnapshot[]>([]);
  const [symbol, setSymbol] = useState('TSLA');
  // Opens on a push the guard refuses, so the whole staircase shows.
  const [push, setPush] = useState(20);
  const [cost, setCost] = useState<{ key: string; v: MarkCostView | null } | null>(null);

  useEffect(() => {
    if (!live) return;
    let alive = true;
    live
      .listMarkets()
      .then((snaps) => {
        if (!alive) return;
        setAll(snaps);
        setPicks(pickMarks(snaps, SYMBOLS));
      })
      .catch(() => alive && setPicks([]));
    return () => {
      alive = false;
    };
  }, [live]);

  const pick = picks?.find((p) => p.symbol === symbol);
  // A weekend market (open, else the last settled one), else the newest market of any kind (a replay).
  const anyMarket = all.filter((x) => x.market.symbol === symbol).sort((a, b) => b.market.id - a.market.id)[0] ?? null;
  const snap: MarketSnapshot | null = pick?.open ?? pick?.settled ?? anyMarket;
  const key = `${snap?.market.id}:${push}`;
  useEffect(() => {
    if (!snap || !canCost(live)) return;
    let alive = true;
    live.markCost(snap.market.id, push * 100).then(
      (v) => alive && setCost({ key, v }),
      () => alive && setCost({ key, v: null }),
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, key]);

  const c = cost && cost.key === key ? cost : null;
  const ref = snap ? refUsd(snap.market) : 0;
  const before = c?.v ? Number(c.v.markBefore) / 1e7 : (snap?.impliedOpen ?? 0);
  const target = before * (1 + push / 100);
  const path = useMemo(() => (snap ? guardPath(before, target, ref) : []), [snap, before, target, ref]);
  const full = minutesToFull(path, target);
  const refusedStep = path.find((s) => s.refused) ?? null;
  const refused = !!refusedStep;
  const served = path.filter((s, i) => i > 0 && !s.refused);
  const shown = path[path.length - 1]?.price ?? before;
  const isOpen = !!pick?.open;

  return (
    <div className="page lab fake">
      <LabSwitch current="fake" />
      <header className="page-head">
        <div>
          <h1 className="page-title">Try to fake it</h1>
          <p className="page-sub">Pick a stock and a push. See what it costs on the contract, and what a lending app reading Weekend Guard would see. Nothing is sent: these are read-only simulations.</p>
        </div>
      </header>

      <section className="card lab-card">
        <div className="lab-controls">
          <div className="segmented" role="group" aria-label="Stock">
            {SYMBOLS.map((s) => (
              <button key={s} type="button" className="seg" aria-pressed={s === symbol} onClick={() => setSymbol(s)}>
                {displayName(s)}
              </button>
            ))}
          </div>
          <div className="segmented" role="group" aria-label="Push">
            {PUSHES.map((p) => (
              <button key={p} type="button" className={`seg ${p > 0 ? 'seg-up' : 'seg-down'}`} aria-pressed={p === push} onClick={() => setPush(p)}>
                {pushText(p)}
              </button>
            ))}
          </div>
        </div>

        {!live || picks === null ? (
          <div className="skeleton" style={{ height: 160 }} role="status" aria-label="Loading" />
        ) : !snap ? (
          <p className="muted">No {displayName(symbol)} market on the live contract yet. The next weekend markets are scheduled to open when stocks close for the weekend.</p>
        ) : (
          <>
            <p className="muted small fake-src">
              <Avatar symbol={symbol} size="sm" />
              {isOpen ? (
                <>This weekend&rsquo;s {displayName(symbol)} market, live now.</>
              ) : (
                snap.market.replay ? (
                  <>
                    No weekend market is open now, so this uses our latest {displayName(symbol)} test market. It re-runs a past weekend (the one before{' '}
                    {nyDate(openDate(snap.market), { weekday: 'short', day: 'numeric', month: 'short' })}) on testnet, so its numbers are real contract reads.
                  </>
                ) : (
                  <>
                    No weekend market is open now, so this uses the last one: {displayName(symbol)}, the weekend before {nyDate(openDate(snap.market), { weekday: 'short', day: 'numeric', month: 'short' })}, as it closed.
                  </>
                )
              )}{' '}
              Forecast {usd(before)}, Friday close {usd(ref)}.
            </p>

            <div className="fake-grid">
              <div className="fake-step">
                <span className="lab-kicker">1. You buy</span>
                {c === null ? (
                  <span className="skeleton" style={{ width: 160, height: 36 }} />
                ) : c.v ? (
                  <>
                    <span className="lab-big num">{usd(toUsdc(c.v.cost), 0)}</span>
                    <span className="muted small">
                      to move the forecast {pushText(push)}, from {usd(before)} to {usd(Number(c.v.markAfter) / 1e7)}: the capital to hold the move, from the contract&rsquo;s <code>mark_cost</code>. It grows with the market&rsquo;s depth. Bought and sold in one transaction it costs only fees, and moves lenders by nothing: the guard reads the forecast&rsquo;s 5-minute average.
                    </span>
                  </>
                ) : (
                  <>
                    <span className="lab-big">Out of reach</span>
                    <span className="muted small">
                      This market&rsquo;s ranges stop at ±6%, so no trade can push it {pushText(push)}. On a wide-range test stock ($100 reference) we paid{' '}
                      <a href={txUrl(WIDE_RUN.tx)} target="_blank" rel="noreferrer">
                        {usd(WIDE_RUN.cost, 0)}
                      </a>{' '}
                      for a +20% push.
                    </span>
                  </>
                )}
              </div>
              <div className="fake-step">
                <span className="lab-kicker">2. A raw price feed shows</span>
                <span className="lab-big num">{usd(target)}</span>
                <span className="muted small">at once. A lender reading it values collateral {Math.abs(push)}% too {push > 0 ? 'high and lends too much' : 'low and liquidates healthy borrowers'}.</span>
              </div>
              <div className="fake-step fake-guard">
                <span className="lab-kicker">3. Weekend Guard shows</span>
                <span className="lab-big num lab-guard">{refused ? usd(shown) : usd(path[1]?.price ?? before)}</span>
                <span className="muted small">
                  {refused ? (
                    <>
                      {served.length > 0 ? `Steps ${served.map((x) => usd(x.price)).join(', ')}, ${GUARD_DEFAULTS.maxMoveBps / 100}% per ${GUARD_DEFAULTS.minIntervalMin} min. ` : ''}
                      <span className="fake-refused">Then it refuses {usd(refusedStep?.tried ?? target)}</span>: past ±{GUARD_DEFAULTS.bandBps / 100}% of Friday&rsquo;s close. Lenders keep {usd(shown)}.
                    </>
                  ) : full !== null && full <= GUARD_DEFAULTS.minIntervalMin ? (
                    `after its next refresh (at most every ${GUARD_DEFAULTS.minIntervalMin} min). A push this small passes, and costs the money above.`
                  ) : (
                    `after 5 minutes: at most ${GUARD_DEFAULTS.maxMoveBps / 100}% per ${GUARD_DEFAULTS.minIntervalMin} min. The full push takes ${full} minutes.`
                  )}
                </span>
              </div>
            </div>

            {path.length > 2 && <FakeStairs key={path.map((x) => x.price.toFixed(2)).join('/')} path={path} target={target} ref={ref} bandBps={GUARD_DEFAULTS.bandBps} />}

            <p className="muted small fake-note">
              <Icon name="info" size={14} /> A push held over time is a trade: if Monday opens where it really was, the pushed ranges pay nothing, and anyone can trade the forecast back. A push bought and sold in one transaction costs only fees and leaves the guard&rsquo;s 5-minute average where it was.
            </p>
            <PythCredit what="Friday close" real />
          </>
        )}
      </section>

      <p className="lab-foot muted small">
        Guard rules from its live config: reads the forecast&rsquo;s 5-minute average, moves at most {GUARD_DEFAULTS.maxMoveBps / 100}% per {GUARD_DEFAULTS.minIntervalMin} min, refuses beyond {GUARD_DEFAULTS.bandBps / 100}% of Friday&rsquo;s close.{' '}
        {live && (
          <a href={contractUrl(live.contractId)} target="_blank" rel="noreferrer">
            Weekend Bell contract
          </a>
        )}
        . What this did across 318 past weekends: <a href="#/lab">Lender lab ›</a>
      </p>
    </div>
  );
}
