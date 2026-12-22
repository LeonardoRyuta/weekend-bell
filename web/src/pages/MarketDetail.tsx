import { RollingNumber } from '../components/ui/RollingNumber';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useApp, useNow } from '../state';
import { BeliefSliders, DrawCanvas } from '../components/DrawCanvas';
import { Ladder } from '../components/Ladder';
import { PositionPanel } from '../components/PositionPanel';
import { OracleView } from '../components/OracleView';
import { PythCredit } from '../components/PythCredit';
import { SettlementPanel } from '../components/SettlementPanel';
import { RecentTrades } from '../components/RecentTrades';
import { LiveBotsNote } from '../components/BotLabel';
import { MarketCurve, BellCurve } from '../components/MarketCurve';
import { Change } from '../components/Change';
import { oracleKind } from '../lib/oracle';
import { isRolling, localTime } from '../lib/rolling';
import { planDrawTrade, maxCostFor } from '../lib/draw';
import { bucketForGap } from '../lib/lmsr';
import { RangePicker, rangeWords } from '../trade/RangePicker';
import { TradeTicket, type Receipt } from '../trade/TradeTicket';
import { planSpan } from '../trade/span';
import { buyButton, describeBuckets, shortRange, openWhen, whereNoun } from '../trade/ticket';
import { roundTimes, type Schedule } from '../trade/schedule';
import type { PresetId } from '../trade/presets';
import { closeDate, contractUrl, countdown, nyStamp, num, openDate, openUsd, phaseOf, bucketRanges, refUsd, toUsdc, usd } from '../lib/format';
import { copyFor, displayName, hasFriendlyName, marketMode } from '../copy';
import { useTx } from '../status/TxStatus';
import { recordTrade } from '../bets/ledger';
import type { MarketSnapshot } from '../lib/types';

type Mode = 'range' | 'draw';

interface Plan {
  shares: bigint[];
  estCost: number;
  oddsAfter: number[];
  /** The crowd's chance (before the trade) of the ranges this trade pays in. */
  chance: number;
  scale?: number;
  fullCost?: number;
}

export function MarketDetailPage({ id }: { id: number }) {
  const { client, version, address, balance, connect, notify } = useApp();
  const { runTx, busy: txBusy } = useTx();
  const now = useNow(1000);
  const [snap, setSnap] = useState<MarketSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [position, setPosition] = useState<bigint[] | null>(null);
  const [belief, setBelief] = useState<number[] | null>(null);
  const [mode, setMode] = useState<Mode>('range');
  /** null = nothing touched yet (default to the expected range); [] = cleared after a buy. */
  const [selected, setSelected] = useState<number[] | null>(null);
  const [preset, setPreset] = useState<PresetId | null>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [justBought, setJustBought] = useState(false);
  const [ghost, setGhost] = useState<number[] | null>(null);
  const [budget, setBudget] = useState('10');
  const [quoted, setQuoted] = useState<{ key: string; amount: bigint } | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [checking, setChecking] = useState(false);
  const timers = useRef<number[]>([]);
  useEffect(() => () => timers.current.forEach((t) => clearTimeout(t)), []);

  const load = useCallback(async () => {
    try {
      setSnap(await client.getMarket(id));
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
  const ref = snap ? refUsd(snap.market) : 0;
  const markBucket = snap ? bucketForGap(((snap.impliedOpen - ref) / ref) * 10_000, snap.market.edges_bps) : 0;
  const picked = selected ?? [markBucket];

  const plan: Plan | null = useMemo(() => {
    if (!snap || phase !== 'Trading') return null;
    if (mode === 'draw') {
      const d = planDrawTrade(snap.market, belief ?? snap.odds, budgetNum);
      return { ...d, chance: snap.odds.reduce((a, p, i) => (d.shares[i] > 0n ? a + p : a), 0) };
    }
    if (!picked.length) return null;
    const s = planSpan(snap.market, picked, budgetNum);
    return { shares: s.shares, estCost: s.estCost, oddsAfter: s.oddsAfter, chance: s.chance };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snap, belief, mode, budgetNum, phase, picked.join(',')]);

  const hasTrade = !!plan && plan.shares.some((s) => s > 0n);
  const sharesKey = plan ? plan.shares.join(',') : '';

  // The contract's own quote, debounced. It is the number shown, the cap sent and the toast's amount.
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
    }, 400);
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
        <div className="notice notice-error" role="alert">
          <p>
            <b>Couldn&rsquo;t load this market.</b> It may not exist, or the network is slow.
          </p>
          <button className="btn btn-calm btn-sm" onClick={() => void load()}>
            Try again
          </button>{' '}
          <a href="#/">See all markets</a>
        </div>
      </div>
    );
  }
  if (!snap) {
    return (
      <div className="page muted loading" role="status">
        Loading market…
      </div>
    );
  }

  const m = snap.market;
  const cmode = marketMode(client, m);
  const copy = copyFor(cmode);
  const practice = cmode === 'practice';
  const name = displayName(m.symbol);
  const drawing = belief ?? snap.odds;
  const rolling = isRolling(client.deployments);
  const schedule = client.deployments?.schedule as Schedule | undefined;
  const times = roundTimes(snap, schedule);
  const when = practice ? `${localTime(times.priceAt)} your time` : cmode === 'mock' ? '' : openWhen(openDate(m));
  const toClose = closeDate(m).getTime() - now;
  const toOpen = times.priceAt - now;
  const ranges = bucketRanges(m);
  const buyKey = `buy:${m.id}`;
  const busy = txBusy(buyKey) || checking;
  const tradeBuckets = plan ? plan.shares.map((s, i) => (s > 0n ? i : -1)).filter((i) => i >= 0) : [];
  const rangeShort = tradeBuckets.length ? shortRange(ranges, tradeBuckets) : '';

  const onSelect = (b: number[], p: PresetId | null) => {
    setReceipt(null);
    setSelected(b);
    setPreset(p);
  };

  const buy = async () => {
    if (!plan || !hasTrade || quote === null || busy) return;
    const user = address ?? (await connect({ continuing: true }));
    if (!user) return;
    const shares = plan.shares;
    const key = sharesKey;
    const where = describeBuckets(ranges, tradeBuckets);
    const before = snap.odds;
    setChecking(true);
    let fresh: bigint;
    try {
      // Re-check just before confirming. If the price moved past the 1% guard, show the new price
      // and let the person decide, rather than sending a different amount.
      fresh = await client.quoteBuy(id, shares);
    } catch {
      setChecking(false);
      notify({ kind: 'error', text: 'Couldn’t get a fresh price. Nothing was charged. Try again in a moment.' });
      return;
    }
    setChecking(false);
    if (fresh > maxCostFor(quote)) {
      setQuoted({ key, amount: fresh });
      notify({ kind: 'info', text: `The price moved from ${usd(toUsdc(quote))} to ${usd(toUsdc(fresh))}. Nothing was bought. Check the new price and buy again.` });
      return;
    }
    const cap = maxCostFor(quote);
    const paidOf = (r: { value?: bigint | number }) => toUsdc(typeof r.value === 'bigint' ? r.value : BigInt(r.value ?? quote));
    await runTx({
      verb: 'Buy',
      what: `${usd(toUsdc(quote))} of ${rangeShort} on ${name}`,
      key: buyKey,
      run: () => client.buy(user, id, shares, cap),
      done: (r) => `Bought ${usd(paidOf(r))} of ${rangeShort} on ${name}.`,
      onDone: (r) => {
        const paid = paidOf(r);
        recordTrade(client.contractId, user, id, paid, { symbol: m.symbol, where });
        const after = practice ? `The price is taken at ${localTime(times.priceAt)}. Your bet is under My bets.` : `It settles at the Monday bell. Your bet is under My bets.`;
        setReceipt({ text: `You're in: ${usd(paid)} on ${whereNoun(where)}. ${after}`, hash: r.hash, testnet: client.mode === 'testnet' });
        // Disarm: nothing selected, the button rests on "Bought" for a moment, the old odds ghost.
        setSelected([]);
        setPreset(null);
        setBelief(null);
        setGhost(before);
        setJustBought(true);
        timers.current.push(window.setTimeout(() => setJustBought(false), 3000), window.setTimeout(() => setGhost(null), 1200));
      },
    });
  };

  const nb = m.edges_bps.length + 1;
  const payout = (position && position.length === nb ? position : Array(nb).fill(0n)).map(toUsdc);
  const tradePay = plan && hasTrade ? plan.shares.map(toUsdc) : Array(nb).fill(0);
  const payoutAfter = payout.map((x, i) => x + tradePay[i]);
  const quoteUsd = quote !== null ? toUsdc(quote) : null;
  const balanceUsd = balance === null ? null : balance < 0n ? 0 : toUsdc(balance);
  const button = buyButton({
    busy,
    justBought,
    budget: budgetNum,
    hasTrade,
    draw: mode === 'draw',
    allPicked: mode === 'range' && picked.length >= nb,
    quote: quoteUsd,
    signedIn: !!address,
    balance: balanceUsd,
    range: rangeShort,
  });
  const chanceAfter = plan && hasTrade ? plan.oddsAfter.reduce((a, p, i) => (plan.shares[i] > 0n ? a + p : a), 0) : undefined;
  const settled = phase === 'Settled';
  const question = settled ? copy.questionPast(name, when) : copy.question(name, when);

  return (
    <div className="page detail">
      <a className="back btn-text" href="#/">
        All markets
      </a>

      <header className="page-head detail-head">
        <div>
          <h1 className="question">{question}</h1>
          <p className="page-dek">
            {hasFriendlyName(m.symbol) && <span className="muted">{m.symbol}. </span>}
            {copy.refLabel === 'Start price' ? 'Started at' : 'Friday closed at'} <span className="fig">{usd(ref)}</span>.{' '}
            {settled ? (
              <>
                It {copy.verbPast} at <span className="fig">{usd(openUsd(m))}</span> <Change from={ref} to={openUsd(m)} />.
              </>
            ) : (
              <>
                The crowd expects <RollingNumber value={usd(snap.impliedOpen)} /> <Change from={ref} to={snap.impliedOpen} />.
              </>
            )}
          </p>
        </div>
        <p className="page-head-aside fig">
          {phase === 'Trading'
            ? `closes in ${countdown(toClose)}`
            : phase === 'Closed'
              ? toOpen > 0
                ? `${practice ? 'price taken' : 'bell'} in ${countdown(toOpen)}`
                : copy.priceTakenAt(practice ? localTime(times.priceAt) : nyStamp(openDate(m), false))
              : phase === 'Settled'
                ? `${copy.verbPast} ${practice ? `at ${localTime(times.priceAt)}` : nyStamp(openDate(m), false)}`
                : 'called off'}
        </p>
      </header>
      {cmode !== 'practice' && cmode !== 'mock' && <p className="disclosure">{copy.disclosure}</p>}

      {phase === 'Trading' ? (
        <div className="trade-grid">
          <section className="trade-main" aria-labelledby="pick-h">
            <h2 id="pick-h" className="sr-only">
              {copy.pickQuestion(name)}
            </h2>
            <div className="switcher" role="group" aria-label="How to pick">
              <button type="button" aria-pressed={mode === 'range'} onClick={() => setMode('range')}>
                Pick ranges
              </button>
              <button type="button" aria-pressed={mode === 'draw'} onClick={() => setMode('draw')}>
                Draw your own odds
              </button>
            </div>
            {mode === 'range' ? (
              <>
                {BellCurve && (
                  <MarketCurve
                    snap={snap}
                    variant="full"
                    label={`The crowd's odds for ${name}. Use the list below to pick ranges with a keyboard.`}
                    selected={picked}
                    ghostOdds={ghost}
                    refLabel={copy.refLabel}
                    onSelect={(next) => onSelect(next, null)}
                    rangeName={(i) => rangeWords(ranges[i])}
                    expectedLabel="expected"
                  />
                )}
                <RangePicker
                  snap={snap}
                  copy={copy}
                  selected={picked}
                  preset={preset}
                  onSelect={onSelect}
                  position={position}
                  pending={plan && hasTrade ? plan.shares : null}
                  ghost={ghost}
                />
              </>
            ) : (
              <>
                <p className="field-hint">
                  Drag each column to how likely you think that range is. The outlines are the crowd&rsquo;s odds. You buy where you
                  draw above them.
                </p>
                <DrawCanvas
                  odds={snap.odds}
                  belief={drawing}
                  onChange={(b) => {
                    setReceipt(null);
                    setBelief(b);
                  }}
                  oddsAfter={plan && hasTrade ? plan.oddsAfter : null}
                  edgesBps={m.edges_bps}
                  refPrice={ref}
                />
                <p>
                  <button type="button" className="btn-text" onClick={() => setBelief(null)}>
                    Start again from the crowd&rsquo;s odds
                  </button>
                </p>
                <BeliefSliders belief={drawing} onChange={(b) => setBelief(b)} edgesBps={m.edges_bps} />
                <PayoffStrip now={payout} after={payoutAfter} cost={quoteUsd ?? plan?.estCost ?? 0} />
              </>
            )}
          </section>

          <TradeTicket
            name={name}
            ranges={ranges}
            rangeShort={rangeShort}
            payouts={tradePay}
            quote={quoteUsd}
            estCost={plan?.estCost ?? 0}
            quoting={quoting}
            chance={plan?.chance ?? 0}
            chanceAfter={chanceAfter}
            openDate={new Date(times.priceAt)}
            practice={practice}
            past={cmode === 'replay'}
            feeBps={m.fee_bps}
            howSettled={copy.howSettled(when)}
            budget={budget}
            setBudget={(v) => {
              setReceipt(null);
              setBudget(v);
            }}
            button={button}
            onBuy={() => void buy()}
            receipt={receipt}
            blocked={
              mode === 'range' && picked.length >= nb
                ? 'Every range is picked, so you would only get back what you paid, minus the fee.'
                : undefined
            }
            onAnother={() => {
              setReceipt(null);
              setSelected(null);
            }}
            notes={
              mode === 'draw' && plan ? (
                hasTrade && (plan.scale ?? 0) >= 1 && (plan.fullCost ?? 0) < budgetNum - 0.01 ? (
                  <p className="field-hint">Your whole drawing costs {usd(plan.fullCost!)}, so the rest stays in your account.</p>
                ) : hasTrade && (plan.scale ?? 1) < 1 ? (
                  <p className="field-hint">
                    This amount buys {num((plan.scale ?? 0) * 100, 0)}% of your drawing ({usd(plan.fullCost!)} for all of it).
                  </p>
                ) : !hasTrade ? (
                  <p className="field-hint">Your drawing matches the crowd. Drag a column above its outline to bet on it.</p>
                ) : null
              ) : null
            }
          />
        </div>
      ) : (
        <div className="trade-grid">
          <div className="trade-main">
            <MarketCurve
              snap={snap}
              variant="full"
              label={`Final odds for ${name}`}
              refLabel={copy.refLabel}
              settledLabel={copy.verbPast}
              rangeName={(i) => rangeWords(ranges[i])}
            />
            <SettlementPanel snap={snap} phase={phase!} position={position} />
          </div>
          <Ladder snap={snap} position={position} pending={null} copy={copy} />
        </div>
      )}

      <div className="lower-grid">
        <PositionPanel snap={snap} position={position} phase={phase!} copy={copy} />
        <RecentTrades snap={snap} />
      </div>

      {client.mode === 'testnet' && oracleKind(client) === 'pyth' && <LiveBotsNote />}
      <PythCredit what="Friday close and the verified Monday open" />

      <details className="details dev-details">
        <summary>For developers: read this price on-chain, and the proof</summary>
        <OracleView symbol={m.symbol} snap={snap} live={phase === 'Trading'} />
        <p className="muted small">
          Market {m.id} on{' '}
          {client.mode === 'testnet' ? (
            <a href={contractUrl(client.contractId)} target="_blank" rel="noreferrer">
              the contract on stellar.expert
            </a>
          ) : (
            'the in-browser mock'
          )}
          . Feed {m.feed_id}
          {m.min_publishers ? `, settles only on a price from at least ${m.min_publishers} publishers` : ''}. Liquidity {usd(toUsdc(m.b), 0)}, pool{' '}
          {usd(toUsdc(m.collateral))}, the pool&rsquo;s most it can lose {usd(toUsdc(m.deposit), 0)}.
          {rolling ? '' : ` Created ${m.created_at ? nyStamp(new Date(Number(m.created_at) * 1000), false) : 'earlier'}.`}
          {m.last_trade_ts && m.last_trade_ts > 0n ? ` Last trade at ${localTime(Number(m.last_trade_ts) * 1000)} your time.` : ''}
        </p>
      </details>
    </div>
  );
}

function PayoffStrip({ now, after, cost }: { now: number[]; after: number[]; cost: number }) {
  const changed = after.some((x, i) => Math.abs(x - now[i]) > 1e-9);
  if (!changed && now.every((x) => x === 0)) return null;
  return (
    <div className="payoff" aria-label="What you get in each range">
      <p className="field-hint">{changed ? `What you get in each range after this buy (you pay ${usd(cost)})` : 'What you get in each range'}</p>
      <div className="payoff-row fig">
        {after.map((x, i) => (
          <span key={i} className={x > 0 ? (changed && x > now[i] ? 'payoff-new' : 'payoff-has') : ''}>
            {x > 0 ? usd(x, x >= 100 ? 0 : 2) : '·'}
          </span>
        ))}
      </div>
    </div>
  );
}
