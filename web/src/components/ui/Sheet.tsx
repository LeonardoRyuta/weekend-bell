import { useEffect, useId, useRef, useState, type ReactNode } from 'react';

const PHONE = '(max-width: 760px)';

function usePhone() {
  const [phone, setPhone] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(PHONE).matches);
  useEffect(() => {
    const mq = window.matchMedia?.(PHONE);
    if (!mq) return;
    const on = () => setPhone(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return phone;
}

/**
 * The ticket's home on phones. Wider than 760 px it renders its children inline with no
 * chrome. On a phone it docks to the bottom: a peek bar (summary + one action) that opens
 * into the full ticket. Escape or the bar closes it.
 */
export function Sheet({ title, peek, peekAction, children }: { title: string; peek: ReactNode; peekAction?: ReactNode; children: ReactNode }) {
  const phone = usePhone();
  const [open, setOpen] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    body.current?.focus();
    const esc = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [open]);
  if (!phone) return <>{children}</>;
  return (
    <>
      <div className="sheet-spacer" aria-hidden="true" />
      <section className="sheet" data-open={open || undefined} aria-label={title}>
        <div className="sheet-bar">
          <button type="button" className="sheet-toggle" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}>
            <span className="sheet-handle" aria-hidden="true" />
            <span className="sheet-peek">{open ? title : peek}</span>
          </button>
          {!open && peekAction}
        </div>
        <div className="sheet-body" id={id} ref={body} tabIndex={-1} hidden={!open}>
          {children}
        </div>
      </section>
    </>
  );
}
