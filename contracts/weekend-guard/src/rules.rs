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

/// Shortest and longest `mark_twap` the admin may set, in seconds.
pub const MARK_TWAP_RANGE: core::ops::RangeInclusive<u64> = 60..=3_600;

/// A time-weighted average of an event-driven mark.
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub struct Twap {
    /// Time-weighted average over `[now - period, now]` (7 decimals).
    pub price: i128,
    /// Timestamp of the point in force at the start of the period (the oldest one
    /// the average uses).
    pub anchor_ts: u64,
    /// The newest point (what `lastprice` on the mark oracle returns right now).
    pub spot: i128,
    /// How many points the average uses.
    pub points: u32,
}

/// Time-weighted average of the mark over `[now - period, now]`.
///
/// `points` are `(price, timestamp)`, **newest first** (SEP-40 `prices`). Each point
/// is in force from its timestamp until the next point's. A point stamped `now`, which
/// is any trade in the current transaction, is in force for zero seconds and has no
/// weight: buy, average and sell in one transaction leaves the average where it was.
/// A push moves the average by the fraction of `period` it was held.
///
/// Timestamps are clamped so they never increase going back in time (and never pass
/// `now`), so an out-of-order point cannot get extra weight.
///
/// `None` when `period` is 0, the history does not reach back to `now - period` (no
/// point in force at the start), or a point it would use is not positive.
pub fn twap<I: IntoIterator<Item = (i128, u64)>>(now: u64, period: u64, points: I) -> Option<Twap> {
    if period == 0 || now < period {
        return None;
    }
    let start = now - period;
    let mut end = now;
    let mut acc: i128 = 0;
    let mut spot = None;
    for (i, (price, ts)) in points.into_iter().enumerate() {
        if price <= 0 {
            return None;
        }
        spot.get_or_insert(price);
        let t = ts.min(end);
        if t > start {
            acc += price * (end - t) as i128;
            end = t;
            continue;
        }
        acc += price * (end - start) as i128;
        return Some(Twap {
            price: acc / period as i128,
            anchor_ts: ts,
            spot: spot.unwrap_or(price),
            points: i as u32 + 1,
        });
    }
    None
}

/// The weekend-mark freshness rule: the point in force at the start of the
/// averaging period must belong to this weekend window. It may predate the window
/// start by at most `grace` seconds (`Config::mark_max_age`); anything older is an
/// earlier window's mark (last Monday's settled open, before this weekend's market
/// exists) and is refused.
pub fn mark_in_window(anchor_ts: u64, window: u64, grace: u64) -> bool {
    anchor_ts.saturating_add(grace) >= window
}

/// v2.2 cost-of-corruption check: the safety factor may be 1× to 100×.
pub const SAFETY_RANGE: core::ops::RangeInclusive<u32> = 10_000..=1_000_000;
/// v2.2: largest `CocConfig::secured` (10^13 quote units at 7 decimals), so the
/// products below never overflow.
pub const MAX_SECURED: i128 = 100_000_000_000_000_000_000;

/// What one weekend step of `step_bps` could extract from a lender that accepts
/// `secured` of collateral value at `ltv_bps`, times `safety_bps`: `secured × ltv ×
/// step × safety`, rounded up (the conservative side). `set_coc` and `validate` keep
/// `secured ≤ MAX_SECURED`, `ltv ≤ 10_000`, `step ≤ 5_000` and `safety ≤
/// 1_000_000`, so the product stays below 10^35.
pub fn coc_required(secured: i128, ltv_bps: u32, step_bps: u32, safety_bps: u32) -> i128 {
    let num = secured * ltv_bps as i128 * step_bps as i128 * safety_bps as i128;
    let den = BPS * BPS * BPS;
    (num + den - 1) / den
}

/// The most borrowing (`secured × ltv`) a forecast can back when moving it by
/// `step_bps` costs `cost`: the largest `B` with `B × step × safety ≤ cost`, rounded
/// down. `0` for a non-positive cost or a zero step or safety factor.
///
/// `secured × ltv_bps ≤ coc_capacity(..) × 10_000` implies
/// `coc_required(secured, ltv_bps, ..) ≤ cost`, and one quote unit of borrowing past
/// it fails the check (see the property test).
pub fn coc_capacity(cost: i128, step_bps: u32, safety_bps: u32) -> i128 {
    if cost <= 0 || step_bps == 0 || safety_bps == 0 {
        return 0;
    }
    cost * BPS * BPS / (step_bps as i128 * safety_bps as i128)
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

    // ----- twap -----

    #[test]
    fn twap_weights_points_by_the_time_they_were_in_force() {
        let now = 10_000;
        // One point from long ago: the average is that point.
        let one = twap(now, 300, [(100, 1)]).unwrap();
        assert_eq!(
            (one.price, one.anchor_ts, one.spot, one.points),
            (100, 1, 100, 1)
        );
        // 200 for the last 100 s, 100 before: (200*100 + 100*200) / 300.
        let two = twap(now, 300, [(200, now - 100), (100, 5)]).unwrap();
        assert_eq!(
            (two.price, two.anchor_ts, two.spot, two.points),
            (133, 5, 200, 2)
        );
        // A point exactly at the period start anchors it.
        assert_eq!(twap(now, 300, [(150, now - 300)]).unwrap().price, 150);
    }

    #[test]
    fn twap_gives_a_point_stamped_now_no_weight() {
        let now = 10_000;
        // An atomic push: buy (stamped now), read, sell (stamped now).
        let t = twap(now, 300, [(130, now), (999, now), (100, 1)]).unwrap();
        assert_eq!(t.price, 100);
        assert_eq!(t.spot, 130);
        assert_eq!(t.points, 3);
        // Held for 30 s of 300: a +30% push moves the average +3%.
        assert_eq!(
            twap(now, 300, [(130, now - 30), (100, 1)]).unwrap().price,
            103
        );
    }

    #[test]
    fn twap_refuses_a_history_that_does_not_cover_the_period() {
        let now = 10_000;
        assert_eq!(twap(now, 300, core::iter::empty()), None);
        // Every point is newer than the period start (a flood of trades, or a
        // market created less than `period` ago with no older point).
        assert_eq!(twap(now, 300, [(100, now - 10), (100, now - 299)]), None);
        assert_eq!(twap(now, 0, [(100, 1)]), None);
        assert_eq!(twap(100, 300, [(100, 1)]), None);
        // A non-positive point the average would use.
        assert_eq!(twap(now, 300, [(100, now - 10), (0, 1)]), None);
        assert_eq!(twap(now, 300, [(-5, 1)]), None);
    }

    #[test]
    fn twap_clamps_out_of_order_and_future_timestamps() {
        let now = 10_000;
        // A future point counts as stamped now (no weight).
        assert_eq!(
            twap(now, 300, [(500, now + 50), (100, 1)]).unwrap().price,
            100
        );
        // An older point listed as newer cannot take more time than its successor
        // left: 200 in force for 100 s, then 300 (stamped later than 200's start, so
        // clamped to it) for 0 s, then 100.
        let t = twap(now, 300, [(200, now - 100), (300, now - 50), (100, 1)]).unwrap();
        assert_eq!(t.price, (200 * 100 + 100 * 200) / 300);
    }

    #[test]
    fn twap_never_leaves_the_range_of_its_points() {
        let now = 1_000_000;
        let mut seed = 7u64;
        for _ in 0..500 {
            let mut pts = [(0i128, 0u64); 6];
            let mut ts = now;
            for p in pts.iter_mut() {
                seed = seed.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1);
                ts -= (seed >> 40) % 200;
                *p = (1 + ((seed >> 20) % 10_000) as i128, ts);
            }
            if let Some(t) = twap(now, 300, pts) {
                let used = &pts[..t.points as usize];
                let lo = used.iter().map(|p| p.0).min().unwrap();
                let hi = used.iter().map(|p| p.0).max().unwrap();
                assert!(lo <= t.price && t.price <= hi);
                assert!(t.anchor_ts <= now - 300);
            } else {
                assert!(pts.iter().all(|p| p.1 > now - 300));
            }
        }
    }

    #[test]
    fn mark_window_rule() {
        let window = FRIDAY + FRI;
        assert!(mark_in_window(window, window, 3_600));
        assert!(mark_in_window(window - 3_600, window, 3_600));
        assert!(!mark_in_window(window - 3_601, window, 3_600));
        // Last Monday's settled open, four days before the window.
        assert!(!mark_in_window(window - 4 * DAY, window, 3_600));
        assert!(mark_in_window(u64::MAX, 0, u64::MAX));
    }

    #[test]
    fn coc_required_and_capacity() {
        // $100k secured at 50% LTV, one 3% step, 1x: the step could move $1,500 of
        // borrowing.
        let usd = 10_000_000i128;
        assert_eq!(coc_required(100_000 * usd, 5_000, 300, 10_000), 1_500 * usd);
        assert_eq!(coc_required(100_000 * usd, 5_000, 300, 20_000), 3_000 * usd);
        // Rounded up: one base unit of extraction is never rounded away.
        assert_eq!(coc_required(1, 1, 1, 10_000), 1);
        assert_eq!(coc_required(0, 5_000, 300, 10_000), 0);
        // A $170 move of one 3% step backs $5,666.66 of borrowing at 1x, half at 2x.
        assert_eq!(coc_capacity(170 * usd, 300, 10_000), 56_666_666_666);
        assert_eq!(coc_capacity(170 * usd, 300, 20_000), 28_333_333_333);
        assert_eq!(coc_capacity(0, 300, 10_000), 0);
        assert_eq!(coc_capacity(-5, 300, 10_000), 0);
        assert_eq!(coc_capacity(5, 0, 10_000), 0);
        // The extremes `set_coc` allows do not overflow.
        assert!(coc_required(MAX_SECURED, 10_000, 5_000, *SAFETY_RANGE.end()) > 0);
        assert!(coc_capacity(i128::MAX / (BPS * BPS), 1, 10_000) > 0);
    }

    /// For any inputs: borrowing at most `capacity` passes the check, and borrowing
    /// one quote unit (1e-7) more than `capacity` per 10,000 bps of LTV fails it.
    #[test]
    fn property_capacity_is_the_exact_threshold() {
        let mut x: u64 = 0x2545_f491_4f6c_dd1d;
        let mut next = |m: u64| {
            x ^= x << 13;
            x ^= x >> 7;
            x ^= x << 17;
            x % m
        };
        for _ in 0..20_000 {
            let cost = next(1_000_000_000_000) as i128 + 1;
            let step = next(5_000) as u32 + 1;
            let safety = 10_000 + next(990_001) as u32;
            let ltv = next(10_000) as u32 + 1;
            let cap = coc_capacity(cost, step, safety);
            // The largest `secured` whose borrowing `secured × ltv` is within capacity.
            let secured = cap * BPS / ltv as i128;
            assert!(secured * ltv as i128 <= cap * BPS);
            assert!(coc_required(secured, ltv, step, safety) <= cost);
            // `capacity + 1` of borrowing (at 100% LTV) fails.
            assert!(coc_required(cap + 1, 10_000, step, safety) > cost);
        }
    }
}
