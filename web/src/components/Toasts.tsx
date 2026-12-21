import { useApp } from '../state';
import { txUrl } from '../lib/format';
import { txSentence, useTx, type TxItem } from '../status/TxStatus';

function Receipt({ hash }: { hash: string }) {
  const { client } = useApp();
  return client.mode === 'testnet' ? (
    <a className="status-link" href={txUrl(hash)} target="_blank" rel="noreferrer">
      View receipt
    </a>
  ) : (
    <span className="status-link">Simulated, nothing sent</span>
  );
}

/** One toast per transaction, updated in place (markup per the design spec's status toast). */
function TxToast({ t }: { t: TxItem }) {
  const { dismissTx } = useTx();
  const settled = t.phase === 'done' || t.phase === 'failed';
  return (
    <div className="status-toast" data-state={t.phase} role={t.phase === 'failed' ? 'alert' : undefined} aria-busy={!settled}>
      <span className="status-glyph" aria-hidden="true" />
      <div className="status-main">
        <p className="status-title">{txSentence(t)}</p>
        {t.error && t.error.raw !== t.error.text && (
          <details className="status-body details">
            <summary>What the network said</summary>
            <p>{t.error.raw}</p>
          </details>
        )}
        {(t.hash || t.retry) && (
          <div className="status-actions">
            {t.retry && (
              <button type="button" className="btn btn-calm btn-sm" onClick={t.retry}>
                Try again
              </button>
            )}
            {t.hash && <Receipt hash={t.hash} />}
          </div>
        )}
      </div>
      {settled && (
        <button type="button" className="status-x" onClick={() => dismissTx(t.id)} aria-label="Dismiss">
          ×
        </button>
      )}
    </div>
  );
}

/** Transaction toasts, then the app's other notices, in one polite live region. */
export function Toasts() {
  const { toasts, dismiss } = useApp();
  const { items } = useTx();
  return (
    <div className="toast-stack" aria-live="polite" aria-relevant="additions text">
      {items.map((t) => (
        <TxToast key={`tx${t.id}`} t={t} />
      ))}
      {toasts.map((t) => (
        <div key={t.id} className="status-toast" data-state={t.kind === 'ok' ? 'done' : t.kind === 'error' ? 'failed' : 'info'} role={t.kind === 'error' ? 'alert' : undefined}>
          <span className="status-glyph" aria-hidden="true" />
          <div className="status-main">
            <p className="status-title">{t.text}</p>
            {t.hash && (
              <div className="status-actions">
                <Receipt hash={t.hash} />
              </div>
            )}
          </div>
          <button type="button" className="status-x" onClick={() => dismiss(t.id)} aria-label="Dismiss">
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
