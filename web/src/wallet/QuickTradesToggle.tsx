import './wallet.css';
import { useApp } from '../state';
import { WIcon } from './icons';

const fmtUntil = (ms: number) => new Date(ms).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' });

/**
 * Quick trades: an optional session key (up to $100, until Monday 09:30 New York) so passkey
 * accounts can buy without a prompt each time. Turning it on or off is two small transactions
 * signed by the owner. Shown for passkey accounts only (other sign-ins already skip prompts),
 * unless `showForSilent` is set or it is already on.
 */
export function QuickTradesToggle({ showForSilent = false }: { showForSilent?: boolean }) {
  const { quickTrades: q, setQuickTrades, wallet } = useApp();
  if (q.status === 'unavailable') return null;
  if (!showForSilent && wallet?.kind !== 'passkey' && q.status !== 'on') return null;
  const on = q.status === 'on';
  return (
    <label className={`wb-switch${on ? ' is-on' : ''}`}>
      <WIcon name="zap" size={18} />
      <span className="wb-switch-text">
        <span>Quick trades</span>
        <span className="muted small">
          {q.busy
            ? wallet?.kind === 'passkey'
              ? 'Confirm twice with your passkey'
              : 'Saving…'
            : on && q.untilMs
              ? `On until ${fmtUntil(q.untilMs)}, up to $100`
              : 'No prompts, up to $100, until Monday'}
        </span>
      </span>
      <input type="checkbox" role="switch" className="wb-switch-input" checked={on} disabled={q.busy} aria-busy={q.busy} onChange={(e) => void setQuickTrades(e.target.checked)} />
    </label>
  );
}
