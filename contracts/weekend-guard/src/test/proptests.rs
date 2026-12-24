//! Property-based tests (`proptest`) for the guard rules and for whole weekends.
//!
//! - **Rules** (`crate::rules`, plain integers): the band clamp, the TWAP, the
//!   closure calendar and the cost-of-corruption threshold.
//! - **Contract** (the real `WeekendGuard` against the mock mark oracle, and against
//!   the committed Weekend Bell Wasm for the cost-of-corruption check): random
//!   configs, random mark moves, atomic pushes and refreshes over a weekend.
//!
//! Case counts are fixed for CI and the RNG seed is fixed (see [`check`]). For a
//! longer campaign set `WB_PROP_CASES` (cases per property) and optionally
//! `WB_PROP_SEED`, e.g. `WB_PROP_CASES=100000 cargo test --lib proptests`. See
//! `docs/AUDIT.md`.

use core::fmt::Debug;
use std::format;

use proptest::prelude::*;
use proptest::test_runner::{Config as PtConfig, RngAlgorithm, TestRng, TestRunner};
use soroban_sdk::{Symbol, Vec};

use super::*;
use crate::rules::{
    clamp_bps, closed_start, coc_capacity, coc_required, diverges, twap, weekend_start, BPS,
    MAX_CLOSURES, MAX_CLOSURE_LEN, MAX_SECURED, SAFETY_RANGE,
};

/// Runs `test` on `cases` inputs drawn from `strategy` (`WB_PROP_CASES` overrides
/// `cases`), from a fixed seed mixed with `name` (`WB_PROP_SEED` overrides the
/// seed). On failure, panics with the shrunk (minimal) failing input. No regression
/// files are written.
pub fn check<S>(
    name: &str,
    cases: u32,
    strategy: S,
    test: impl Fn(S::Value) -> Result<(), TestCaseError>,
) where
    S: Strategy,
    S::Value: Debug,
{
    let env_u64 = |k: &str| std::env::var(k).ok().and_then(|v| v.parse::<u64>().ok());
    let cases = env_u64("WB_PROP_CASES").map_or(cases, |n| n as u32);
    let mut seed = env_u64("WB_PROP_SEED").unwrap_or(0x5eed_0000_be11);
    for b in name.bytes() {
        seed = seed.wrapping_mul(0x100_0000_01b3).wrapping_add(b as u64);
    }
    let mut bytes = [0u8; 32];
    for (i, chunk) in bytes.chunks_mut(8).enumerate() {
        chunk.copy_from_slice(&seed.rotate_left(i as u32 * 16).to_le_bytes());
    }
    let config = PtConfig {
        cases,
        failure_persistence: None,
        ..PtConfig::default()
    };
    let rng = TestRng::from_seed(RngAlgorithm::ChaCha, &bytes);
    let mut runner = TestRunner::new_with_rng(config, rng);
    if let Err(e) = runner.run(&strategy, test) {
        panic!("{name}: {e}");
    }
    std::println!("{name}: {cases} cases passed");
}

const FRI: u64 = 20 * HOUR;
const MON: u64 = 14 * HOUR + 1_800;

// ----- rules -----

/// The clamp never leaves the band, is the identity inside it, and reports
/// clamping exactly when it changed the value.
#[test]
fn clamp_stays_in_band() {
    check(
        "clamp_stays_in_band",
        1_024,
        (
            1i128..=1_000_000_000_000_000,
            0u32..=10_000,
            -100_000i128..=100_000,
        ),
        |(reference, bps, rel)| {
            // x from -10x to +10x around the reference.
            let x = reference + reference * rel / 10_000;
            let (c, was) = clamp_bps(x, reference, bps);
            let d = reference * bps as i128 / BPS;
            prop_assert!(reference - d <= c && c <= reference + d);
            prop_assert!(!diverges(c, reference, bps));
            prop_assert_eq!(was, c != x);
            if reference - d <= x && x <= reference + d {
                prop_assert_eq!(c, x);
            }
            Ok(())
        },
    );
}

/// A mark history, newest first: `(price, seconds before now)` with ages
/// non-decreasing.
fn history() -> impl Strategy<Value = std::vec::Vec<(i128, u64)>> {
    proptest::collection::vec((1i128..=10_000_000_000, 0u64..=400), 0..12).prop_map(|v| {
        let mut age = 0;
        v.into_iter()
            .map(|(p, gap)| {
                age += gap;
                (p, age)
            })
            .collect()
    })
}

const NOW: u64 = 1_000_000;

fn pts(h: &[(i128, u64)]) -> std::vec::Vec<(i128, u64)> {
    h.iter().map(|&(p, age)| (p, NOW - age)).collect()
}

/// Points stamped `now` (trades in the current transaction) change nothing in the
/// average: price and anchor are exactly those of the history without them.
#[test]
fn twap_ignores_points_stamped_now() {
    check(
        "twap_ignores_points_stamped_now",
        1_024,
        (
            history(),
            proptest::collection::vec(1i128..=i64::MAX as i128, 1..6),
            60u64..=3_600,
        ),
        |(h, pushes, period)| {
            let base = twap(NOW, period, pts(&h));
            let mut with: std::vec::Vec<(i128, u64)> = pushes.iter().map(|&p| (p, NOW)).collect();
            with.extend(pts(&h));
            let pushed = twap(NOW, period, with);
            match (base, pushed) {
                (Some(a), Some(b)) => {
                    prop_assert_eq!(a.price, b.price);
                    prop_assert_eq!(a.anchor_ts, b.anchor_ts);
                    prop_assert_eq!(b.spot, pushes[0]);
                }
                (None, None) => {}
                (a, b) => prop_assert!(false, "base {:?} vs pushed {:?}", a, b),
            }
            Ok(())
        },
    );
}

/// The average lies between the smallest and largest point it uses, is anchored
/// at or before the period start, and is `None` exactly when the history does not
/// reach back to the period start.
#[test]
fn twap_is_a_weighted_mean_of_its_points() {
    check(
        "twap_is_a_weighted_mean_of_its_points",
        1_024,
        (history(), 60u64..=3_600),
        |(h, period)| {
            let p = pts(&h);
            match twap(NOW, period, p.clone()) {
                Some(t) => {
                    let used = &p[..t.points as usize];
                    let lo = used.iter().map(|x| x.0).min().unwrap();
                    let hi = used.iter().map(|x| x.0).max().unwrap();
                    prop_assert!(lo <= t.price && t.price <= hi);
                    prop_assert!(t.anchor_ts <= NOW - period);
                    prop_assert_eq!(t.spot, p[0].0);
                }
                None => prop_assert!(p.iter().all(|x| x.1 > NOW - period)),
            }
            Ok(())
        },
    );
}

/// A push to `top` held for `held` of `period` seconds over a flat `base` moves
/// the average by exactly the fraction it was held (floored).
#[test]
fn twap_weights_a_held_push_by_time() {
    check(
        "twap_weights_a_held_push_by_time",
        1_024,
        (
            1i128..=10_000_000_000,
            1i128..=10_000_000_000,
            60u64..=3_600,
            0u64..=3_600,
        ),
        |(base, top, period, held)| {
            let held = held.min(period);
            let t = twap(NOW, period, [(top, NOW - held), (base, 1)]).unwrap();
            let want = (top * held as i128 + base * (period - held) as i128) / period as i128;
            prop_assert_eq!(t.price, want);
            Ok(())
        },
    );
}

/// Random closures (up to 16, each up to 7 days, anywhere in a 6-week span).
fn closures() -> impl Strategy<Value = std::vec::Vec<(u64, u64)>> {
    proptest::collection::vec((0u64..42 * DAY, 1u64..=MAX_CLOSURE_LEN), 0..=MAX_CLOSURES).prop_map(
        |v| {
            v.into_iter()
                .map(|(s, len)| (FRIDAY - 7 * DAY + s, FRIDAY - 7 * DAY + s + len))
                .collect()
        },
    )
}

fn is_closed(t: u64, cl: &[(u64, u64)]) -> bool {
    weekend_start(t, FRI, MON).is_some() || cl.iter().any(|&(s, e)| s <= t && t < e)
}

/// The closed calendar: `now` is closed iff it is in a weekend window or a
/// closure; the window start is closed, is at or before `now`, and every moment
/// from it to `now` is closed and maps to the same start (a window never splits).
#[test]
fn closed_windows_are_contiguous() {
    check(
        "closed_windows_are_contiguous",
        1_024,
        (
            closures(),
            0u64..42 * DAY,
            proptest::collection::vec(0u64..=1_000, 4),
        ),
        |(cl, off, picks)| {
            let now = FRIDAY - 7 * DAY + off;
            let got = closed_start(now, FRI, MON, &cl);
            prop_assert_eq!(got.is_some(), is_closed(now, &cl), "now {}", now);
            if let Some(s) = got {
                prop_assert!(s <= now);
                prop_assert_eq!(closed_start(s, FRI, MON, &cl), Some(s));
                for k in picks {
                    let t = s + (now - s) * k / 1_000;
                    prop_assert!(is_closed(t, &cl), "gap at {} in [{}, {}]", t, s, now);
                    prop_assert_eq!(closed_start(t, FRI, MON, &cl), Some(s), "t {}", t);
                }
            }
            Ok(())
        },
    );
}

/// The cost-of-corruption check refuses exactly when the cost is below
/// `secured × ltv × step × safety`, and capacity is the exact borrowing threshold:
/// the check passes iff `secured × ltv ≤ cost × 10^12 / (step × safety)`, which is
/// within one quote unit (per 10,000 bps of LTV) of `capacity`.
#[test]
fn coc_refuses_exactly_below_the_threshold() {
    check(
        "coc_refuses_exactly_below_the_threshold",
        1_024,
        (
            1i128..=MAX_SECURED,
            1u32..=10_000,
            1u32..=5_000,
            SAFETY_RANGE,
            0i128..=1_000_000_000_000_000_000,
        ),
        |(secured, ltv, step, safety, cost)| {
            let required = coc_required(secured, ltv, step, safety);
            let exact = secured * ltv as i128 * step as i128 * safety as i128;
            // `required` is the exact product rounded up.
            prop_assert!(required * BPS * BPS * BPS >= exact);
            prop_assert!((required - 1) * BPS * BPS * BPS < exact);
            let ok = required <= cost;
            prop_assert_eq!(ok, exact <= cost * BPS * BPS * BPS);
            let cap = coc_capacity(cost, step, safety);
            let borrow = secured * ltv as i128;
            if borrow <= cap * BPS {
                prop_assert!(ok, "within capacity but refused");
            }
            if ok {
                prop_assert!(borrow < (cap + 1) * BPS, "passed above capacity");
            }
            Ok(())
        },
    );
}

// ----- contract: a random weekend against the mock mark -----

/// One step of a random weekend.
#[derive(Clone, Debug)]
enum Op {
    /// The mark moves to `bps` from the reference (-99% to +10,000%), `ago`
    /// seconds before now.
    Mark { bps: i128, ago: u64 },
    /// Buy, `refresh_mark`, sell in one transaction: two points stamped now around
    /// the refresh.
    AtomicPush { bps: i128 },
    /// Anyone calls `refresh_mark`.
    Refresh,
    /// Time moves on.
    Wait { secs: u64 },
}

fn op() -> impl Strategy<Value = Op> {
    prop_oneof![
        3 => (-9_900i128..=1_000_000, 0u64..=600).prop_map(|(bps, ago)| Op::Mark { bps, ago }),
        1 => (-9_900i128..=1_000_000).prop_map(|bps| Op::AtomicPush { bps }),
        4 => Just(Op::Refresh),
        3 => prop_oneof![1u64..=900, 900u64..=6 * HOUR].prop_map(|secs| Op::Wait { secs }),
    ]
}

/// A random guard config inside what `set_config` accepts.
#[derive(Clone, Debug)]
struct Cfg {
    band_bps: u32,
    max_move_bps: u32,
    min_interval: u64,
    clamp: bool,
    hold: bool,
    /// A Monday holiday after the weekend (joined to it).
    monday_holiday: bool,
}

fn cfg() -> impl Strategy<Value = Cfg> {
    (
        1u32..=5_000,
        1u32..=5_000,
        0u64..=900,
        any::<bool>(),
        any::<bool>(),
        any::<bool>(),
    )
        .prop_map(
            |(band_bps, max_move_bps, min_interval, clamp, hold, monday_holiday)| Cfg {
                band_bps,
                max_move_bps,
                min_interval,
                clamp,
                hold,
                monday_holiday,
            },
        )
}

/// Over a random weekend (Friday close to the Wednesday after), whatever the mark
/// does: every stored snapshot moved at most `max_move_bps` from the previous one
/// of its window (the first from the Friday reference) and at least `min_interval`
/// after it; a same-transaction push never changes what is stored; a served
/// weekend price is always inside the band; and a held price (`Hold` mode, on a
/// closure or a stale or refused mark) is exactly the last price the guard served,
/// with its own timestamp. In `Strict` mode nothing is served outside a fresh
/// Pyth price or a fresh in-band snapshot.
#[test]
fn a_random_weekend_respects_every_cap() {
    check(
        "a_random_weekend_respects_every_cap",
        64,
        (cfg(), proptest::collection::vec(op(), 1..60)),
        |(c, ops)| {
            let config = Config {
                band_bps: c.band_bps,
                max_move_bps: c.max_move_bps,
                min_interval: c.min_interval,
                policy: if c.clamp {
                    BandPolicy::Clamp
                } else {
                    BandPolicy::Refuse
                },
                ..default_config()
            };
            let t = setup_with(Some(config.clone()));
            if c.hold {
                t.guard.set_mode(&Mode::Hold);
            }
            let monday_open = FRIDAY + 3 * DAY + MON;
            if c.monday_holiday {
                t.guard.set_closures(&soroban_sdk::vec![
                    &t.env,
                    Closure {
                        start: monday_open,
                        end: monday_open + DAY,
                    }
                ]);
            }
            t.friday_ref();
            // Last price the guard served (the Friday reference, then each in-band
            // or clamped snapshot).
            let mut last_served = PriceData {
                price: REF,
                timestamp: FRI_CLOSE - 1,
            };
            let mut prev: Option<(i128, u64)> = None; // (snapshot price, time)
            let mut now = FRI_CLOSE + 600;
            t.at(now);
            t.mark_at(REF, FRI_CLOSE);
            let tsla = other(&t.env, "TSLA");
            for op in &ops {
                match *op {
                    Op::Mark { bps, ago } => {
                        let ts = now.saturating_sub(ago).max(FRI_CLOSE);
                        let last = t.mark.history(&tsla).last().map_or(0, |p| p.timestamp);
                        t.mark_at(pct(bps).max(1), ts.max(last));
                    }
                    Op::Wait { secs } => {
                        now += secs;
                        t.at(now);
                    }
                    Op::Refresh | Op::AtomicPush { .. } => {
                        let before = t.mark.prices(&tsla, &crate::MARK_POINTS);
                        if let Op::AtomicPush { bps } = *op {
                            t.mark_at(pct(bps).max(1), now);
                        }
                        let r = t.guard.try_refresh_mark(&t.tsla);
                        if let Op::AtomicPush { .. } = *op {
                            t.mark_at(before.as_ref().unwrap().get_unchecked(0).price, now);
                        }
                        match r {
                            Ok(Ok(stored)) => {
                                let snap = t.guard.mark_snapshot(&t.tsla).unwrap();
                                prop_assert_eq!(snap.price, stored.price);
                                // The raw average is that of the history before any
                                // point stamped in this transaction.
                                let want = twap(
                                    now,
                                    crate::DEFAULT_MARK_TWAP,
                                    before.unwrap().iter().map(|p| (p.price, p.timestamp)),
                                )
                                .unwrap();
                                prop_assert_eq!(snap.raw, want.price);
                                let window = closed_start(now, FRI, MON, &closures_of(&t)).unwrap();
                                let (from, since) = match prev {
                                    Some((p, ts)) if snap.window == window && ts >= window => {
                                        (p, Some(ts))
                                    }
                                    _ => (REF, None),
                                };
                                prop_assert!(
                                    (stored.price - from).abs() * BPS
                                        <= from * c.max_move_bps as i128,
                                    "step {} -> {} over {} bps",
                                    from,
                                    stored.price,
                                    c.max_move_bps
                                );
                                if let Some(ts) = since {
                                    prop_assert!(now - ts >= c.min_interval);
                                }
                                prev = Some((stored.price, now));
                                if !diverges(stored.price, REF, c.band_bps) {
                                    last_served = stored.clone();
                                } else if c.clamp {
                                    last_served = PriceData {
                                        price: clamp_bps(stored.price, REF, c.band_bps).0,
                                        timestamp: now,
                                    };
                                }
                            }
                            Err(Ok(
                                Error::TooSoon
                                | Error::MarkUnavailable
                                | Error::MarkBeforeWindow
                                | Error::NotWeekend
                                | Error::NoReference,
                            )) => {}
                            other => prop_assert!(false, "refresh_mark: {:?}", other),
                        }
                    }
                }
                let (v, p) = t.quote();
                match v {
                    Verdict::Weekend | Verdict::WeekendClamped => {
                        let p = p.unwrap();
                        prop_assert!(!diverges(p.price, REF, c.band_bps), "served {:?}", p);
                        prop_assert_eq!(p, last_served.clone());
                    }
                    Verdict::Held => {
                        prop_assert!(c.hold, "held in Strict mode");
                        prop_assert_eq!(p.unwrap(), last_served.clone());
                    }
                    Verdict::Regular => {
                        prop_assert!(now <= FRI_CLOSE - 1 + config.max_age);
                        prop_assert_eq!(p.unwrap().price, REF);
                    }
                    _ => {
                        prop_assert!(p.is_none(), "{:?} with a price", v);
                        prop_assert!(
                            !c.hold || v == Verdict::UnknownAsset,
                            "Hold refused: {:?}",
                            v
                        );
                    }
                }
                if now > FRIDAY + 5 * DAY {
                    break;
                }
            }
            Ok(())
        },
    );
}

fn closures_of(t: &T) -> std::vec::Vec<(u64, u64)> {
    t.guard
        .closures()
        .iter()
        .map(|c| (c.start, c.end))
        .collect()
}

// ----- contract: the cost-of-corruption check against the real Weekend Bell -----

/// Against the committed Weekend Bell Wasm with random depth, a random trade
/// before the check and a random lender: `refresh_mark` refuses with
/// `Unaffordable` exactly when the cheaper one-step move of the forecast (read
/// straight from the bell's `mark_cost`) costs less than `secured × ltv × step ×
/// safety`, and stores nothing when it refuses.
#[test]
fn coc_check_matches_the_bells_own_cost() {
    check(
        "coc_check_matches_the_bells_own_cost",
        24,
        (
            prop_oneof![Just(100i128), Just(300), 10i128..=2_000],
            0usize..12,
            0i128..=200,
            1i128..=2_000_000,
            1u32..=10_000,
            10_000u32..=100_000,
        ),
        |(b, bucket, amount, secured_usd, ltv_bps, safety_bps)| {
            let l = live_bell_b(b);
            let t = &l.t;
            t.env.cost_estimate().budget().reset_unlimited();
            if amount > 0 {
                let mut v = Vec::new(&t.env);
                for i in 0..12 {
                    v.push_back(if i == bucket { amount * USD } else { 0 });
                }
                l.bell.buy(&l.trader, &l.market, &v, &i128::MAX);
            }
            t.at(FIRST_STEP + 600);
            let c = CocConfig {
                symbol: Symbol::new(&t.env, "TSLA"),
                secured: secured_usd * USD,
                ltv_bps,
                safety_bps,
            };
            t.guard.set_coc(&t.tsla, &Some(c));
            let step = t.guard.config().max_move_bps;
            let cost_of = |bps: i32| match l.bell.try_mark_cost(&l.market, &bps) {
                Ok(Ok(m)) if m.cost > 0 => Some(m.cost),
                _ => None,
            };
            let cost = match (cost_of(step as i32), cost_of(-(step as i32))) {
                (Some(u), Some(d)) => u.min(d),
                (Some(u), None) => u,
                (None, Some(d)) => d,
                (None, None) => {
                    prop_assert_eq!(
                        t.guard.try_refresh_mark(&t.tsla),
                        Err(Ok(Error::NoMarketCost))
                    );
                    return Ok(());
                }
            };
            let required = coc_required(secured_usd * USD, ltv_bps, step, safety_bps);
            let q = t.guard.coc_quote(&t.tsla).unwrap();
            prop_assert_eq!(
                (q.cost, q.required, q.ok),
                (cost, required, required <= cost)
            );
            match t.guard.try_refresh_mark(&t.tsla) {
                Ok(Ok(_)) => prop_assert!(required <= cost, "stored although unaffordable"),
                Err(Ok(Error::Unaffordable)) => {
                    prop_assert!(required > cost, "refused although affordable");
                    prop_assert_eq!(t.guard.mark_snapshot(&t.tsla), None);
                }
                other => prop_assert!(false, "refresh_mark: {:?}", other),
            }
            // The boundary: with a 1% step and a 100x safety factor, `required` is
            // exactly `secured`, so a lender of exactly `cost` must pass.
            t.at(FIRST_STEP + 1_200);
            t.guard.set_config(&Config {
                max_move_bps: 100,
                ..default_config()
            });
            let Some(cost) = [cost_of(100), cost_of(-100)].into_iter().flatten().min() else {
                return Ok(());
            };
            let edge = CocConfig {
                symbol: Symbol::new(&t.env, "TSLA"),
                secured: cost,
                ltv_bps: 10_000,
                safety_bps: 1_000_000,
            };
            t.guard.set_coc(&t.tsla, &Some(edge));
            let q = t.guard.coc_quote(&t.tsla).unwrap();
            prop_assert_eq!((q.cost, q.required, q.ok), (cost, cost, true));
            prop_assert!(t.guard.try_refresh_mark(&t.tsla).is_ok());
            Ok(())
        },
    );
}
