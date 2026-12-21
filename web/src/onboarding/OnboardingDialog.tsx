import { useEffect, useRef } from 'react';
import { useApp } from '../state';
import { txUrl } from '../lib/format';
import { progressLabel, STEP_ORDER, STEP_TEXT, type StepStatus } from './machine';
import { FeesCovered } from '../wallet/FeesCovered';

const MARK: Record<StepStatus, string> = { pending: '○', running: '◌', done: '✓', skipped: '✓', error: '!' };

/** Progress for the one-click test-account setup: "Setting up your test account 1/3…". */
export function OnboardingDialog() {
  const { onboarding: s, closeOnboarding, setupAccount, wallet } = useApp();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (s && !d.open) d.showModal();
    if (!s && d.open) d.close();
  }, [s]);

  const busy = !!s && !s.done && !s.error;
  return (
    <dialog
      ref={ref}
      className="dialog onboard"
      aria-busy={busy}
      onCancel={(e) => busy && e.preventDefault()}
      onClose={closeOnboarding}
    >
      <h2 aria-live="polite">{s ? progressLabel(s) : ''}</h2>
      {busy && wallet?.prompts && (
        <p className="muted">{wallet.kind === 'passkey' ? 'Confirm with your passkey when your device asks.' : `Approve each step in ${wallet.label} when it asks.`}</p>
      )}
      <ol className="onboard-steps">
        {(s?.order ?? STEP_ORDER).map((id) => {
          const st = s?.steps[id] ?? { status: 'pending' as const };
          return (
            <li key={id} className={`onboard-step is-${st.status}`}>
              <span className="onboard-mark" aria-hidden="true">
                {MARK[st.status]}
              </span>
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
      {s?.order.includes('deploy') && <FeesCovered />}
      <div className="dialog-foot">
        {s?.error && (
          <button className="btn btn-brass" onClick={() => void setupAccount()}>
            Try again
          </button>
        )}
        <button className="btn btn-quiet" disabled={busy} onClick={() => ref.current?.close()}>
          {s?.done ? 'Start trading' : 'Close'}
        </button>
      </div>
    </dialog>
  );
}
