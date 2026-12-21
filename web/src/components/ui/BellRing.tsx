import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useReducedMotion } from './motion';

/** Rings its child once (a damped swing from the top) whenever `ring` changes. Reduced motion: nothing moves. */
export function BellRing({ ring, children, className = '' }: { ring?: number | string; children: ReactNode; className?: string }) {
  const reduce = useReducedMotion();
  const [on, setOn] = useState(false);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (ring !== undefined && !reduce) setOn(true);
  }, [ring, reduce]);
  return (
    <span className={`bell-ring ${on ? 'is-ringing' : ''} ${className}`} onAnimationEnd={() => setOn(false)}>
      {children}
    </span>
  );
}
