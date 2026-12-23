import '../styles/market.css';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useApp, useNow } from '../state';
import { PythCredit } from '../components/PythCredit';
import { Avatar } from '../components/ui/Avatar';
import { localTime } from '../lib/rolling';
import { maxCostFor } from '../lib/draw';
import { bucketRanges, closeDate, countdown, nyDate, nyStamp, openDate, openUsd, phaseOf, refDate, refUsd, toUsdc, usd } from '../lib/format';
import { copyFor, displayName, marketMode } from '../copy';
import { useTx } from '../status/TxStatus';
import { recordTrade } from '../bets/ledger';
import type { MarketSnapshot } from '../lib/types';
import { ChanceBars } from '../trade/ChanceBars';
import { OutcomeTable } from '../trade/OutcomeTable';
import { TradePanel, type Receipt } from '../trade/TradePanel';
import { SellPanel } from '../trade/SellPanel';
import { ResultPanel } from '../trade/ResultPanel';
import { Activity, Details, Rules } from '../trade/MarketInfo';
import { VerifiedBadge } from '../marks/Verified';
import { PanelSheet, useNarrow } from '../trade/PanelSheet';
import { planSpan, spanBetween } from '../trade/span';
import { buyButton, describeBuckets } from '../trade/ticket';
import { roundTimes, type Schedule } from '../trade/schedule';
import { presetBuckets, type PresetId } from '../trade/presets';
import { applyPick, type PickHow, type Selection } from '../trade/selection';
import { YourBet, useBetOn, useMarkPrice } from '../bets/YourBet';
import { PriceChart } from '../components/PriceChart';
import { pointsSince, useHlLive } from '../lib/hlStore';
import { symbolInfo } from '../lib/symbols';
import { QUICK_PICKS, centsLabel, chanceLabel, openDay, pickFromHash, selectionLabel, settlesLabel } from '../trade/words';

/** "Your $10.00 moves the price: avg 12¢ a share vs 8¢ shown." when the fill is well above the quoted price. */
export function fillWarning(cost: number, payout: number, chance: number, feeBps: number): string | null {
  if (!(payout > 0) || !(cost > 0) || !(chance > 0)) return null;
  const avg = (cost / payout) * 100;
  const shown = chance * (1 + feeBps / 10_000) * 100;
  if (avg <= shown * 1.3) return null;
  return `Your ${usd(cost)} moves the price: avg ${Math.round(avg)}¢ a share vs ${centsLabel(chance, feeBps)} shown. A smaller amount fills closer to it.`;
}

/** "+0.21%" in the up colour, "−0.40%" in the down colour. */
function Move({ from, to }: { from: number; to: number }) {
  if (!(from > 0)) return null;
  const p = ((to - from) / from) * 100;
  if (Math.abs(p) < 0.005) return <span className="mk-move muted">0.00%</span>;
  return <span className={`mk-move ${p > 0 ? 'up' : 'down'}`}>{`${p > 0 ? '+' : '−'}${Math.abs(p).toFixed(2)}%`}</span>;
}

export function MarketDetailPage({ id }: { id: number }) {
  const { client, version, address, balance, connect, notify, feesCovered, run, refreshWallet, setupAccount } = useApp();
  const { runTx, busy: txBusy } = useTx();
  const now = useNow(1000);
  const narrow = useNarrow();
  const [snap, setSnap] = useState<MarketSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [position, setPosition] = useState<bigint[] | null>(null);
  /** null = nothing touched yet (the quick pick from the link, else the expected range). */
  const [sel, setSel] = useState<Selection | null>(null);
  const [preset, setPreset] = useState<PresetId | null>(() => pickFromHash(window.location.hash));
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [justBought, setJustBought] = useState(false);
  const [budget, setBudget] = useState('10');
  const [quoted, setQuoted] = useState<{ key: string; amount: bigint } | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [checking, setChecking] = useState(false);
  const [sheet, setSheet] = useState(false);
  const amountRef = useRef<HTMLInputElement>(null);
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

  const bet = useBetOn(id);
  const mark = useMarkPrice(snap);
  const coin = snap && marketMode(client, snap.market) === 'practice' ? symbolInfo(snap.market.symbol, client.deployments).hlCoin : undefined;
  const hl = useHlLive(coin);
  const phase = snap ? phaseOf(snap.market, now) : null;
  const budgetNum = Math.max(0, Number(budget) || 0);
  const ref = snap ? refUsd(snap.market) : 0;
  const fromLink = snap && preset ? presetBuckets(snap.market.edges_bps, preset).buckets : [];
  // Nothing is picked until the person picks (or a link says Higher / Lower).
  const picked = sel?.selected ?? fromLink;

  const plan = useMemo(() => {
    if (!snap || phase !== 'Trading' || !picked.length) return null;
    return planSpan(snap.market, picked, budgetNum);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snap, budgetNum, phase, picked.join(',')]);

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
    }, 300);
    return () => {
      clearTimeout(t);
      setQuoting(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sharesKey, client, id, version]);
  const quote = quoted && quoted.key === sharesKey ? quoted.amount : null;

  if (error && !snap) {
    return (
      <div className="container mk">
        <div className="card mk-error" role="alert">
          <p>
            <strong>Couldn&rsquo;t load this market.</strong>
          </p>
          <p className="muted">It may not exist, or the network is slow.</p>
          <p>
            <button className="btn btn-secondary btn-sm" onClick={() => void load()}>
              Try again
            </button>{' '}
            <a className="btn btn-ghost btn-sm" href="#/">
              All markets
            </a>
          </p>
        </div>
      </div>
    );
  }
  if (!snap) {
    return (
      <div className="container mk" role="status" aria-label="Loading market">
        <div className="skeleton mk-skel-title" />
        <div className="mk-grid">
          <div className="skeleton mk-skel-main" />
          <div className="skeleton mk-skel-panel" />
        </div>
      </div>
    );
  }

  const m = snap.market;
  const startMs = m.created_at ? Number(m.created_at) * 1000 : refDate(m).getTime();
  const cmode = marketMode(client, m);
  const copy = copyFor(cmode);
  const practice = cmode === 'practice';
  const name = displayName(m.symbol);
  const schedule = client.deployments?.schedule as Schedule | undefined;
  const times = roundTimes(snap, schedule);
  const ranges = bucketRanges(m);
  const nb = ranges.length;
  const trading = phase === 'Trading';
  const settled = phase === 'Settled';
  const buyKey = `buy:${m.id}`;
  const busy = txBusy(buyKey) || checking;
  const tradeBuckets = plan ? plan.shares.map((s, i) => (s > 0n ? i : -1)).filter((i) => i >= 0) : [];
  const selText = selectionLabel(ranges, picked);
  const heldAny = !!position && position.some((x) => x > 0n);
  const quoteUsd = quote !== null ? toUsdc(quote) : null;
  const balanceUsd = balance === null ? null : balance < 0n ? 0 : toUsdc(balance);
  const button = buyButton({
    busy,
    justBought,
    budget: budgetNum,
    hasTrade,
    draw: false,
    allPicked: picked.length >= nb,
    quote: quoteUsd,
    signedIn: !!address,
    balance: address ? balanceUsd : null,
  });
  const chance = plan?.chance ?? picked.reduce((a, i) => a + (snap.odds[i] ?? 0), 0);
  const payout = plan && hasTrade ? toUsdc(plan.shares[tradeBuckets[0]]) : 0;
  const cost = quoteUsd ?? plan?.estCost ?? 0;

  // Titles: the question, short. Practice rounds name a time of day in the viewer's zone.
  const at = localTime(times.priceAt);
  const day = cmode === 'mock' ? 'Monday' : openDay(openDate(m));
  const shortDate = nyDate(openDate(m), { weekday: 'short', day: 'numeric', month: 'short' });
  const title = practice
    ? settled
      ? `Where did ${name} end at ${at}?`
      : `Where will ${name} be at ${at}?`
    : cmode === 'replay'
      ? `Where did ${name} open on ${shortDate}?`
      : settled
        ? `Where did ${name} open on ${day}?`
        : `Where will ${name} open on ${day}?`;
  const settlesText = practice ? `${at} your time` : cmode === 'mock' ? 'Simulated' : settlesLabel(openDate(m));
  const closesText = practice ? localTime(closeDate(m).getTime()) : nyStamp(closeDate(m), false);
  const rulesWhen = practice ? at : cmode === 'mock' ? 'the simulated open' : `09:30 ET on ${shortDate}`;

  const resetAfterPick = () => {
    setReceipt(null);
    setPreset(null);
  };
  const onPick = (i: number, how: PickHow) => {
    resetAfterPick();
    setSel((s) => applyPick(s ?? { selected: picked, anchor: picked.length === 1 ? picked[0] : null }, i, how, nb));
  };
  const onPreset = (p: PresetId) => {
    const b = presetBuckets(m.edges_bps, p).buckets;
    setReceipt(null);
    setPreset(p);
    setSel({ selected: b, anchor: null });
  };
  const onRowBuy = (i: number) => {
    onPick(i, 'single');
    if (narrow) setSheet(true);
    else amountRef.current?.focus();
  };

  const fund = () => {
    if (!address) return;
    if (client.mode === 'mock') {
      if (client.faucet) void run('Get 1,000 test dollars', () => client.faucet!(address)).then(refreshWallet);
    } else void setupAccount();
  };

  const buy = async () => {
    if (button.fund) return fund();
    if (!plan || !hasTrade || quote === null || busy) return;
    const user = address ?? (await connect({ continuing: true }));
    if (!user) return;
    const shares = plan.shares;
    const key = sharesKey;
    const where = describeBuckets(ranges, tradeBuckets);
    const label = selectionLabel(ranges, tradeBuckets);
    setChecking(true);
    let fresh: bigint;
    try {
      // Re-check just before confirming. If the price moved past the 1% guard, show the new price
      // and let the person decide, rather than sending a different amount.
      fresh = await client.quoteBuy(id, shares);
    } catch {
      setChecking(false);
      notify({ kind: 'error', text: 'Couldn’t get a fresh price. Nothing was charged.' });
      return;
    }
    setChecking(false);
    if (fresh > maxCostFor(quote)) {
      setQuoted({ key, amount: fresh });
      notify({ kind: 'info', text: `Price moved to ${usd(toUsdc(fresh))}. Nothing was bought. Check it and buy again.` });
      return;
    }
    const cap = maxCostFor(quote);
    const paidOf = (r: { value?: bigint | number }) => toUsdc(typeof r.value === 'bigint' ? r.value : BigInt(r.value ?? quote));
    await runTx({
      verb: 'Buy',
      what: `${usd(toUsdc(quote))} of ${label}`,
      key: buyKey,
      run: () => client.buy(user, id, shares, cap),
      done: (r) => `Bought ${usd(paidOf(r))} of ${label} on ${name}.`,
      onDone: (r) => {
        const paid = paidOf(r);
        recordTrade(client.contractId, user, id, paid, { symbol: m.symbol, where });
        setReceipt({ text: `Bought ${usd(paid)} of ${label}`, hash: r.hash, testnet: client.mode === 'testnet' });
        setSel({ selected: [], anchor: null });
        setPreset(null);
        setJustBought(true);
        timers.current.push(window.setTimeout(() => setJustBought(false), 2500));
      },
    });
  };

  // Higher / Lower bets are shown once, in the card above; only exact ranges are marked on their rows.
  const sideBuckets = new Set((bet?.legs ?? []).filter((l) => l.kind !== 'range').flatMap((l) => l.buckets));
  const rowPosition = position ? position.map((s, i) => (sideBuckets.has(i) ? 0n : s)) : null;
  const contiguous = picked.length > 0 && picked.every((x, k) => k === 0 || x === picked[k - 1] + 1);
  const panel = trading ? (
    <TradePanel
      selection={selText}
      chance={chance}
      budget={budget}
      setBudget={(v) => {
        setReceipt(null);
        setBudget(v);
      }}
      balance={address ? balanceUsd : null}
      quote={quoting ? null : quoteUsd}
      estCost={plan?.estCost ?? 0}
      payout={payout}
      feeBps={m.fee_bps}
      button={button}
      onBuy={() => void buy()}
      receipt={receipt}
      onAnother={() => {
        setReceipt(null);
        setSel(null);
      }}
      warn={picked.length >= nb ? 'Every range is picked, so you can only lose the fee.' : hasTrade && payout <= cost + 0.005 ? 'Payout is not more than you pay.' : fillWarning(cost, payout, chance, m.fee_bps)}
      feesCovered={feesCovered}
      sell={heldAny && position ? <SellPanel market={m} position={position} /> : undefined}
      amountRef={amountRef}
    />
  ) : (
    <ResultPanel snap={snap} phase={phase!} position={position} priceAt={times.priceAt} />
  );

  return (
    <div className="container mk">
      <a className="mk-back" href="#/">
        <span aria-hidden="true">←</span> Markets
      </a>

      <header className="mk-head">
        <Avatar symbol={m.symbol} size="lg" />
        <div className="mk-head-text">
          <h1 className="mk-title">{title}</h1>
          <p className="mk-sub muted">
            {name !== m.symbol ? `${name} · ` : ''}
            {practice ? 'Practice' : cmode === 'replay' ? `Replay of ${shortDate}: the open is already known` : cmode === 'mock' ? 'Offline demo' : 'Testnet'}
          </p>
        </div>
        {settled && <VerifiedBadge market={m} />}
        <span className={`pill ${trading ? 'pill-live' : 'pill-muted'} mk-pill`}>
          {trading
            ? `Closes in ${countdown(closeDate(m).getTime() - now)}`
            : phase === 'Closed'
              ? 'Awaiting price'
              : settled
                ? 'Settled'
                : 'Called off'}
        </span>
      </header>

      <div className="mk-grid">
        <div className="mk-main">
          {bet && (
            <section className="card mk-yours" aria-label="Your position">
              <YourBet bet={bet} mark={mark} practice={practice} closed={!trading} />
            </section>
          )}
          {coin && (
            <section className="card mk-live" aria-label={`${name} live price`}>
              <div className="mk-live-head">
                <span className="stat-label">Live price</span>
                <span className="mk-live-num num">{hl.price !== null ? usd(hl.price) : '–'}</span>
                {hl.price !== null && <Move from={ref} to={hl.price} />}
                <span className="muted small">Hyperliquid {symbolInfo(m.symbol, client.deployments).note ?? ''}, 24/7</span>
              </div>
              <PriceChart
                points={pointsSince(hl.candles, startMs - 10 * 60_000)}
                line={ref}
                lineLabel={bet && bet.legs.length === 1 && bet.legs[0].kind !== 'range' ? `Your line (${bet.legs[0].short})` : 'Start'}
                from={startMs - 10 * 60_000}
                to={times.priceAt}
                markers={[
                  { at: startMs, label: 'Opened' },
                  { at: closeDate(m).getTime(), label: 'Bets close' },
                ]}
                height={200}
                label={`${name} price this round against the start price`}
              />
            </section>
          )}
          <section className="card mk-chart" aria-label="Prices and chances">
            <div className="stats mk-stats">
              <div className="stat">
                <span className="stat-label">{copy.refLabel === 'Start price' ? 'Start' : copy.refLabel}</span>
                <span className="stat-value">{usd(ref)}</span>
              </div>
              {settled ? (
                <div className="stat">
                  <span className="stat-label">{practice ? 'Ended at' : 'Opened at'}</span>
                  <span className="stat-value">
                    {usd(openUsd(m))} <Move from={ref} to={openUsd(m)} />
                  </span>
                </div>
              ) : (
                <div className="stat">
                  <span className="stat-label">{practice ? 'Expected' : 'Expected open'}</span>
                  <span className="stat-value">
                    {usd(snap.impliedOpen)} <Move from={ref} to={snap.impliedOpen} />
                  </span>
                </div>
              )}
              <div className="stat">
                <span className="stat-label">{settled ? 'Settled' : 'Settles'}</span>
                <span className="stat-value mk-stat-sm">{settlesText}</span>
              </div>
            </div>
            <ChanceBars
              market={m}
              odds={snap.odds}
              selected={trading ? picked : []}
              winning={settled ? m.winning : null}
              refLabel={copy.refLabel === 'Start price' ? 'Start' : 'Fri close'}
              onPick={trading ? (i, extend) => onPick(i, extend ? 'extend' : 'single') : undefined}
            />
            <PythCredit what="Prices" />
          </section>

          <section className="card mk-outcomes" aria-labelledby="oc-h">
            <div className="mk-outcomes-head">
              <h2 id="oc-h" className="mk-sec-title">
                {trading ? 'Pick a range' : 'Ranges'}
              </h2>
              {trading && (
                <div className="segmented" role="group" aria-label="Quick picks">
                  {QUICK_PICKS.map((q) => {
                    const p = presetBuckets(m.edges_bps, q.id);
                    return (
                      <button
                        key={q.id}
                        type="button"
                        className={`seg${q.id === 'higher' ? ' seg-up' : q.id === 'lower' ? ' seg-down' : ''}`}
                        aria-pressed={preset === q.id}
                        disabled={!p.buckets.length}
                        title={p.definition}
                        onClick={() => onPreset(q.id)}
                      >
                        {q.label}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
            <OutcomeTable
              market={m}
              odds={snap.odds}
              selected={trading ? picked : []}
              onPick={onPick}
              onBuy={onRowBuy}
              position={rowPosition}
              winning={settled ? m.winning : null}
              trading={trading}
            />
            {trading && (
              <>
                <p className="mk-hint muted">
                  <span className="mk-hint-mouse">Shift-click or drag to pick several ranges. Each pays the same.</span>
                  <span className="mk-hint-touch">Tap ○ to add ranges. Each pays the same.</span>
                </p>
                <details className="mk-adv">
                  <summary>Pick by price</summary>
                  <div className="mk-adv-row">
                    <label>
                      <span className="tp-label">From</span>
                      <select
                        className="input"
                        value={contiguous ? picked[0] : ''}
                        onChange={(e) => {
                          const lo = Number(e.target.value);
                          resetAfterPick();
                          setSel({ selected: spanBetween(lo, contiguous ? Math.max(lo, picked[picked.length - 1]) : lo), anchor: lo });
                        }}
                      >
                        {!contiguous && <option value="">Pick…</option>}
                        {ranges.map((r) => (
                          <option key={r.index} value={r.index}>
                            {r.loUsd === null ? 'Lowest' : usd(r.loUsd)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      <span className="tp-label">To</span>
                      <select
                        className="input"
                        value={contiguous ? picked[picked.length - 1] : ''}
                        onChange={(e) => {
                          const hi = Number(e.target.value);
                          resetAfterPick();
                          setSel({ selected: spanBetween(contiguous ? Math.min(hi, picked[0]) : hi, hi), anchor: hi });
                        }}
                      >
                        {!contiguous && <option value="">Pick…</option>}
                        {ranges.map((r) => (
                          <option key={r.index} value={r.index}>
                            {r.hiUsd === null ? 'Highest' : usd(r.hiUsd)}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                </details>
              </>
            )}
          </section>

          {cmode === 'live' && (
            <a className="hero-chip mk-chip" href="#/developers">
              Live on Stellar: lending apps read this market&rsquo;s forecast ›
            </a>
          )}
          <Rules name={name} mode={cmode} when={rulesWhen} closes={closesText} feeBps={m.fee_bps} />
          <Activity snap={snap} />
          <Details snap={snap} phase={phase!} />
        </div>

        <PanelSheet
          open={sheet}
          setOpen={setSheet}
          title={trading ? 'Trade' : 'Your result'}
          action={trading ? 'Buy' : 'View'}
          peek={
            trading ? (
              selText ? (
                <>
                  <strong>{selText}</strong> <span className="muted">{chanceLabel(chance)}</span>
                </>
              ) : (
                <span className="muted">Pick a range</span>
              )
            ) : (
              <strong>{settled ? 'Settled' : phase === 'Closed' ? 'Trading closed' : 'Called off'}</strong>
            )
          }
        >
          {panel}
        </PanelSheet>
      </div>
    </div>
  );
}
