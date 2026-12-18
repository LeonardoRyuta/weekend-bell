import { useCallback, useEffect, useMemo, useState } from 'react';
import { useApp, useNow } from '../state';
import { BeliefSliders, DrawCanvas } from '../components/DrawCanvas';
import { Ladder } from '../components/Ladder';
import { PositionPanel } from '../components/PositionPanel';
import { OracleView } from '../components/OracleView';
import { PythCredit } from '../components/PythCredit';
import { oracleKind } from '../lib/oracle';
import { SettlementPanel } from '../components/SettlementPanel';
import { planBundle, planDrawTrade, maxCostFor, type TradePlan } from '../lib/draw';
import { DOWN_GROUP, FLAT_GROUP, UP_GROUP } from '../lib/lmsr';
import {
  closeDate,
  contractUrl,
  countdown,
  isReplay,
  nyStamp,
  num,
  nyDate,
  openDate,
  openUsd,
  phaseOf,
  refUsd,
  signedPct,
  toUsdc,
  usd,
  weekendLabel,
} from '../lib/format';
import type { MarketSnapshot } from '../lib/types';

type Mode = 'draw' | 'up' | 'flat' | 'down';

const MODES: { id: Mode; label: string; hint: string }[] = [
  { id: 'draw', label: 'Your drawing', hint: 'Buys the ranges where your drawing sits above the market.' },
  { id: 'up', label: 'Up', hint: 'Pays $1 a share if Monday opens at least 0.5% above Friday’s close.' },
  { id: 'flat', label: 'Flat', hint: 'Pays $1 a share if Monday opens within 0.5% of Friday’s close.' },
  { id: 'down', label: 'Down', hint: 'Pays $1 a share if Monday opens more than 0.5% below Friday’s close.' },
];

export function MarketDetailPage({ id }: { id: number }) {
  const { client, version, address, connect, run, notify } = useApp();
  const now = useNow(1000);
  const [snap, setSnap] = useState<MarketSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [position, setPosition] = useState<bigint[] | null>(null);
  const [belief, setBelief] = useState<number[] | null>(null);
  const [mode, setMode] = useState<Mode>('draw');
  const [budget, setBudget] = useState('25');
  // The on-chain quote, tagged with the exact share vector it priced.
  const [quoted, setQuoted] = useState<{ key: string; amount: bigint } | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const s = await client.getMarket(id);
      setSnap(s);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [client, id]);

  useEffect(() => {
    void load();
    const t = setInterval(load, 12_000);
    return () => clearInterval(t);
  }, [load, version]);

  useEffect(() => {
    if (!address) return setPosition(null);
    client.position(id, address).then(setPosition, () => setPosition(null));
  }, [client, id, address, version]);

  const phase = snap ? phaseOf(snap.market, now) : null;
  const budgetNum = Math.max(0, Number(budget) || 0);

  const plan: TradePlan | null = useMemo(() => {
    if (!snap || phase !== 'Trading') return null;
    if (mode === 'draw') return planDrawTrade(snap.market, belief ?? snap.odds, budgetNum);
    return planBundle(snap.market, mode === 'up' ? UP_GROUP : mode === 'down' ? DOWN_GROUP : FLAT_GROUP, budgetNum);
  }, [snap, belief, mode, budgetNum, phase]);

  const hasTrade = !!plan && plan.shares.some((s) => s > 0n);
  const sharesKey = plan ? plan.shares.join(',') : '';

  // On-chain quote, debounced. The same number is shown, used for max_cost and shown in the toast.
  useEffect(() => {
    if (!plan || !hasTrade) return;
    setQuoting(true);
    const key = sharesKey;
    const shares = plan.shares;
    const t = setTimeout(() => {
      client
        .quoteBuy(id, shares)
        .then((amount) => setQuoted({ key, amount }), () => setQuoted(null))
        .finally(() => setQuoting(false));
    }, 450);
    return () => {
      clearTimeout(t);
      setQuoting(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sharesKey, client, id, version]);
  const quote = quoted && quoted.key === sharesKey ? quoted.amount : null;

  if (error && !snap) {
    return (
      <div className="page">
        <p className="notice notice-error">Could not read market {id}. {error}</p>
        <a href="#/">Back to markets</a>
      </div>
    );
  }
  if (!snap) return <div className="page muted loading">Reading market…</div>;

  const m = snap.market;
  const drawing = belief ?? snap.odds;
  const ref = refUsd(m);
  const markBps = ((snap.impliedOpen - ref) / ref) * 10_000;
  const replay = isReplay(m);
  const toClose = closeDate(m).getTime() - now;
  const toOpen = openDate(m).getTime() - now;

  const buy = async () => {
    if (!plan || !hasTrade || quote === null) return;
    const user = address ?? (await connect());
    if (!user) return;
    const shares = plan.shares;
    const key = sharesKey;
    setBusy(true);
    try {
      // Re-check just before signing. If the market moved more than the 1% guard, show the
      // new price and let the person decide, instead of submitting a different amount.
      const fresh = await client.quoteBuy(id, shares);
      if (fresh > maxCostFor(quote)) {
        setQuoted({ key, amount: fresh });
        notify({ kind: 'info', text: `The price moved from ${usd(toUsdc(quote))} to ${usd(toUsdc(fresh))}. Check the new quote and press Buy again.` });
        return;
      }
      const done = await run(
        `Buy for ${usd(toUsdc(quote))}`,
        () => client.buy(user, id, shares, maxCostFor(quote)),
        (r) => `Bought for ${usd(toUsdc(typeof r.value === 'bigint' ? r.value : BigInt(r.value ?? quote)))}.`,
      );
      // The drawing is now priced in: start the next one from the new market odds.
      if (done) setBelief(null);
    } catch (e) {
      notify({ kind: 'error', text: `Could not get a quote. ${(e as Error).message}` });
    } finally {
      setBusy(false);
    }
  };

  const payout = (position ?? Array(11).fill(0n)).map(toUsdc);
  const payoutAfter = payout.map((x, i) => x + (plan ? toUsdc(plan.shares[i]) : 0));
  const modeInfo = MODES.find((x) => x.id === mode)!;
  const quoteUsd = quote !== null ? toUsdc(quote) : null;

  return (
    <div className="page detail">
      <a className="back" href="#/">
        All markets
      </a>

      <header className="detail-head">
        <div className="detail-title">
          <h1 className="display sym">{m.symbol}</h1>
          <div>
            {replay ? (
              <p className="detail-sub">
                Replay of the {nyDate(openDate(m), { weekday: 'short', day: 'numeric', month: 'short' })} open: where did {m.symbol}{' '}
                open at {nyStamp(openDate(m)).replace(' ET', '').split(', ').pop()}:00.000 ET?{' '}
                <span className="muted">
                  {phase === 'Trading' ? 'Trading closes' : 'Trading closed'} {nyStamp(closeDate(m), false)}.
                </span>
              </p>
            ) : (
              <p className="detail-sub">
                Where {toOpen > 0 ? 'will' : 'did'} {m.symbol} open on {nyStamp(openDate(m)).replace(' ET', '')}:00.000 ET?
              </p>
            )}
            <p className="muted small">
              Reference:{' '}
              {oracleKind(client) === 'pyth' ? 'Pyth price' : oracleKind(client) === 'synthetic' ? 'synthetic-oracle price' : 'synthetic price'} after the close of {weekendLabel(m)}.{' '}
              {replay && <em className="chip chip-replay">Replay: the open already happened</em>}
              {client.mode === 'mock' && <em className="chip chip-synth">Synthetic data</em>}
              {oracleKind(client) === 'synthetic' && <em className="chip chip-synth">Synthetic oracle</em>}
              <span className={`chip chip-${phase?.toLowerCase()}`}>{phase === 'Trading' ? 'Trading' : phase}</span>
            </p>
          </div>
        </div>
        <dl className="facts">
          <div>
            <dt>Friday close</dt>
            <dd>{usd(ref)}</dd>
          </div>
          {phase === 'Settled' ? (
            <div>
              <dt>{oracleKind(client) === 'pyth' ? 'Monday open, verified' : 'Monday open (synthetic)'}</dt>
              <dd>
                {usd(openUsd(m))} <span className={openUsd(m) >= ref ? 'up' : 'down'}>{signedPct(((openUsd(m) - ref) / ref) * 10_000)}</span>
              </dd>
            </div>
          ) : (
            <div title="The market's expected opening price: the odds-weighted middle of each range.">
              <dt>Weekend mark</dt>
              <dd>
                {usd(snap.impliedOpen)} <span className={markBps > 0 ? 'up' : markBps < 0 ? 'down' : 'muted'}>{signedPct(markBps)}</span>
              </dd>
            </div>
          )}
          <div>
            <dt>{phase === 'Trading' ? 'Trading closes in' : 'Trading closed'}</dt>
            <dd>{phase === 'Trading' ? countdown(toClose) : nyStamp(closeDate(m), false).replace(' ET', '')}</dd>
          </div>
          <div>
            <dt>{replay ? 'Replays the open of' : toOpen > 0 ? 'Bell in' : 'Monday bell'}</dt>
            <dd>{toOpen > 0 ? countdown(toOpen) : nyDate(openDate(m), { weekday: 'short', day: 'numeric', month: 'short' })}</dd>
          </div>
          <div>
            <dt>Market maker can lose at most</dt>
            <dd>{usd(toUsdc(m.deposit), 0)}</dd>
          </div>
        </dl>
        <PythCredit what="Friday close and verified Monday open" />
      </header>

      {phase === 'Trading' ? (
        <div className="trade-grid">
          <section className="panel draw-panel" aria-labelledby="draw-h">
            <div className="panel-head">
              <h2 id="draw-h">Draw your prediction</h2>
              <p className="muted small">
                Drag across the columns: how likely is each opening range? Outlines are the market&rsquo;s odds. Brass shows where
                you think the market is too low; that is what you buy.
              </p>
            </div>
            <DrawCanvas
              odds={snap.odds}
              belief={drawing}
              onChange={(b) => {
                setBelief(b);
                setMode('draw');
              }}
              oddsAfter={plan && hasTrade ? plan.oddsAfter : null}
              edgesBps={m.edges_bps}
              refPrice={ref}
            />
            <div className="draw-foot">
              <span className="muted small">Gap from Friday&rsquo;s close, and the opening price it means</span>
              <button className="link-btn" onClick={() => setBelief(null)}>
                Reset to market odds
              </button>
            </div>
            <BeliefSliders belief={drawing} onChange={(b) => (setBelief(b), setMode('draw'))} edgesBps={m.edges_bps} />
            <PayoffStrip now={payout} after={payoutAfter} cost={quoteUsd ?? plan?.estCost ?? 0} />
          </section>

          <aside className="panel ticket" aria-labelledby="ticket-h">
            <h2 id="ticket-h">Trade</h2>
            <div className="modes" role="radiogroup" aria-label="What to buy">
              {MODES.map((x) => (
                <button key={x.id} role="radio" aria-checked={mode === x.id} className={`mode mode-${x.id}`} onClick={() => setMode(x.id)}>
                  {x.label}
                </button>
              ))}
            </div>
            <p className="muted small mode-hint">{modeInfo.hint}</p>

            <label className="field">
              <span>Budget</span>
              <span className="field-input">
                <input inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value.replace(/[^0-9.]/g, ''))} aria-describedby="budget-unit" />
                <span id="budget-unit">tUSDC</span>
              </span>
            </label>
            <div className="presets">
              {[10, 25, 100].map((v) => (
                <button key={v} className="link-btn" onClick={() => setBudget(String(v))}>
                  {v}
                </button>
              ))}
            </div>

            <dl className="quote">
              <div>
                <dt>You pay</dt>
                <dd>
                  {!hasTrade ? '–' : quoteUsd !== null ? usd(quoteUsd) : quoting ? 'Quoting…' : `≈ ${usd(plan!.estCost)}`}
                </dd>
              </div>
              <div>
                <dt>Best case payout</dt>
                <dd>{hasTrade ? usd(Math.max(...plan!.shares.map(toUsdc))) : '–'}</dd>
              </div>
              <div>
                <dt>Includes fee</dt>
                <dd>{m.fee_bps / 100}%</dd>
              </div>
            </dl>
            {mode === 'draw' && plan && hasTrade && plan.scale >= 1 && plan.fullCost < budgetNum - 0.01 && (
              <p className="small note">
                Your whole drawing costs {usd(plan.fullCost)}, so the rest of the budget stays in your wallet. Draw a bolder curve
                to put more behind it.
              </p>
            )}
            {mode === 'draw' && plan && hasTrade && plan.scale < 1 && (
              <p className="small note">This budget buys {num(plan.scale * 100, 0)}% of your drawing ({usd(plan.fullCost)} for all of it).</p>
            )}
            {mode === 'draw' && !hasTrade && (
              <p className="small note">Your drawing matches the market. Drag a column above its outline to say the market is too low there.</p>
            )}
            <button className="btn btn-brass btn-wide" onClick={() => void buy()} disabled={!hasTrade || busy || budgetNum <= 0 || quote === null}>
              {busy ? 'Buying…' : hasTrade && quote === null ? 'Quoting…' : !address ? `Connect and buy` : quote !== null ? `Buy for ${usd(toUsdc(quote))}` : 'Buy shares'}
            </button>
            <p className="muted small">
              Fully paid. You can lose what you pay and nothing more, and no one can liquidate you. The quote comes from the
              contract; the trade reverts if the price moves more than 1% before it lands.
            </p>
          </aside>
        </div>
      ) : (
        <SettlementPanel snap={snap} phase={phase!} position={position} />
      )}

      <div className="lower-grid">
        <Ladder snap={snap} position={position} pending={plan && hasTrade ? plan.shares : null} />
        <div className="side-stack">
          <PositionPanel snap={snap} position={position} phase={phase!} />
          <OracleView symbol={m.symbol} />
        </div>
      </div>

      <p className="muted small detail-foot">
        Market #{m.id} on{' '}
        {client.mode === 'testnet' ? (
          <a href={contractUrl(client.contractId)} target="_blank" rel="noreferrer">
            contract {client.contractId.slice(0, 8)}…
          </a>
        ) : (
          'the mock client'
        )}
        . {oracleKind(client) === 'pyth' ? 'Pyth feed' : 'Synthetic feed'} {m.feed_id}
        {m.min_publishers ? `, settles only on a price from at least ${m.min_publishers} publishers` : ''}. Liquidity b ={' '}
        {usd(toUsdc(m.b), 0)}. Pool holds {usd(toUsdc(m.collateral))}.
        {m.created_at ? ` Created ${nyStamp(new Date(Number(m.created_at) * 1000), false)}.` : ''}
        {m.last_trade_ts && m.last_trade_ts > 0n ? ` Last trade ${nyStamp(new Date(Number(m.last_trade_ts) * 1000), false)}.` : ''}
      </p>
    </div>
  );
}

function PayoffStrip({ now, after, cost }: { now: number[]; after: number[]; cost: number }) {
  const changed = after.some((x, i) => Math.abs(x - now[i]) > 1e-9);
  if (!changed && now.every((x) => x === 0)) return null;
  return (
    <div className="payoff" aria-label="Payout if Monday opens in each range">
      <span className="payoff-title small muted">
        {changed ? `Payout per range after this trade (you pay ${usd(cost)})` : 'Your payout per range'}
      </span>
      <div className="payoff-row">
        {after.map((x, i) => (
          <span key={i} className={x > 0 ? (changed && x > now[i] ? 'payoff-new' : 'payoff-has') : ''}>
            {x > 0 ? usd(x, x >= 100 ? 0 : 2) : '·'}
          </span>
        ))}
      </div>
    </div>
  );
}
