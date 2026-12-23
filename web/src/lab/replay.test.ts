import { describe, expect, it } from 'vitest';
import { REPLAY, findPush, pushLabel, pushSizes } from './replay';

describe('replay data', () => {
  it('has the headline numbers the Lab leads with', () => {
    const down = findPush(REPLAY.push_down, -10, 'flash')!;
    expect(down.perp.wrong_liquidations).toBeGreaterThan(down.guard.wrong_liquidations);
    const up = findPush(REPLAY.push_up, 50, 'flash')!;
    expect(up.guard.mean_loss_per_1m).toBe(0);
    expect(up.perp.mean_loss_per_1m).toBeGreaterThan(0);
  });
  it('has the lender-gains headline (guard vs haircut and raw price)', () => {
    const hl = REPLAY.lender_gains.headline;
    expect(hl.haircut_wrongful_vs_guard_x).toBeGreaterThan(1);
    expect(hl.perp_safe_ltv_at_push_50_pct).toBeLessThan(REPLAY.lender.max_ltv * 100);
  });
  it('lists push sizes by size, without the absurd ones', () => {
    expect(pushSizes(REPLAY.push_down)[0]).toBe(-3.5);
    expect(pushSizes(REPLAY.push_up).every((p) => p <= 100)).toBe(true);
  });
  it('labels pushes', () => {
    expect(pushLabel(-10)).toBe('−10%');
    expect(pushLabel(50)).toBe('+50%');
  });
});
