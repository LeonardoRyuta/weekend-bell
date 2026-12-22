import { useEffect, useRef, useState, type ReactNode } from 'react';

/** Below this width the trade panel docks to the bottom of the screen (matches market.css). */
export const SHEET_QUERY = '(max-width: 1023px)';

export function useNarrow(query = SHEET_QUERY) {
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(query).matches);
  useEffect(() => {
    const mq = window.matchMedia?.(query);
    if (!mq) return;
    const on = () => setNarrow(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [query]);
  return narrow;
}

interface Props {
  open: boolean;
  setOpen: (o: boolean) => void;
  /** The docked bar's summary, e.g. "$99.50 – $100.50 · 31%". */
  peek: ReactNode;
  /** The docked bar's button label, e.g. "Buy". */
  action: string;
  title: string;
  children: ReactNode;
}

/**
 * The trade panel's home. Wide screens: a sticky card in the right column. Narrow screens: a bar
 * docked to the bottom (summary + one button) that opens the panel as a bottom sheet over a scrim.
 * Escape, the scrim or the close button shut it and focus returns to the bar.
 */
export function PanelSheet({ open, setOpen, peek, action, title, children }: Props) {
  const narrow = useNarrow();
  const body = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLButtonElement>(null);
  const was = useRef(open);
  useEffect(() => {
    if (!narrow) return;
    if (open) body.current?.focus();
    else if (was.current) bar.current?.focus();
    was.current = open;
    if (!open) return;
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', esc);
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', esc);
      document.body.style.overflow = '';
    };
  }, [open, narrow, setOpen]);

  if (!narrow) return <aside className="mk-panel card" aria-label={title}>{children}</aside>;
  return (
    <>
      <div className="mk-dock" role="region" aria-label={title}>
        <span className="mk-dock-peek">{peek}</span>
        <button ref={bar} type="button" className="btn btn-primary" aria-expanded={open} onClick={() => setOpen(true)}>
          {action}
        </button>
      </div>
      {open && (
        <div className="mk-sheet-wrap">
          <div className="mk-scrim" onClick={() => setOpen(false)} aria-hidden="true" />
          <div className="mk-sheet" role="dialog" aria-modal="true" aria-label={title} ref={body} tabIndex={-1}>
            <div className="mk-sheet-head">
              <span className="mk-sheet-handle" aria-hidden="true" />
              <button type="button" className="btn btn-ghost btn-sm mk-sheet-x" onClick={() => setOpen(false)} aria-label="Close">
                ✕
              </button>
            </div>
            {children}
          </div>
        </div>
      )}
    </>
  );
}
