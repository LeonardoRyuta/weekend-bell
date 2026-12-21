import { useCallback, useEffect, useMemo, useState } from 'react';
import { useApp, useNow } from '../state';
import { BeliefSliders, DrawCanvas } from '../components/DrawCanvas';
import { Ladder } from '../components/Ladder';
import { PositionPanel } from '../components/PositionPanel';
import { OracleView } from '../components/OracleView';
import { PythCredit } from '../components/PythCredit';
import { oracleKind } from '../lib/oracle';
import { SettlementPanel } from '../components/SettlementPanel';
import { RecentTrades } from '../components/RecentTrades';
import { LiveBotsNote } from '../components/BotLabel';
import { isRolling, localTime, settleTimes } from '../lib/rolling';
import { planDrawTrade, maxCostFor } from '../lib/draw';
import { bucketForGap } from '../lib/lmsr';
import { RangePicker } from '../trade/RangePicker';
import { TradeTicket } from '../trade/TradeTicket';
import { planSpan } from '../trade/span';
import type { PresetId } from '../trade/presets';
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
  bucketRanges,
  refUsd,
  signedPct,
  toUsdc,
  usd,
  weekendLabel,
} from '../lib/format';
import type { MarketSnapshot } from '../lib/types';

type Mode = 'range' | 'draw';

/** What the page plans to buy, whichever way it was chosen. */
interface Plan {
  shares: bigint[];
  estCost: number;
  oddsAfter: number[];
  /** Market's probability (before the trade) of the ranges this trade pays in. */
  chance: number;
  /** Drawing only. */
  scale?: number;
  fullCost?: number;
}

export function MarketDetailPage({ id }: { id: number }) {
  const { client, version, address, connect, run, notify } = useApp();
  const now = useNow(1000);
  const [snap, setSnap] = useState<MarketSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [position, setPosition] = useState<bigint[] | null>(null);
  const [belief, setBelief] = useState<number[] | null>(null);
  const [mode, setMode] = useState<Mode>('range');
  const [selected, setSelected] = useState<number[] | null>(null);
  const [preset, setPreset] = useState<PresetId | null>(null);
  const [lastTx, setLastTx] = useState<{ hash: string; text: string; testnet: boolean } | null>(null);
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

  // Default pick: the range the weekend mark sits in, so a quote shows straight away.
  const markBucket = snap ? bucketForGap(((snap.impliedOpen - refUsd(snap.market)) / refUsd(snap.market)) * 10_000, snap.market.edges_bps) : 0;
  const picked = selected ?? [markBucket];

  const plan: Plan | null = useMemo(() => {
    if (!snap || phase !== 'Trading') return null;
    if (mode === 'draw') {
      const d = planDrawTrade(snap.market, belief ?? snap.odds, budgetNum);
      const chance = snap.odds.reduce((a, p, i) => (d.shares[i] > 0n ? a + p : a), 0);
      return { ...d, chance };
    }
    const s = planSpan(snap.market, picked, budgetNum);
    return { shares: s.shares, estCost: s.estCost, oddsAfter: s.oddsAfter, chance: s.chance };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snap, belief, mode, budgetNum, phase, picked.join(',')]);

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
  const rolling = isRolling(client.deployments);
  const replay = !rolling && isReplay(m);
  const settleAt = localTime(settleTimes(m, client.deployments?.schedule).priceAt);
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
      const paid = (r: { value?: bigint | number }) => usd(toUsdc(typeof r.value === 'bigint' ? r.value : BigInt(r.value ?? quote)));
      const done = await run(`Buy for ${usd(toUsdc(quote))}`, () => client.buy(user, id, shares, maxCostFor(quote)), (r) => `Bought for ${paid(r)}.`);
      if (done) {
        const after = rolling ? ` Settles at ${settleAt} (your time): come back then and claim if you won.` : '';
        setLastTx({ hash: done.hash, text: `Bought for ${paid(done)}.${after}`, testnet: client.mode === 'testnet' });
        // The drawing is now priced in: start the next one from the new market odds.
        setBelief(null);
      }
    } catch (e) {
      notify({ kind: 'error', text: `Could not get a quote. ${(e as Error).message}` });
    } finally {
      setBusy(false);
    }
  };

  const nb = m.edges_bps.length + 1;
  const payout = (position && position.length === nb ? position : Array(nb).fill(0n)).map(toUsdc);
  const tradePay = plan ? plan.shares.map(toUsdc) : Array(nb).fill(0);
  const payoutAfter = payout.map((x, i) => x + tradePay[i]);
  const quoteUsd = quote !== null ? toUsdc(quote) : null;
  const kind = oracleKind(client);
  const buyLabel = busy
    ? 'Buying…'
    : !hasTrade
      ? mode === 'range'
        ? 'Pick a range'
        : 'Draw above the market'
      : quote === null
        ? 'Quoting…'
        : !address
          ? `Connect and buy for ${usd(toUsdc(quote))}`
          : `Buy for ${usd(toUsdc(quote))}`;

  return (
    <div className="page detail">
      <a className="back" href="#/">
        All markets
      </a>

      <header className="detail-head">
        <div className="detail-title">
          <h1 className="display sym">{m.symbol}</h1>
          <div>
            {rolling ? (
              <p className="detail-sub">
                Practice round — settles at {settleAt} (your time). Where will {m.symbol} be then?{' '}
                <span className="muted">
                  {phase === 'Trading' ? 'Trading closes' : 'Trading closed'} {localTime(closeDate(m).getTime())}.
                </span>
              </p>
            ) : replay ? (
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
              {rolling ? 'Start price' : 'Reference'}:{' '}
              {oracleKind(client) === 'pyth' ? 'Pyth price' : oracleKind(client) === 'synthetic' ? 'synthetic-oracle price' : 'synthetic price'} {rolling ? `at ${localTime(Number(m.ref_ts_us / 1000n))} (your time)` : `after the close of ${weekendLabel(m)}`}.{' '}
              {replay && <em className="chip chip-replay">Replay: the open already happened</em>}
              {client.mode === 'mock' && <em className="chip chip-synth">Synthetic data</em>}
              {rolling && <em className="chip chip-practice">Practice round</em>}
              {oracleKind(client) === 'synthetic' && <em className="chip chip-synth">Synthetic oracle</em>}
              <span className={`chip chip-${phase?.toLowerCase()}`}>{phase === 'Trading' ? 'Trading' : phase}</span>
            </p>
          </div>
        </div>
        <dl className="facts">
          <div>
            <dt>{rolling ? 'Start price' : 'Friday close'}</dt>
            <dd>{usd(ref)}</dd>
          </div>
          {phase === 'Settled' ? (
            <div>
              <dt>{rolling ? 'Settle price (synthetic)' : oracleKind(client) === 'pyth' ? 'Monday open, verified' : 'Monday open (synthetic)'}</dt>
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
            <dd>{phase === 'Trading' ? countdown(toClose) : rolling ? localTime(closeDate(m).getTime()) : nyStamp(closeDate(m), false).replace(' ET', '')}</dd>
          </div>
          {rolling ? (
            <div>
              <dt>{toOpen > 0 ? `Settles at ${settleAt}, in` : 'Settled at (your time)'}</dt>
              <dd>{toOpen > 0 ? countdown(toOpen) : settleAt}</dd>
            </div>
          ) : (
            <div>
              <dt>{replay ? 'Replays the open of' : toOpen > 0 ? 'Bell in' : 'Monday bell'}</dt>
              <dd>{toOpen > 0 ? countdown(toOpen) : nyDate(openDate(m), { weekday: 'short', day: 'numeric', month: 'short' })}</dd>
            </div>
          )}
          <div>
            <dt>Market maker can lose at most</dt>
            <dd>{usd(toUsdc(m.deposit), 0)}</dd>
          </div>
        </dl>
        <PythCredit what="Friday close and verified Monday open" />
        {client.mode === 'testnet' && kind === 'pyth' && <LiveBotsNote />}
      </header>

      {phase === 'Trading' ? (
        <div className="trade-grid">
          <section className="panel draw-panel" aria-labelledby="draw-h">
            <div className="panel-head">
              <h2 id="draw-h">{mode === 'range' ? `Where will ${m.symbol} open?` : 'Draw your prediction'}</h2>
              <div className="tabs" role="tablist" aria-label="How to pick">
                <button role="tab" aria-selected={mode === 'range'} onClick={() => setMode('range')}>
                  Pick a price range
                </button>
                <button role="tab" aria-selected={mode === 'draw'} onClick={() => setMode('draw')}>
                  Draw the odds
                </button>
              </div>
              {rolling ? (
                <ol className="howto small muted" aria-label="How this works">
                  <li>Buy: pick where you think {m.symbol} settles at {settleAt} (your time).</li>
                  <li>Wait up to 30 minutes. Trading stops 5 minutes before {settleAt}.</li>
                  <li>Come back after it settles and press Claim if your range won.</li>
                </ol>
              ) : (
                <ol className="howto small muted" aria-label="How this works">
                  <li>Pick where you think {m.symbol} opens on Monday.</li>
                  <li>Pay now. Your ticket shows exactly what you can win.</li>
                  <li>At the bell, the verified opening price decides. Winners claim.</li>
                </ol>
              )}
            </div>
            {mode === 'range' ? (
              <RangePicker
                snap={snap}
                selected={picked}
                preset={preset}
                onSelect={(b, p) => {
                  setSelected(b);
                  setPreset(p);
                }}
                position={position}
                pending={plan && hasTrade ? plan.shares : null}
              />
            ) : (
              <>
                <p className="muted small">
                  Drag across the columns: how likely is each opening range? Outlines are the market&rsquo;s odds. Brass shows
                  where you think the market is too low; that is what you buy.
                </p>
                <DrawCanvas
                  odds={snap.odds}
                  belief={drawing}
                  onChange={(b) => setBelief(b)}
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
                <BeliefSliders belief={drawing} onChange={(b) => setBelief(b)} edgesBps={m.edges_bps} />
                <PayoffStrip now={payout} after={payoutAfter} cost={quoteUsd ?? plan?.estCost ?? 0} />
              </>
            )}
          </section>

          <TradeTicket
            symbol={m.symbol}
            ranges={bucketRanges(m)}
            payouts={tradePay}
            quote={quoteUsd}
            estCost={plan?.estCost ?? 0}
            quoting={quoting}
            chance={plan?.chance ?? 0}
            openDate={openDate(m)}
            oracle={kind}
            practice={rolling}
            feeBps={m.fee_bps}
            budget={budget}
            setBudget={setBudget}
            lastTx={lastTx}
            notes={
              mode === 'draw' && plan ? (
                hasTrade && (plan.scale ?? 0) >= 1 && (plan.fullCost ?? 0) < budgetNum - 0.01 ? (
                  <p className="small note">
                    Your whole drawing costs {usd(plan.fullCost!)}, so the rest of the budget stays in your wallet. Draw a bolder
                    curve to put more behind it.
                  </p>
                ) : hasTrade && (plan.scale ?? 1) < 1 ? (
                  <p className="small note">
                    This budget buys {num((plan.scale ?? 0) * 100, 0)}% of your drawing ({usd(plan.fullCost!)} for all of it).
                  </p>
                ) : !hasTrade ? (
                  <p className="small note">Your drawing matches the market. Drag a column above its outline to say the market is too low there.</p>
                ) : null
              ) : null
            }
            action={
              <button className="btn btn-brass btn-wide" onClick={() => void buy()} disabled={!hasTrade || busy || budgetNum <= 0 || quote === null}>
                {buyLabel}
              </button>
            }
          />
        </div>
      ) : (
        <SettlementPanel snap={snap} phase={phase!} position={position} />
      )}

      <div className="lower-grid">
        {phase === 'Trading' && mode === 'range' ? (
          <PositionPanel snap={snap} position={position} phase={phase!} />
        ) : (
          <Ladder snap={snap} position={position} pending={plan && hasTrade ? plan.shares : null} />
        )}
        <div className="side-stack">
          {!(phase === 'Trading' && mode === 'range') && <PositionPanel snap={snap} position={position} phase={phase!} />}
          <OracleView symbol={m.symbol} snap={snap} live={phase === 'Trading'} />
          <RecentTrades snap={snap} />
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
