import '../wallet/wallet.css';
import { useEffect, useId, useRef, useState } from 'react';
import { useApp } from '../state';
import { phaseOf, txUrl } from '../lib/format';
import type { MarketSnapshot } from '../lib/types';
import { progressLabel, STEP_ORDER, STEP_TEXT, type StepStatus } from './machine';
import { FeesCovered } from '../wallet/FeesCovered';

const STATE: Record<StepStatus, string> = { pending: 'Waiting', running: 'Working…', done: 'Done', skipped: 'Done', error: 'Failed' };

/** Practice symbols read as names (same rule as copy/displayName): SYNTH_A is "Practice stock A". */
const roundName = (symbol: string) => {
  const m = /^(SYNTH|DEMO)[_-]?([A-Z0-9]+)$/i.exec(symbol);
  return m ? `${m[1].toUpperCase() === 'SYNTH' ? 'Practice' : 'Demo'} stock ${m[2].toUpperCase()}` : symbol;
};

/** The round to send a new trader to: the one trading longest from now. */
function pickOpenRound(list: MarketSnapshot[], now: number): MarketSnapshot | null {
  const open = list.filter((x) => phaseOf(x.market, now) === 'Trading');
  open.sort((a, b) => Number(b.market.close_ts - a.market.close_ts));
  return open[0] ?? null;
}

/**
 * Account setup: progress ("Setting up your account 1/2…"), then a success screen that points at a
 * round you can trade right now. A native modal <dialog>: focus stays inside, Escape closes it
 * (except while a step is running), and it is named by its heading.
 */
export function OnboardingDialog() {
  const { onboarding: s, closeOnboarding, setupAccount, wallet, client } = useApp();
  const ref = useRef<HTMLDialogElement>(null);
  const primary = useRef<HTMLAnchorElement>(null);
  const titleId = useId();
  const [round, setRound] = useState<MarketSnapshot | null | undefined>(undefined);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (s && !d.open) d.showModal();
    if (!s && d.open) d.close();
  }, [s]);

  // When setup finishes, look for a round that is trading now.
  const done = !!s?.done;
  useEffect(() => {
    if (!done) return setRound(undefined);
    let live = true;
    client
      .listMarkets()
      .then((list) => live && setRound(pickOpenRound(list, Date.now())))
      .catch(() => live && setRound(null));
    return () => {
      live = false;
    };
  }, [done, client]);
  useEffect(() => {
    if (done && round !== undefined) primary.current?.focus();
  }, [done, round]);

  const busy = !!s && !s.done && !s.error;
  const close = () => ref.current?.close();
  const dripped = s?.steps.drip.status === 'done';
  const smart = !!s?.order.includes('deploy');

  return (
    <dialog
      ref={ref}
      className="dialog onboard"
      aria-labelledby={titleId}
      aria-busy={busy}
      onCancel={(e) => busy && e.preventDefault()}
      onClose={closeOnboarding}
    >
      {done ? (
        <>
          <h2 id={titleId} className="dialog-title">You're set</h2>
          <p className="onboard-done">
            {dripped ? '1,000 test dollars are in your account.' : 'Your account is ready and already holds test dollars.'}{' '}
            {smart ? 'Network fees are covered, so every dollar goes to your bets.' : ''}
          </p>
          {round === undefined ? (
            <p className="onboard-note" aria-live="polite">
              Looking for a round you can trade now…
            </p>
          ) : round ? (
            <p className="onboard-note">
              {roundName(round.market.symbol)} is trading now. Trading stops at{' '}
              {new Date(Number(round.market.close_ts) * 1000).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })} your time.
            </p>
          ) : (
            <p className="onboard-note">Nothing is trading this minute. The markets page shows when the next round opens.</p>
          )}
          <div className="dialog-foot">
            <a ref={primary} className="btn btn-act" href={round ? `#/market/${round.market.id}` : '#/'} onClick={close}>
              {round ? `Trade ${roundName(round.market.symbol)}` : 'See the markets'}
            </a>
            <button className="btn btn-calm" onClick={close}>
              Look around first
            </button>
          </div>
          {stepList()}
        </>
      ) : (
        <>
          <h2 id={titleId} className="dialog-title" aria-live="polite">
            {s ? progressLabel(s) : ''}
          </h2>
          {busy && wallet?.prompts && (
            <p className="onboard-note">{wallet.kind === 'passkey' ? 'Confirm with your passkey when your device asks.' : `Approve each step in ${wallet.label} when it asks.`}</p>
          )}
          {stepList()}
          {smart && <FeesCovered />}
          <div className="dialog-foot">
            {s?.error && (
              <button className="btn btn-act" onClick={() => void setupAccount()}>
                Try again
              </button>
            )}
            <button className="btn btn-calm" disabled={busy} onClick={close}>
              Close
            </button>
          </div>
        </>
      )}
    </dialog>
  );

  function stepList() {
    const order = s?.order ?? STEP_ORDER;
    return (
      <ol className={`onboard-steps${done ? ' is-done' : ''}`} aria-label="Setup steps">
        {order.map((id) => {
          const st = s?.steps[id] ?? { status: 'pending' as const };
          return (
            <li key={id} className={`onboard-step is-${st.status}`}>
              <span className="onboard-state">{STATE[st.status]}</span>
              <div>
                <strong>{STEP_TEXT[id].title}</strong>
                {st.detail && <span className="onboard-detail">{st.detail}</span>}
                {st.hash && (
                  <a href={txUrl(st.hash)} target="_blank" rel="noreferrer" className="onboard-tx">
                    View transaction
                  </a>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    );
  }
}
