// "Try to fake it": what a lender reading Weekend Guard would see, minute by minute, after someone
// pushes the weekend forecast. The guard's own rules (contracts/weekend-guard, refresh_mark and
// default_config): each refresh moves its stored snapshot at most max_move_bps toward the forecast,
// at most once every min_interval; a snapshot more than band_bps from Friday's close is refused
// (`Diverged`), and in Hold mode the guard keeps serving the last snapshot that passed. So a big push
// climbs a staircase (+3%, +3%, +3%) and stops at the band. Pure; tested in fakeSim.test.ts.

export interface GuardRules {
  maxMoveBps: number;
  minIntervalMin: number;
  bandBps: number;
}

export const GUARD_DEFAULTS: GuardRules = { maxMoveBps: 300, minIntervalMin: 5, bandBps: 1000 };

export interface Step {
  /** Minutes after the push. */
  min: number;
  /** What the guard's lastprice returns (dollars): the new snapshot, or the held one when refused. */
  price: number;
  /** This refresh's snapshot is outside the band: the guard refuses it and holds its last good price. */
  refused: boolean;
  /** The refused snapshot (dollars), when refused. */
  tried?: number;
}

/**
 * Steps from the push until the guard catches up or a step lands outside the band (refused, the
 * last good price held; later refreshes stay outside, so the path stops there). `start` is the
 * guard's price before the push (the forecast then), `target` the pushed forecast, `ref` Friday's close.
 */
export function guardPath(start: number, target: number, ref: number, rules: GuardRules = GUARD_DEFAULTS, maxSteps = 12): Step[] {
  const band = rules.bandBps / 10_000;
  const out: Step[] = [{ min: 0, price: start, refused: false }];
  let p = start;
  let served = start;
  for (let i = 1; i <= maxSteps && Math.abs(p - target) > 1e-9; i++) {
    const cap = p * (rules.maxMoveBps / 10_000);
    p = target > p ? Math.min(target, p + cap) : Math.max(target, p - cap);
    if (Math.abs(p - ref) / ref > band + 1e-12) {
      out.push({ min: i * rules.minIntervalMin, price: served, refused: true, tried: p });
      break;
    }
    served = p;
    out.push({ min: i * rules.minIntervalMin, price: p, refused: false });
  }
  return out;
}

/** Minutes until lenders read the full push, or null if they never do (refused). */
export function minutesToFull(path: Step[], target: number): number | null {
  const hit = path.find((s) => !s.refused && Math.abs(s.price - target) < 1e-9 && s.min > 0);
  return hit ? hit.min : null;
}
