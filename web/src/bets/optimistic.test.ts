import { describe, expect, it } from 'vitest';
import { applyMarks, reconcileMarks, MARK_TTL_MS } from './optimistic';
import type { Bet } from './aggregate';

const bet = (marketId: number, state: Bet['state'] = 'won', deployment = 'sandbox') => ({ marketId, state, deployment, collect: 5 }) as Bet;

describe('optimistic collect', () => {
  it('hides a collected bet on this deployment straight away', () => {
    const marks = new Map([[3, 1_000]]);
    const out = applyMarks([bet(3), bet(4), bet(3, 'won', 'main')], 'sandbox', marks);
    expect(out.map((b) => `${b.deployment}:${b.marketId}`)).toEqual(['sandbox:4', 'main:3']);
  });

  it('keeps the mark while a read that started before the collect still shows the bet', () => {
    const next = reconcileMarks(new Map([[3, 2_000]]), [bet(3)], 'sandbox', 1_500, 3_000);
    expect(next.has(3)).toBe(true);
  });

  it('keeps the mark while a lagging read still shows it collectable, within the time limit', () => {
    const next = reconcileMarks(new Map([[3, 2_000]]), [bet(3)], 'sandbox', 2_500, 10_000);
    expect(next.has(3)).toBe(true);
  });

  it('drops the mark once a fresh read agrees the bet is gone', () => {
    const next = reconcileMarks(new Map([[3, 2_000]]), [bet(4)], 'sandbox', 2_500, 10_000);
    expect(next.size).toBe(0);
  });

  it('lets the chain win after the time limit', () => {
    const next = reconcileMarks(new Map([[3, 2_000]]), [bet(3)], 'sandbox', 2_500, 2_000 + MARK_TTL_MS + 1);
    expect(next.size).toBe(0);
  });
});
