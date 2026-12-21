import type { ReactNode } from 'react';

export type LabelTone = 'practice' | 'live' | 'replay' | 'won' | 'lost' | 'bot' | 'you' | 'stale' | 'plain';

/** A word next to the thing it describes. Not a pill: no border, no fill, sentence case. */
export function Label({ tone = 'plain', children, title }: { tone?: LabelTone; children: ReactNode; title?: string }) {
  return (
    <span className={`label label-${tone}`} title={title}>
      {children}
    </span>
  );
}
