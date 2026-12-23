// "Try to fake it": what a lender reading Weekend Guard would see, minute by minute, after someone
// pushes the weekend forecast. The guard's own rules (contracts/weekend-guard, default_config): each
// refresh moves its stored price at most max_move_bps toward the forecast, at most once every
// min_interval seconds, and a price more than band_bps from Friday's close is refused (Hold mode:
// the last good price is kept). Pure; tested in fakeSim.test.ts.

export interface GuardRules {
  maxMoveBps: number;
  minIntervalMin: number;
  bandBps: number;
}

export const GUARD_DEFAULTS: GuardRules = { maxMoveBps: 300, minIntervalMin: 5, bandBps: 1000 };

export interface Step {
  /** Minutes after the push. */
  min: number;
  /** What the guard's lastprice returns (dollars), or the held price when refused. */
  price: number;
  /** The forecast is outside the band: the guard refuses it and holds its last good price. */
  refused: boolean;
}

/**
 * Steps from the push until the guard catches up (or stops at the band). `start` is the guard's
 * price before the push (the forecast then), `target` the pushed forecast, `ref` Friday's close.
 */
export function guardPath(start: number, target: number, ref: number, rules: GuardRules = GUARD_DEFAULTS, maxSteps = 12): Step[] {
  const band = rules.bandBps / 10_000;
  const outside = Math.abs(target - ref) / ref > band;
  const out: Step[] = [{ min: 0, price: start, refused: false }];
  if (outside) {
    out.push({ min: rules.minIntervalMin, price: start, refused: true });
    return out;
  }
  let p = start;
  for (let i = 1; i <= maxSteps && Math.abs(p - target) > 1e-9; i++) {
    const cap = p * (rules.maxMoveBps / 10_000);
    p = target > p ? Math.min(target, p + cap) : Math.max(target, p - cap);
    out.push({ min: i * rules.minIntervalMin, price: p, refused: false });
  }
  return out;
}

/** Minutes until lenders read the full push, or null if they never do (refused). */
export function minutesToFull(path: Step[], target: number): number | null {
  const hit = path.find((s) => !s.refused && Math.abs(s.price - target) < 1e-9 && s.min > 0);
  return hit ? hit.min : null;
}
