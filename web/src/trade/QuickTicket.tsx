import '../styles/ticket.css';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../state';
import { Avatar } from '../components/ui/Avatar';
import { Icon } from '../components/ui/Icon';
import { displayName, siteMode } from '../copy';
import { openDate, phaseOf, toUsdc, usd } from '../lib/format';
import { localTime } from '../lib/rolling';
import { maxCostFor } from '../lib/draw';
import { recordTrade } from '../bets/ledger';
import { explainError } from '../status/errors';
import type { MarketSnapshot } from '../lib/types';
import { boughtText, moveText, multipleText, sideQuote, type Side, type SideQuote } from './sides';
import { alreadyBought, feeTrouble, clearPick, heldOn, isInAppBrowser, loadPick, savePick } from './quickPick';
import { describeBuckets } from './ticket';
import { bucketRanges } from '../lib/format';

const CHIPS = [5, 10, 25];


const SLOW_MS = 10_000;

export interface Bought {
  marketId: number;
  side: Side;
  /** Forecast change this buy caused (dollars), measured from the chain when possible. */
  moved: number;
  hash: string;
}

type Stage = { kind: 'idle' } | { kind: 'running'; step: 3 | null; since: number } | { kind: 'changed'; q: SideQuote } | { kind: 'error'; text: string };

/**
 * The first trade in place: tap 1 (Higher / Lower) opens this with $10, tap 2 buys. Account setup
 * and test money start in the background as soon as it opens; the steps are named while they run.
 */
export function QuickTicket({ snap, side, onClose, onDone, resumed }: { snap: MarketSnapshot; side: Side; onClose: () => void; onDone: (b: Bought) => void; resumed?: boolean }) {
  const { client, address, wallet, quick, quickAccount, bump, notify } = useApp();
  const m = snap.market;
  const name = displayName(m.symbol);
  const mode = siteMode(client);
  const practice = mode === 'practice';
  const saved = loadPick();
  const [amount, setAmount] = useState(() => (saved && saved.marketId === m.id && saved.contractId === client.contractId ? saved.amount : 10));
  const [stage, setStage] = useState<Stage>({ kind: 'idle' });
  const [now, setNow] = useState(() => Date.now());
  const inApp = typeof navigator !== 'undefined' && isInAppBrowser(navigator.userAgent);
  const box = useRef<HTMLDivElement>(null);
  const q = useMemo(() => sideQuote(snap, side, amount), [snap, side, amount]);
  const running = stage.kind === 'running';

  // Tap 1: start the account and test money now, so tap 2 only has the buy left.
  useEffect(() => {
    if (client.mode === 'testnet') void quickAccount().catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // The pick survives a reload or a failed step.
  useEffect(() => {
    const prev = loadPick();
    savePick({ contractId: client.contractId, marketId: m.id, side, amount, sentWith: prev?.marketId === m.id && prev.side === side ? prev.sentWith : undefined });
  }, [client.contractId, m.id, side, amount]);
  useEffect(() => {
    box.current?.focus();
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && !running && close();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  });
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [running]);

  const close = () => {
    clearPick();
    onClose();
  };

  const at = localTime(openDate(m).getTime());
  const line = q ? usd(q.line) : '';
  const dir = side === 'higher' ? 'higher' : 'lower';
  const title = practice ? `${name} is ${dir} than ${line} at ${at}` : mode === 'mock' ? `${name} opens ${dir} than ${line}` : `${name} opens ${dir} than ${line}`;
  const movedWhat = practice ? `the crowd’s ${at} price` : 'Monday’s forecast';

  const buy = async (force?: SideQuote, classic = false) => {
    if (running && !classic) return;
    setStage({ kind: 'running', step: null, since: Date.now() });
    setNow(Date.now());
    let user: string | null = null;
    let fresh: MarketSnapshot | null = null;
    let plan: SideQuote | null = force ?? null;
    try {
      user = await quickAccount(classic ? { classic: true } : undefined);
      setStage((s) => (s.kind === 'running' ? { ...s, step: 3 } : s));
      fresh = await client.getMarket(m.id);
      if (phaseOf(fresh.market, Date.now()) !== 'Trading') throw new Error(practice ? 'Bets on this round just closed. The next round is open.' : 'Trading on this market just closed.');
      plan ??= sideQuote(fresh, side, amount);
      if (!plan || !plan.shares.some((x) => x > 0n)) throw new Error('This amount is too small to buy anything.');
      const quote = await client.quoteBuy(m.id, plan.shares);
      // Max-price guard: the payout shown must still hold (within 1%), else ask.
      if (!force && q && (plan.multiple < q.multiple * 0.99 || toUsdc(quote) > amount * 1.01)) {
        setStage({ kind: 'changed', q: plan });
        return;
      }
      // Idempotent: a buy sent before (and maybe answered with an error) may already be on-chain.
      const held = heldOn(await client.position(m.id, user), plan.buckets);
      let hash = '';
      let paid = toUsdc(quote);
      if (!alreadyBought(loadPick(), user, held)) {
        savePick({ contractId: client.contractId, marketId: m.id, side, amount, sentWith: { user, before: held.toString(), at: Date.now() } });
        const r = await client.buy(user, m.id, plan.shares, maxCostFor(quote));
        hash = r.hash;
        if (typeof r.value === 'bigint') paid = toUsdc(r.value);
      }
      await finish(user, fresh, plan, hash, paid);
    } catch (e) {
      // The buy may have landed even though the answer was an error: check before offering a retry.
      try {
        if (user && plan && alreadyBought(loadPick(), user, heldOn(await client.position(m.id, user), plan.buckets))) {
          await finish(user, fresh ?? snap, plan, '', amount);
          return;
        }
      } catch {
        /* fall through to the error */
      }
      // Sponsored fees failing (testnet fee spikes, the sponsor refusing): retry once with the
      // browser's plain test wallet, which pays its own fees from free test XLM.
      // A smart-account setup that fails (its creation costs the sponsor the most) falls back the same way.
      const setupFailed = user === null && (!wallet || wallet.account === 'smart');
      if (!classic && client.mode === 'testnet' && (!wallet || wallet.kind === 'burner') && (feeTrouble(e) || setupFailed)) {
        notify({ kind: 'info', text: 'Stellar testnet fees are unusually high right now, so we switched you to a plain test wallet. Still free.' });
        setStage({ kind: 'idle' });
        await buy(force, true);
        return;
      }
      const ex = explainError(e);
      setStage({ kind: 'error', text: feeTrouble(e) ? 'Stellar testnet fees are unusually high right now. Try again in a minute.' : ex.text });
    }
  };

  const finish = async (user: string, before: MarketSnapshot, plan: SideQuote, hash: string, paid: number) => {
    const after = await client.getMarket(m.id).catch(() => null);
    const moved = after ? after.impliedOpen - before.impliedOpen : plan.forecastAfter - plan.forecastNow;
    recordTrade(client.contractId, user, m.id, paid, { symbol: m.symbol, where: describeBuckets(bucketRanges(m), plan.buckets) });
    clearPick();
    bump();
    // A buy that landed although its answer was an error has no hash here: find it in the events.
    let tx = hash;
    if (!tx && client.recentTrades) {
      const mine = (await client.recentTrades(m.id, 50).catch(() => [])).find((t) => t.kind === 'buy' && t.user === user);
      tx = mine?.txHash ?? '';
    }
    notify({
      kind: 'ok',
      text: boughtText({ amount, name, side, resultAt: practice ? at : mode === 'mock' ? 'the open' : 'Monday’s open (9:30 ET)' }),
      detail: practice ? `You moved the crowd’s ${at} price ${moveText(moved)}.` : `You moved ${name}’s Monday forecast ${moveText(moved)}.`,
      hash: tx || undefined,
      hashLabel: 'View transaction',
      actions: practice ? [{ label: 'How it works ›', href: '#/about' }] : [{ label: 'Who uses this price? ›', href: '#/developers' }],
    });
    onDone({ marketId: m.id, side, moved, hash: tx });
  };

  const raw = stage.kind === 'running' ? (stage.step ?? (quick?.phase === 'money' ? 2 : quick?.phase === 'ready' ? 3 : 1)) : null;
  // The counter only moves forward (a retry inside account setup must not show 2/3 -> 1/3).
  const maxStep = useRef(0);
  if (raw === null) maxStep.current = 0;
  else maxStep.current = Math.max(maxStep.current, raw);
  const step = raw === null ? null : maxStep.current;
  const stepText = step === 1 ? 'Setting up your free account… 1/3' : step === 2 ? 'Adding $1,000 test money… 2/3' : 'Placing your bet… 3/3';
  const slow = stage.kind === 'running' && now - stage.since > SLOW_MS;
  const shown = stage.kind === 'changed' ? stage.q : q;
  const free = client.mode === 'testnet';

  return (
    <div className="qt-wrap">
      <div className="qt-scrim" onClick={() => !running && close()} aria-hidden="true" />
      <div className="qt" role="dialog" aria-modal="true" aria-labelledby="qt-h" ref={box} tabIndex={-1}>
        <span className="qt-handle" aria-hidden="true" />
        <header className="qt-head">
          <Avatar symbol={m.symbol} size="sm" />
          <h2 id="qt-h" className="qt-title">
            {title}
          </h2>
          <button type="button" className="btn btn-ghost btn-sm qt-x" onClick={close} disabled={running} aria-label="Close">
            <Icon name="x" size={16} />
          </button>
        </header>

        {inApp && <p className="notice notice-warn small">Open in your browser to keep your bets. In-app browsers forget your test wallet.</p>}
        {resumed && stage.kind === 'idle' && <p className="muted small">Your pick is saved.</p>}

        <div className="qt-chips" role="group" aria-label="Amount">
          {CHIPS.map((v) => (
            <button key={v} type="button" className="chip qt-chip" aria-pressed={amount === v} disabled={running} onClick={() => (setAmount(v), setStage({ kind: 'idle' }))}>
              ${v}
            </button>
          ))}
        </div>

        <dl className="qt-rows">
          <div>
            <dt>You pay</dt>
            <dd className="num">{usd(amount)}</dd>
          </div>
          <div>
            <dt>You get if right</dt>
            <dd className="num qt-get">
              {shown ? usd(shown.payout) : '–'} <span className="muted small">({shown ? multipleText(shown.multiple) : '–'})</span>
            </dd>
          </div>
        </dl>
        {shown && (
          <p className="qt-move small">
            Your bet moves {movedWhat} to <span className="num">{usd(shown.forecastAfter)}</span>{' '}
            <span className={`num ${shown.forecastAfter >= shown.forecastNow ? 'up' : 'down'}`}>({moveText(shown.forecastAfter - shown.forecastNow)})</span>
          </p>
        )}

        {stage.kind === 'running' && (
          <div className="qt-steps" role="status" aria-live="polite">
            <span className="qt-spin" aria-hidden="true" />
            <span>{stepText}</span>
            {slow && <span className="muted small qt-slow">Stellar testnet is slow, still working.</span>}
          </div>
        )}
        {stage.kind === 'changed' && (
          <div className="notice notice-warn qt-changed" role="alert">
            <p className="grow">Price changed: now pays {multipleText(stage.q.multiple)}.</p>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void buy(stage.q)}>
              Buy anyway
            </button>
          </div>
        )}
        {stage.kind === 'error' && (
          <p className="notice notice-error small" role="alert">
            That didn&rsquo;t go through. {stage.text} Your pick is saved.
          </p>
        )}

        <button type="button" className={`btn btn-lg btn-block qt-buy ${side === 'higher' ? 'btn-up' : 'btn-down'}`} disabled={running || !q || stage.kind === 'changed'} onClick={() => void buy()}>
          {stage.kind === 'error' ? 'Try again' : `Buy $${amount}${free ? ' (fees covered)' : ''}`}
        </button>
        <p className="muted small qt-fine">
          {address ? 'Free test money. What you pay is the most you can lose.' : 'No wallet needed. Free test money.'}
        </p>
      </div>
    </div>
  );
}
