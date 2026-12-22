import { useEffect, useId, useRef, useState, type ReactNode } from 'react';

/**
 * A small click-to-open panel under a trigger button. Escape or a click outside closes it.
 * `onOpen` runs the first time it opens (for lazy lookups).
 */
export function Popover({
  label,
  className = '',
  panelClassName = '',
  align = 'start',
  onOpen,
  ariaLabel,
  children,
}: {
  label: ReactNode;
  className?: string;
  panelClassName?: string;
  align?: 'start' | 'end';
  onOpen?: () => void;
  ariaLabel?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const opened = useRef(false);
  const wrap = useRef<HTMLDivElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    if (!opened.current) {
      opened.current = true;
      onOpen?.();
    }
    const down = (e: MouseEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', down);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('mousedown', down);
      document.removeEventListener('keydown', key);
    };
  }, [open, onOpen]);

  return (
    <div className="pop" ref={wrap}>
      <button
        type="button"
        className={className}
        aria-expanded={open}
        aria-controls={id}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setOpen((o) => !o);
        }}
      >
        {label}
      </button>
      {open && (
        <div id={id} role="dialog" aria-label={ariaLabel} className={`pop-panel pop-${align} ${panelClassName}`}>
          {children}
        </div>
      )}
    </div>
  );
}
