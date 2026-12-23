//! Pure guard rules: the weekend window, price scaling, the divergence band and the
//! per-update move cap. No Soroban types, so every rule is unit and property tested
//! on plain integers.

/// Output decimals of the guard (`decimals()`), the same as Weekend Bell's mark.
pub const DECIMALS: u32 = 7;
/// Basis-point denominator.
pub const BPS: i128 = 10_000;
/// Seconds per day.
pub const DAY: u64 = 86_400;

/// Is `now` (unix seconds) inside the weekend window, and if so when did that
/// window open?
///
/// The window opens on Friday at `fri_close` seconds after 00:00 UTC and closes on
/// Monday at `mon_open` seconds after 00:00 UTC. The defaults (20:00 and 14:30 UTC)
/// are the union of the US summer (EDT) and winter (EST) sessions, so the window
/// never misses a weekend hour. The hours where a session is still open inside the
/// window (Friday 20:00 to 21:00 UTC and Monday 13:30 to 14:30 UTC in summer or
/// winter) are handled by the router: a fresh regular-session Pyth price always wins.
///
/// Returns `Some(window_start)` inside the window, `None` outside.
pub fn weekend_start(now: u64, fri_close: u64, mon_open: u64) -> Option<u64> {
    let days = now / DAY;
    // 1970-01-01 was a Thursday: (days + 3) % 7 gives 0 = Monday ... 6 = Sunday.
    let weekday = (days + 3) % 7;
    let monday = (days - weekday) * DAY;
    let this_friday_close = monday + 4 * DAY + fri_close;
    if now >= this_friday_close {
        return Some(this_friday_close);
    }
    if now < monday + mon_open && monday >= 3 * DAY {
        // Monday morning before the open: the window opened last Friday.
        return Some(monday - 3 * DAY + fri_close);
    }
    None
}

/// Most closures (`[start, end)`, unix seconds) the admin may set.
pub const MAX_CLOSURES: usize = 16;
/// Longest single closure: one week.
pub const MAX_CLOSURE_LEN: u64 = 7 * DAY;

/// The weekend window extended by admin-set market closures (holidays, early
/// closes).
///
/// `now` is "closed" when it is inside the weekend window or inside a closure.
/// Touching or overlapping intervals join into one window, whose start is the
/// earliest start of the chain; that start is the window id (a snapshot chain and
/// its move cap carry on across the joined window). With no closures this is
/// exactly [`weekend_start`].
pub fn closed_start(
    now: u64,
    fri_close: u64,
    mon_open: u64,
    closures: &[(u64, u64)],
) -> Option<u64> {
    let mut start = weekend_start(now, fri_close, mon_open);
    for &(s, e) in closures {
        if s <= now && now < e {
            start = Some(start.map_or(s, |w| w.min(s)));
        }
    }
    let mut start = start?;
    // Walk back through intervals that end at or after `start` and begin before it.
    // Each step strictly lowers `start`, through at most every closure and one
    // weekend between two of them, so this is bounded.
    for _ in 0..(2 * closures.len() + 2) {
        let mut next = start;
        if let Some(w) = start
            .checked_sub(1)
            .and_then(|t| weekend_start(t, fri_close, mon_open))
        {
            next = next.min(w);
        }
        for &(s, e) in closures {
            if s < start && e >= start {
                next = next.min(s);
            }
        }
        if next == start {
            break;
        }
        start = next;
    }
    Some(start)
}

/// Converts a Pyth mantissa and exponent (`[-18, 0]`) to `DECIMALS` fixed point.
pub fn to_decimals(mantissa: i64, exponent: i32) -> i128 {
    let shift = DECIMALS as i32 + exponent;
    if shift >= 0 {
        mantissa as i128 * 10i128.pow(shift as u32)
    } else {
        mantissa as i128 / 10i128.pow((-shift) as u32)
    }
}

/// `|x - reference| > band_bps` of `reference` (exact integer arithmetic).
pub fn diverges(x: i128, reference: i128, band_bps: u32) -> bool {
    (x - reference).abs() * BPS > reference * band_bps as i128
}

/// Clamps `x` into `reference +- bps` of `reference` (rounded towards `reference`).
/// Returns the clamped value and whether it was clamped.
pub fn clamp_bps(x: i128, reference: i128, bps: u32) -> (i128, bool) {
    let d = reference * bps as i128 / BPS;
    let (lo, hi) = (reference - d, reference + d);
    if x > hi {
        (hi, true)
    } else if x < lo {
        (lo, true)
    } else {
        (x, false)
    }
}

/// Age of `ts` at `now`, saturating (a future timestamp has age 0).
pub fn age(now: u64, ts: u64) -> u64 {
    now.saturating_sub(ts)
}

#[cfg(test)]
mod tests {
    use super::*;

    const FRI: u64 = 20 * 3600; // 20:00 UTC
    const MON: u64 = 14 * 3600 + 1800; // 14:30 UTC

    /// 2026-12-18 (a Friday) 00:00 UTC.
    const FRIDAY: u64 = 1_797_552_000;

    #[test]
    fn calendar_anchor_is_a_friday() {
        // 2026-12-18 00:00:00 UTC.
        assert_eq!(FRIDAY % DAY, 0);
        assert_eq!((FRIDAY / DAY + 3) % 7, 4);
    }

    #[test]
    fn window_edges() {
        let start = FRIDAY + FRI;
        assert_eq!(weekend_start(start - 1, FRI, MON), None);
        assert_eq!(weekend_start(start, FRI, MON), Some(start));
        assert_eq!(weekend_start(FRIDAY + DAY + 5, FRI, MON), Some(start)); // Saturday
        assert_eq!(
            weekend_start(FRIDAY + 2 * DAY + 80_000, FRI, MON),
            Some(start)
        ); // Sunday
        let monday = FRIDAY + 3 * DAY;
        assert_eq!(weekend_start(monday, FRI, MON), Some(start));
        assert_eq!(weekend_start(monday + MON - 1, FRI, MON), Some(start));
        assert_eq!(weekend_start(monday + MON, FRI, MON), None);
        // Tuesday to Thursday are never in the window.
        for d in 1..4 {
            for h in 0..24 {
                assert_eq!(weekend_start(monday + d * DAY + h * 3600, FRI, MON), None);
            }
        }
    }

    #[test]
    fn window_property_sweep() {
        // Every 15 minutes over 8 weeks: inside the window iff between Friday close
        // and Monday open, and the start is always the most recent Friday close.
        let base = FRIDAY - 7 * DAY;
        let mut t = base;
        while t < base + 56 * DAY {
            let weekday = (t / DAY + 3) % 7;
            let tod = t % DAY;
            let inside = (weekday == 4 && tod >= FRI)
                || weekday == 5
                || weekday == 6
                || (weekday == 0 && tod < MON);
            let got = weekend_start(t, FRI, MON);
            assert_eq!(got.is_some(), inside, "t={t}");
            if let Some(s) = got {
                assert!(s <= t && t - s < 3 * DAY);
                assert_eq!((s / DAY + 3) % 7, 4);
                assert_eq!(s % DAY, FRI);
            }
            t += 900;
        }
    }

    #[test]
    fn scaling() {
        assert_eq!(to_decimals(40_000_000, -5), 4_000_000_000); // $400.00000
        assert_eq!(to_decimals(4, 0), 40_000_000);
        assert_eq!(to_decimals(123_456_789_012, -10), 123_456_789);
        assert_eq!(to_decimals(1, -18), 0);
    }

    #[test]
    fn band_and_clamp() {
        let r = 4_000_000_000i128;
        assert!(!diverges(r, r, 0));
        assert!(!diverges(r + r / 10, r, 1_000)); // exactly 10%
        assert!(diverges(r + r / 10 + 1, r, 1_000));
        assert!(diverges(r - r / 10 - 1, r, 1_000));
        assert_eq!(clamp_bps(r * 2, r, 1_000), (r + r / 10, true));
        assert_eq!(clamp_bps(0, r, 1_000), (r - r / 10, true));
        assert_eq!(clamp_bps(r + 5, r, 1_000), (r + 5, false));
    }

    #[test]
    fn clamp_property() {
        // The clamped value is always within the band and never diverges from it.
        let refs = [1i128, 7, 999, 4_000_000_000, 123_456_789_012_345];
        let bps = [0u32, 1, 50, 200, 1_000, 5_000];
        for &r in &refs {
            for &b in &bps {
                for k in -30i128..=30 {
                    let x = r + r * k / 10 + k;
                    let (c, was) = clamp_bps(x, r, b);
                    assert!(!diverges(c, r, b), "r={r} b={b} x={x} c={c}");
                    assert_eq!(was, c != x);
                    if !diverges(x, r, b) && was {
                        // Only rounding can clamp a non-divergent value, by < 1 unit.
                        assert!((c - x).abs() <= 1);
                    }
                }
            }
        }
    }

    #[test]
    fn closed_start_without_closures_is_the_weekend_window() {
        let base = FRIDAY - 7 * DAY;
        let mut t = base;
        while t < base + 21 * DAY {
            assert_eq!(closed_start(t, FRI, MON, &[]), weekend_start(t, FRI, MON));
            t += 1_800;
        }
    }

    #[test]
    fn closures_join_touching_windows() {
        let h = 3_600;
        let thu_close = FRIDAY - DAY + 18 * h; // Thursday early close
        let fri_win = FRIDAY + FRI;
        let mon_open = FRIDAY + 3 * DAY + MON;
        // Thursday close -> Friday 20:00 touches the weekend window: one window.
        let xmas = [(thu_close, fri_win)];
        assert_eq!(closed_start(thu_close - 1, FRI, MON, &xmas), None);
        assert_eq!(closed_start(thu_close, FRI, MON, &xmas), Some(thu_close));
        assert_eq!(closed_start(fri_win + 5, FRI, MON, &xmas), Some(thu_close));
        assert_eq!(closed_start(mon_open - 1, FRI, MON, &xmas), Some(thu_close));
        assert_eq!(closed_start(mon_open, FRI, MON, &xmas), None);
        // A Monday holiday after the weekend: joined from Friday.
        let mon_hol = [(mon_open, mon_open + DAY)];
        assert_eq!(
            closed_start(mon_open + 5 * h, FRI, MON, &mon_hol),
            Some(fri_win)
        );
        assert_eq!(closed_start(mon_open + DAY, FRI, MON, &mon_hol), None);
        // Both, plus a gap: a closure that does not touch stays on its own.
        let both = [
            (thu_close, fri_win),
            (mon_open, mon_open + DAY),
            (mon_open + 2 * DAY, mon_open + 2 * DAY + h),
        ];
        assert_eq!(
            closed_start(mon_open + 3 * h, FRI, MON, &both),
            Some(thu_close)
        );
        assert_eq!(
            closed_start(mon_open + 2 * DAY + 1, FRI, MON, &both),
            Some(mon_open + 2 * DAY)
        );
        // Overlapping closures in any order resolve to the earliest start.
        let o = [
            (fri_win - 2 * h, fri_win + h),
            (fri_win - 5 * h, fri_win - h),
        ];
        assert_eq!(
            closed_start(FRIDAY + DAY, FRI, MON, &o),
            Some(fri_win - 5 * h)
        );
    }

    #[test]
    fn closed_start_property() {
        // With random-ish closures: closed iff in a weekend or a closure, the start is
        // <= now, and the start itself is closed.
        let h = 3_600;
        let cl = [
            (FRIDAY - DAY + 18 * h, FRIDAY + FRI),
            (FRIDAY + 3 * DAY + MON, FRIDAY + 4 * DAY + 2 * h),
            (FRIDAY + 9 * DAY, FRIDAY + 9 * DAY + 7 * h),
            (FRIDAY + 13 * DAY, FRIDAY + 17 * DAY),
        ];
        let mut t = FRIDAY - 7 * DAY;
        while t < FRIDAY + 28 * DAY {
            let inside =
                weekend_start(t, FRI, MON).is_some() || cl.iter().any(|&(s, e)| s <= t && t < e);
            let got = closed_start(t, FRI, MON, &cl);
            assert_eq!(got.is_some(), inside, "t={t}");
            if let Some(s) = got {
                assert!(s <= t);
                assert!(closed_start(s, FRI, MON, &cl) == Some(s), "t={t} s={s}");
            }
            t += 900;
        }
    }
}
