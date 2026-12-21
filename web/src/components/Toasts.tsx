import { useApp } from '../state';
import { txUrl } from '../lib/format';
import { txSentence, useTx, type TxItem } from '../status/TxStatus';

const GLYPH: Record<TxItem['phase'], string> = { confirm: '…', sending: '…', done: '✓', failed: '!' };

function Receipt({ hash }: { hash: string }) {
  const { client } = useApp();
  return client.mode === 'testnet' ? (
    <a href={txUrl(hash)} target="_blank" rel="noreferrer">
      View receipt
    </a>
  ) : (
    <span className="muted small">Simulated, nothing sent</span>
  );
}

function TxToast({ t }: { t: TxItem }) {
  const { dismissTx } = useTx();
  const settled = t.phase === 'done' || t.phase === 'failed';
  return (
    <div className={`toast toast-tx is-${t.phase}`} role={t.phase === 'failed' ? 'alert' : undefined} aria-busy={!settled}>
      <span className="toast-glyph" aria-hidden="true">
        {GLYPH[t.phase]}
      </span>
      <div className="toast-body">
        <p>{txSentence(t)}</p>
        {(t.hash || t.retry || t.error) && (
          <p className="toast-actions">
            {t.retry && (
              <button className="btn btn-small btn-quiet" onClick={t.retry}>
                Try again
              </button>
            )}
            {t.hash && <Receipt hash={t.hash} />}
          </p>
        )}
        {t.error && t.error.raw !== t.error.text && (
          <details className="toast-raw small">
            <summary>What the network said</summary>
            <p className="muted">{t.error.raw}</p>
          </details>
        )}
      </div>
      {settled && (
        <button className="toast-x" onClick={() => dismissTx(t.id)} aria-label="Dismiss">
          ×
        </button>
      )}
    </div>
  );
}

/** Transaction status toasts, then the app's other notices, in one polite live region. */
export function Toasts() {
  const { toasts, dismiss } = useApp();
  const { items } = useTx();
  return (
    <div className="toasts" aria-live="polite" aria-relevant="additions text">
      {items.map((t) => (
        <TxToast key={`tx${t.id}`} t={t} />
      ))}
      {toasts.map((t) => (
        <div key={t.id} className={`toast toast-${t.kind}`} role={t.kind === 'error' ? 'alert' : undefined}>
          <span className="toast-glyph" aria-hidden="true">
            {t.kind === 'ok' ? '✓' : t.kind === 'error' ? '!' : '…'}
          </span>
          <div className="toast-body">
            <p>{t.text}</p>
            {t.hash && (
              <p className="toast-actions">
                <Receipt hash={t.hash} />
              </p>
            )}
          </div>
          <button className="toast-x" onClick={() => dismiss(t.id)} aria-label="Dismiss">
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
