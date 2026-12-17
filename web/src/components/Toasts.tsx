import { useApp } from '../state';
import { txUrl } from '../lib/format';

export function Toasts() {
  const { toasts, dismiss, client } = useApp();
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast toast-${t.kind}`}>
          <p>{t.text}</p>
          {t.hash &&
            (client.mode === 'testnet' ? (
              <a href={txUrl(t.hash)} target="_blank" rel="noreferrer">
                View transaction on stellar.expert
              </a>
            ) : (
              <span className="muted small">Simulated transaction {t.hash.slice(0, 10)}…</span>
            ))}
          <button className="toast-x" onClick={() => dismiss(t.id)} aria-label="Dismiss">
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
