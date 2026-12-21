import type { ReactNode } from 'react';

export type StatusState = 'confirm' | 'sending' | 'done' | 'failed' | 'info';

/**
 * Presentational shell for the one-per-transaction status toast. The flows layer owns the
 * state machine and the words; this owns the look. Place inside a `.toast-stack` live region.
 */
export function StatusToast({
  state,
  title,
  children,
  actions,
  onDismiss,
}: {
  state: StatusState;
  title: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
  onDismiss?: () => void;
}) {
  return (
    <div className="status-toast" data-state={state}>
      <span className="status-glyph" aria-hidden="true" />
      <div className="status-main">
        <p className="status-title">{title}</p>
        {children && <div className="status-body">{children}</div>}
        {actions && <div className="status-actions">{actions}</div>}
      </div>
      {onDismiss && (
        <button type="button" className="status-x" aria-label="Dismiss" onClick={onDismiss}>
          ×
        </button>
      )}
    </div>
  );
}

/** The live region that holds status toasts. */
export function ToastStack({ children }: { children: ReactNode }) {
  return (
    <div className="toast-stack" role="status" aria-live="polite">
      {children}
    </div>
  );
}
