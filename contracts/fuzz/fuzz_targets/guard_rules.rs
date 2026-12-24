//! Weekend Guard rules on arbitrary inputs inside what the contract validates:
//! the clamp stays in its band, the TWAP stays between its points and ignores
//! points stamped `now`, the closed calendar never splits a window, and the
//! cost-of-corruption check is exact. Any panic is a finding.
#![no_main]

use arbitrary::Arbitrary;
use libfuzzer_sys::fuzz_target;
use wb_weekend_guard::rules::*;

#[derive(Arbitrary, Debug)]
struct Input {
    reference: u64,
    x: i64,
    bps: u16,
    now: u32,
    period: u16,
    points: Vec<(u32, u16)>,
    pushes: u8,
    closures: Vec<(u32, u32)>,
    secured: u64,
    ltv: u16,
    step: u16,
    safety: u32,
    cost: u64,
}

/// 2026-12-18 00:00 UTC (a Friday) minus 7 days: the fuzzed calendar starts here.
const BASE: u64 = 1_797_552_000 - 7 * DAY;
const FRI: u64 = 20 * 3_600;
const MON: u64 = 14 * 3_600 + 1_800;

fuzz_target!(|i: Input| {
    // Clamp and band.
    let r = i.reference as i128 + 1;
    let bps = i.bps as u32 % 10_001;
    let (c, was) = clamp_bps(i.x as i128, r, bps);
    assert!(!diverges(c, r, bps));
    assert_eq!(was, c != i.x as i128);

    // TWAP: newest first, ages non-decreasing.
    let now = BASE + i.now as u64 % (60 * DAY);
    let period = 60 + i.period as u64 % 3_541;
    let mut age = 0u64;
    let pts: Vec<(i128, u64)> = i
        .points
        .iter()
        .take(32)
        .map(|&(p, gap)| {
            age += gap as u64 % 900;
            (p as i128 + 1, now - age)
        })
        .collect();
    let base = twap(now, period, pts.iter().copied());
    if let Some(t) = base {
        let used = &pts[..t.points as usize];
        let lo = used.iter().map(|p| p.0).min().unwrap();
        let hi = used.iter().map(|p| p.0).max().unwrap();
        assert!(lo <= t.price && t.price <= hi);
        assert!(t.anchor_ts <= now - period);
    }
    let mut pushed: Vec<(i128, u64)> = (0..i.pushes % 4)
        .map(|k| (i64::MAX as i128 - k as i128, now))
        .collect();
    pushed.extend(pts.iter().copied());
    let with = twap(now, period, pushed);
    assert_eq!(
        base.map(|t| (t.price, t.anchor_ts)),
        with.map(|t| (t.price, t.anchor_ts))
    );

    // Closed calendar with up to 16 closures of up to 7 days.
    let cl: Vec<(u64, u64)> = i
        .closures
        .iter()
        .take(MAX_CLOSURES)
        .map(|&(s, len)| {
            let s = BASE + s as u64 % (60 * DAY);
            (s, s + 1 + len as u64 % MAX_CLOSURE_LEN)
        })
        .collect();
    let closed =
        |t: u64| weekend_start(t, FRI, MON).is_some() || cl.iter().any(|&(s, e)| s <= t && t < e);
    match closed_start(now, FRI, MON, &cl) {
        Some(s) => {
            assert!(closed(now) && s <= now);
            assert_eq!(closed_start(s, FRI, MON, &cl), Some(s));
            let mid = s + (now - s) / 2;
            assert!(closed(mid));
            assert_eq!(closed_start(mid, FRI, MON, &cl), Some(s));
        }
        None => assert!(!closed(now)),
    }

    // Cost of corruption, inside `set_coc` / `set_config` bounds.
    let secured = 1 + (i.secured as i128 % MAX_SECURED);
    let ltv = 1 + i.ltv as u32 % 10_000;
    let step = 1 + i.step as u32 % 5_000;
    let safety = 10_000 + i.safety % 990_001;
    let cost = i.cost as i128;
    let required = coc_required(secured, ltv, step, safety);
    let exact = secured * ltv as i128 * step as i128 * safety as i128;
    assert_eq!(required <= cost, exact <= cost * BPS * BPS * BPS);
    let cap = coc_capacity(cost, step, safety);
    if secured * ltv as i128 <= cap * BPS {
        assert!(required <= cost);
    }
});
