import './wallet.css';
import { useApp } from '../state';

const fmtUntil = (ms: number) =>
  new Date(ms).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });

/**
 * "Trade without confirming each time": an optional session key with a $100 cap that expires at
 * the Monday bell (09:30 New York). Only for smart accounts. Turning it on or off is two small
 * transactions signed by the account owner (two passkey prompts for passkey users).
 * Meant for the wallet menu and, compactly, next to the trade button. Shown for passkey accounts
 * only unless `showForSilent` is set.
 */
export function QuickTradesToggle({ compact = false, showForSilent = false }: { compact?: boolean; showForSilent?: boolean }) {
  const { quickTrades: q, setQuickTrades, wallet } = useApp();
  if (q.status === 'unavailable') return null;
  // Google/email and demo accounts already sign without a prompt: the toggle would change nothing
  // they can see, so it is shown only for passkeys (or when it is already on).
  if (!showForSilent && wallet?.kind !== 'passkey' && q.status !== 'on') return null;
  const on = q.status === 'on';
  const passkey = wallet?.kind === 'passkey';
  return (
    <div className={`aa-quick${on ? ' is-on' : ''}${compact ? ' is-compact' : ''}`}>
      <label className="aa-quick-row">
        <input type="checkbox" role="switch" checked={on} disabled={q.busy} aria-busy={q.busy} onChange={(e) => void setQuickTrades(e.target.checked)} />
        <span>
          <strong>Quick trades</strong>
          {on && q.untilMs ? (
            <span className="aa-quick-detail">On until {fmtUntil(q.untilMs)}, for up to $100 of test dollars in total.</span>
          ) : (
            <span className="aa-quick-detail">Buy without confirming each time, up to $100 of test dollars, until Monday 09:30 New York.</span>
          )}
        </span>
      </label>
      {!compact && (
        <p className="aa-quick-note">
          {q.busy
            ? passkey
              ? 'Confirm twice with your passkey.'
              : 'Saving to your account…'
            : on
              ? 'A key kept in this browser approves your Weekend Bell trades. It can spend at most $100 of test dollars, and it stops working at the Monday bell. You can turn it off any time.'
              : passkey
                ? 'Turning it on takes two passkey confirmations. After that, trades go through with one click.'
                : 'Your sign-in already approves trades without pop-ups, so this changes little for you.'}
        </p>
      )}
    </div>
  );
}
