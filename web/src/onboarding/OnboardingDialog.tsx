import '../wallet/wallet.css';
import { useEffect, useId, useRef, useState } from 'react';
import { useApp } from '../state';
import { phaseOf, txUrl } from '../lib/format';
import type { MarketSnapshot } from '../lib/types';
import { progressLabel, STEP_ORDER, STEP_TEXT, type StepStatus } from './machine';
import { FeesCovered } from '../wallet/FeesCovered';
import { displayName } from '../copy';
import { WIcon } from '../wallet/icons';

const STATE: Record<StepStatus, string> = { pending: 'Waiting', running: 'In progress', done: 'Done', skipped: 'Done', error: 'Failed' };

/** The market to send a new trader to: the one trading longest from now. */
function pickOpenRound(list: MarketSnapshot[], now: number): MarketSnapshot | null {
  const open = list.filter((x) => phaseOf(x.market, now) === 'Trading');
  open.sort((a, b) => Number(b.market.close_ts - a.market.close_ts));
  return open[0] ?? null;
}

/**
 * Account setup as a small checklist ("Setting up your account 1/2…"), then "You're set" with one
 * button to a market you can trade now. A native modal <dialog>: focus stays inside, Escape closes
 * it (except while a step is running), and it is named by its heading.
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
    <dialog ref={ref} className="modal ob" aria-labelledby={titleId} aria-busy={busy} onCancel={(e) => busy && e.preventDefault()} onClose={closeOnboarding}>
      {done ? (
        <>
          <div className="ob-done">
            <span className="ob-check" aria-hidden="true">
              <WIcon name="check" size={28} />
            </span>
            <h2 id={titleId} className="modal-title">
              You&rsquo;re set
            </h2>
            <p className="ob-amount num">{dripped ? '+$1,000.00' : 'Ready to trade'}</p>
            <p className="muted">{dripped ? 'Test dollars added to your account.' : 'Your account already holds test dollars.'}</p>
          </div>
          <div className="ob-actions">
            <a ref={primary} className="btn btn-primary btn-lg btn-block" href={round ? `#/market/${round.market.id}` : '#/'} onClick={close}>
              {round === undefined ? 'Finding a market…' : round ? `Trade ${displayName(round.market.symbol)}` : 'See markets'}
            </a>
            <button className="btn btn-ghost btn-block" onClick={close}>
              Later
            </button>
          </div>
          {smart && <FeesCovered className="ob-fees" />}
        </>
      ) : (
        <>
          <div className="modal-head">
            <h2 id={titleId} className="modal-title" aria-live="polite">
              {s ? progressLabel(s) : ''}
            </h2>
            <button type="button" className="modal-close" aria-label="Close" disabled={busy} onClick={close}>
              <WIcon name="x" size={18} />
            </button>
          </div>
          {busy && wallet?.prompts && (
            <p className="ob-note">{wallet.kind === 'passkey' ? 'Confirm with your passkey when asked.' : `Approve each step in ${wallet.label}.`}</p>
          )}
          <ol className="ob-steps" aria-label="Setup steps">
            {(s?.order ?? STEP_ORDER).map((id) => {
              const st = s?.steps[id] ?? { status: 'pending' as const };
              return (
                <li key={id} className={`ob-step is-${st.status}`}>
                  <span className="ob-mark" aria-hidden="true">
                    {st.status === 'done' || st.status === 'skipped' ? <WIcon name="check" size={14} /> : st.status === 'error' ? <WIcon name="x" size={14} /> : null}
                  </span>
                  <span className="ob-text">
                    <span className="ob-title">{STEP_TEXT[id].title}</span>
                    {st.status === 'error' && st.detail ? <span className="ob-err">{st.detail}</span> : <span className="sr-only">{STATE[st.status]}</span>}
                  </span>
                  {st.hash && (
                    <a href={txUrl(st.hash)} target="_blank" rel="noreferrer" className="ob-tx" aria-label={`${STEP_TEXT[id].title}: view transaction`}>
                      <WIcon name="external" size={14} />
                    </a>
                  )}
                </li>
              );
            })}
          </ol>
          {s?.error && (
            <div className="ob-actions">
              <button className="btn btn-primary btn-block" onClick={() => void setupAccount()}>
                Try again
              </button>
            </div>
          )}
          {smart && <FeesCovered className="ob-fees" />}
        </>
      )}
    </dialog>
  );
}
