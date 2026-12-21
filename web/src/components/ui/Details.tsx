import type { ReactNode } from 'react';

/** One quiet disclosure: a summary line that opens to more. Native <details>, so it works without JS. */
export function Details({ summary, children, open, className = '' }: { summary: ReactNode; children: ReactNode; open?: boolean; className?: string }) {
  return (
    <details className={`details ${className}`} open={open}>
      <summary>{summary}</summary>
      <div className="details-body">{children}</div>
    </details>
  );
}
