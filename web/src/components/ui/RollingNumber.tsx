import { useEffect, useRef, useState } from 'react';
import { useReducedMotion } from './motion';

/**
 * A formatted figure whose changed digits roll up when the value changes (the crowd's
 * expected price). Unchanged characters stay still. Screen readers get the whole value once,
 * from a visually hidden copy; the animated glyphs are hidden from them.
 */
export function RollingNumber({ value, className = '' }: { value: string; className?: string }) {
  const reduce = useReducedMotion();
  const prev = useRef(value);
  const [gen, setGen] = useState(0);
  const [old, setOld] = useState(value);
  useEffect(() => {
    if (prev.current === value) return;
    setOld(prev.current);
    prev.current = value;
    setGen((g) => g + 1);
  }, [value]);
  const chars = [...value];
  const pad = [...old.padStart(chars.length, ' ')].slice(-chars.length);
  return (
    <span className={`roll fig ${className}`}>
      <span className="sr-only">{value}</span>
      <span aria-hidden="true" className="roll-glyphs">
        {chars.map((c, i) => {
          const changed = gen > 0 && !reduce && /\d/.test(c) && pad[i] !== c;
          return (
            <span key={`${i}-${changed ? gen : 0}`} className={changed ? 'roll-d is-rolling' : 'roll-d'} style={changed ? { animationDelay: `${(chars.length - 1 - i) * 22}ms` } : undefined}>
              {c}
            </span>
          );
        })}
      </span>
    </span>
  );
}
