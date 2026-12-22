// Range helpers shared by the old panels (Ladder, PositionPanel, SettlementPanel). The market
// page's picker is now trade/OutcomeTable.tsx.

import { usd, type BucketRange } from '../lib/format';

/** Is range i below, around, or above the reference price? */
export function sideOf(edges: number[], i: number): 'down' | 'flat' | 'up' {
  const lo = i === 0 ? -Infinity : edges[i - 1];
  const hi = i === edges.length ? Infinity : edges[i];
  if (hi <= 0) return lo >= -50 ? 'flat' : 'down';
  if (lo >= 0) return hi <= 50 ? 'flat' : 'up';
  return 'flat';
}

/** "$114.07 to $116.26", "$103.10 or less", "$116.26 or more". */
export function rangeWords(r: BucketRange): string {
  if (r.loUsd === null && r.hiUsd !== null) return `${usd(r.hiUsd)} or less`;
  if (r.hiUsd === null && r.loUsd !== null) return `${usd(r.loUsd)} or more`;
  return `${usd(r.loUsd ?? 0)} to ${usd(r.hiUsd ?? 0)}`;
}
