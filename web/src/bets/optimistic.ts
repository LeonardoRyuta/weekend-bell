// Optimistic collect: once a collect succeeds, the bet disappears from My bets and the header at
// once, instead of waiting 5 to 15 s for the network to catch up. The next reads reconcile: a
// mark is dropped when a fresh read agrees the bet is gone, or after MARK_TTL_MS (the chain wins).
// Pure; tested in optimistic.test.ts.

import type { Bet } from './aggregate';

/** marketId -> when the collect succeeded (ms), for the deployment in use. */
export type Marks = ReadonlyMap<number, number>;

export const MARK_TTL_MS = 120_000;

const collectableState = (b: Bet) => b.state === 'won' || b.state === 'refund';

/** The bets without the ones collected in this session on the deployment in use. */
export function applyMarks(bets: Bet[], here: string, marks: Marks): Bet[] {
  if (!marks.size) return bets;
  return bets.filter((b) => !(b.deployment === here && marks.has(b.marketId)));
}

/** The marks still needed after a read that started at `readStartedAt` returned `fresh`. */
export function reconcileMarks(marks: Marks, fresh: Bet[], here: string, readStartedAt: number, now: number): Map<number, number> {
  const next = new Map<number, number>();
  for (const [id, at] of marks) {
    if (now - at > MARK_TTL_MS) continue;
    const stillShown = fresh.some((b) => b.deployment === here && b.marketId === id && collectableState(b));
    if (readStartedAt < at || stillShown) next.set(id, at);
  }
  return next;
}
