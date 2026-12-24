//! Property-based tests (`proptest`) for the LMSR maths and for whole markets.
//!
//! Two layers:
//! - **Maths** (`crate::math`, plain integers, fast): random priors with 2 to 16
//!   buckets, `b` across the whole allowed range and random share vectors.
//! - **Contract** (the real `WeekendBell` in a Soroban test env): random market
//!   parameters, random buy/sell sequences by three traders, then settle or void.
//!
//! Case counts are fixed for CI and the RNG seed is fixed, so a run is
//! reproducible (see [`check`]). For a longer campaign set `WB_PROP_CASES` (cases per property) and
//! optionally `WB_PROP_SEED`, e.g. `WB_PROP_CASES=100000 cargo test --lib proptests`.
//! See `docs/AUDIT.md`.

use core::fmt::Debug;
use std::format;

use proptest::prelude::*;
use proptest::test_runner::{Config as PtConfig, RngAlgorithm, TestRng, TestRunner};
use soroban_sdk::{testutils::Ledger, Address, Symbol, Vec};

use super::fixtures;
use super::setup::*;
use crate::math::{self, Arr, MAX_N, SCALE};
use crate::{Error, Status, LASTPRICE_MIN_B, MAX_B, MAX_FEE_BPS, MIN_B, ODDS_SCALE, VOID_AFTER};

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

// ----- strategies -----

/// A prior of `n` buckets in bps: each at least 1, summing to 10,000.
fn prior_strategy(n: usize) -> impl Strategy<Value = std::vec::Vec<u32>> {
    proptest::collection::vec(1u32..=1_000, n).prop_map(move |w| {
        let tot: u32 = w.iter().sum();
        let mut p: std::vec::Vec<u32> = w.iter().map(|&x| (x * 10_000 / tot).max(1)).collect();
        // Give the remainder to (or take the excess from) the largest entry.
        let sum: i64 = p.iter().map(|&x| x as i64).sum();
        let k = (0..n).max_by_key(|&i| p[i]).unwrap();
        p[k] = (p[k] as i64 + 10_000 - sum) as u32;
        p
    })
}

/// `b` from `MIN_B` to `MAX_B`, spread over the orders of magnitude.
fn b_strategy() -> impl Strategy<Value = i128> {
    (7u32..=15, 1i128..=9).prop_map(|(e, m)| (m * 10i128.pow(e)).clamp(MIN_B, MAX_B))
}

/// A market's maths inputs: `ln(prior)` per bucket, the smallest prior and `b`.
#[derive(Clone, Debug)]
struct Lmsr {
    ln_p: std::vec::Vec<i128>,
    min_prior: u32,
    b: i128,
}

fn lmsr_strategy() -> impl Strategy<Value = Lmsr> {
    (2usize..=MAX_N)
        .prop_flat_map(|n| (prior_strategy(n), b_strategy()))
        .prop_map(|(p, b)| Lmsr {
            ln_p: p.iter().map(|&x| math::ln_bps(x)).collect(),
            min_prior: *p.iter().min().unwrap(),
            b,
        })
}

/// Shares per bucket, each up to `mult × b` (so prices span from ~0 to ~1).
fn shares(n: usize, b: i128, mult: i128) -> impl Strategy<Value = Arr> {
    proptest::collection::vec(0..=mult * b, n).prop_map(|v| {
        let mut a = [0i128; MAX_N];
        a[..v.len()].copy_from_slice(&v);
        a
    })
}

/// A market plus a starting state `s` and a non-negative trade `d`.
fn market_state_trade() -> impl Strategy<Value = (Lmsr, Arr, Arr)> {
    lmsr_strategy().prop_flat_map(|m| {
        let n = m.ln_p.len();
        let b = m.b;
        (Just(m), shares(n, b, 8), shares(n, b, 4))
    })
}

fn add(a: &Arr, b: &Arr) -> Arr {
    core::array::from_fn(|i| a[i] + b[i])
}

/// `C(s) - C(0)` in token units, rounded up (what buying `s` from an empty market
/// costs before fees).
fn cost_from_empty(m: &Lmsr, s: &Arr) -> i128 {
    let n = m.ln_p.len();
    math::buy_cost(&m.ln_p, &[0; MAX_N][..n], &s[..n], m.b)
}

// ----- maths properties -----

/// Buying never costs less than nothing, costs at least the smallest and at
/// most the largest amount bought (a complete set of one share per bucket
/// costs exactly one), and buying more never costs less.
#[test]
fn cost_is_bounded_and_monotone() {
    check(
        "cost_is_bounded_and_monotone",
        256,
        (market_state_trade(), 0usize..MAX_N),
        |((m, s, d), extra)| {
            let n = m.ln_p.len();
            prop_assume!(d[..n].iter().any(|&x| x > 0));
            let after = add(&s, &d);
            let c = math::buy_cost(&m.ln_p, &s[..n], &after[..n], m.b);
            let lo = *d[..n].iter().min().unwrap();
            let hi = *d[..n].iter().max().unwrap();
            prop_assert!(c >= lo, "cost {c} below the smallest leg {lo}");
            prop_assert!(c <= hi + 2, "cost {c} above the largest leg {hi}");
            // Buying one more unit on top, in any bucket, never lowers the cost.
            let mut more = after;
            more[extra % n] += 1 + m.b / 3;
            let c2 = math::buy_cost(&m.ln_p, &s[..n], &more[..n], m.b);
            prop_assert!(c2 + 1 >= c, "cost fell from {c} to {c2} when buying more");
            Ok(())
        },
    );
}

/// Convexity: in one bucket, the second block of `δ` shares costs at least as
/// much as the first (the price rises as you buy). Rounding is 1 unit.
#[test]
fn marginal_cost_rises() {
    check(
        "marginal_cost_rises",
        256,
        (market_state_trade(), 0usize..MAX_N, 1i128..=4),
        |((m, s, _), i, k)| {
            let n = m.ln_p.len();
            let i = i % n;
            let delta = k * m.b / 2;
            let mut s1 = s;
            s1[i] += delta;
            let mut s2 = s1;
            s2[i] += delta;
            let c1 = math::buy_cost(&m.ln_p, &s[..n], &s1[..n], m.b);
            let c2 = math::buy_cost(&m.ln_p, &s1[..n], &s2[..n], m.b);
            prop_assert!(c2 + 1 >= c1, "first block {c1}, second block {c2}");
            Ok(())
        },
    );
}

/// A buy sold straight back returns at least 2 base units less than it cost
/// (ceil + guard on the buy, floor - guard on the sell), before fees.
#[test]
fn round_trip_loses_at_least_the_guards() {
    check(
        "round_trip_loses_at_least_the_guards",
        256,
        market_state_trade(),
        |(m, s, d)| {
            let n = m.ln_p.len();
            prop_assume!(d[..n].iter().any(|&x| x > 0));
            let after = add(&s, &d);
            let paid = math::buy_cost(&m.ln_p, &s[..n], &after[..n], m.b);
            let got = math::sell_proceeds(&m.ln_p, &after[..n], &s[..n], m.b);
            prop_assert!(got >= 0);
            prop_assert!(
                paid - got >= 2 * math::ROUNDING_GUARD,
                "paid {paid} got {got}"
            );
            Ok(())
        },
    );
}

/// Splitting a buy into two never makes it cheaper (path independence, with
/// rounding on the pool's side).
#[test]
fn splitting_a_buy_never_helps() {
    check(
        "splitting_a_buy_never_helps",
        256,
        (market_state_trade(), 0u32..=100),
        |((m, s, d), cut)| {
            let n = m.ln_p.len();
            prop_assume!(d[..n].iter().any(|&x| x > 0));
            let part: Arr = core::array::from_fn(|i| d[i] * cut as i128 / 100);
            let mid = add(&s, &part);
            let end = add(&s, &d);
            let whole = math::buy_cost(&m.ln_p, &s[..n], &end[..n], m.b);
            let first = if part[..n].iter().any(|&x| x > 0) {
                math::buy_cost(&m.ln_p, &s[..n], &mid[..n], m.b)
            } else {
                0
            };
            let second = if mid != end {
                math::buy_cost(&m.ln_p, &mid[..n], &end[..n], m.b)
            } else {
                0
            };
            prop_assert!(
                first + second >= whole,
                "split {first} + {second} < whole {whole}"
            );
            Ok(())
        },
    );
}

/// Prices are in [0, 1] and sum to 1: within n units at the 1e7 odds scale
/// (never above), and within 1e-12 at 1e18.
#[test]
fn prices_sum_to_one() {
    check(
        "prices_sum_to_one",
        256,
        market_state_trade(),
        |(m, s, _)| {
            let n = m.ln_p.len();
            let x = math::state(&m.ln_p, &s[..n], m.b);
            let p7 = math::prices(&x[..n], ODDS_SCALE);
            let sum7: i128 = p7[..n].iter().sum();
            prop_assert!(p7[..n].iter().all(|&p| (0..=ODDS_SCALE).contains(&p)));
            prop_assert!(
                (ODDS_SCALE - n as i128..=ODDS_SCALE).contains(&sum7),
                "sum {sum7} (n {n})"
            );
            let p18 = math::prices(&x[..n], SCALE);
            let sum18: i128 = p18[..n].iter().sum();
            prop_assert!((sum18 - SCALE).abs() <= 1_000_000, "sum {sum18}");
            Ok(())
        },
    );
}

/// Solvency: for any outstanding shares, the deposit plus what buying them cost
/// covers the largest payout `max_i s_i` (the market maker's loss is at most
/// `b ln(1 / p_min)`).
#[test]
fn deposit_plus_cost_covers_every_outcome() {
    check(
        "deposit_plus_cost_covers_every_outcome",
        256,
        market_state_trade(),
        |(m, s, _)| {
            let n = m.ln_p.len();
            prop_assume!(s[..n].iter().any(|&x| x > 0));
            let deposit = math::max_loss(m.min_prior, m.b);
            let paid = cost_from_empty(&m, &s);
            let worst = *s[..n].iter().max().unwrap();
            prop_assert!(
                deposit + paid >= worst,
                "deposit {deposit} + paid {paid} < payout {worst}"
            );
            Ok(())
        },
    );
}

// ----- contract properties -----

/// TSLA 2026-02-09: settles as a live market in both fixture modes.
const FX: &str = "TSLA_2026-02-09";

/// One step of a random trading session.
#[derive(Clone, Debug)]
enum Op {
    /// `user` buys `amount` (in units of `b / 8`) in up to three buckets.
    Buy {
        user: usize,
        legs: [(usize, i128); 3],
    },
    /// `user` sells `pct`% of their holding in a bucket.
    Sell {
        user: usize,
        bucket: usize,
        pct: i128,
    },
    /// Ledger time moves on by `secs`.
    Wait { secs: u64 },
}

fn op_strategy() -> impl Strategy<Value = Op> {
    prop_oneof![
        4 => (0usize..3, proptest::array::uniform3((0usize..MAX_N, 0i128..=32)))
            .prop_map(|(user, legs)| Op::Buy { user, legs }),
        3 => (0usize..3, 0usize..MAX_N, 1i128..=100)
            .prop_map(|(user, bucket, pct)| Op::Sell { user, bucket, pct }),
        1 => (1u64..=120).prop_map(|secs| Op::Wait { secs }),
    ]
}

/// Random market parameters: 2 to 16 buckets (sorted distinct edges inside ±10%
/// so the mark is easy to bound), a prior, `b` and a fee.
#[derive(Clone, Debug)]
struct Params {
    edges: std::vec::Vec<i32>,
    prior: std::vec::Vec<u32>,
    b: i128,
    fee_bps: u32,
}

fn params_strategy() -> impl Strategy<Value = Params> {
    (1usize..MAX_N)
        .prop_flat_map(|k| {
            (
                proptest::collection::btree_set(-1_000i32..=1_000, k),
                prior_strategy(k + 1),
                prop_oneof![Just(MIN_B), Just(LASTPRICE_MIN_B), 1i128..=1_000],
                0u32..=MAX_FEE_BPS,
            )
        })
        .prop_map(|(edges, prior, b, fee_bps)| Params {
            edges: edges.into_iter().collect(),
            prior,
            // Small markets (b < LASTPRICE_MIN_B) do not feed the mark; most cases do.
            b: if b <= 1_000 { b * ONE } else { b },
            fee_bps,
        })
}

struct Session {
    c: Ctx,
    id: u32,
    users: [Address; 3],
    n: usize,
    lo_mark: i128,
    hi_mark: i128,
}

fn start(p: &Params) -> Session {
    let fx = fixtures::load(FX);
    let c = Ctx::live_for_fixture(&fx);
    c.env.cost_estimate().budget().reset_unlimited();
    let env = &c.env;
    let id = c.wb.create_market(
        &c.funder,
        &Symbol::new(env, &fx.symbol),
        &fx.feed_id,
        &fx.reference.bytes(env),
        &fx.reference.ts_us,
        &fx.open.ts_us,
        &(fx.open.ts_us / 1_000_000 - 3_600),
        &p.b,
        &p.fee_bps,
        &Vec::from_slice(env, &p.edges),
        &Vec::from_slice(env, &p.prior),
        &false,
        &None,
    );
    // The mark is ref * (1 + E / 1e4) with E a sub-probability-weighted mean of the
    // bucket midpoints, which lie in [e_0 - 100, e_last + 100] bps.
    let ref7 = fx.ref_price as i128 * 100;
    let lo_bps = (p.edges[0] as i128 - 100).min(0);
    let hi_bps = (*p.edges.last().unwrap() as i128 + 100).max(0);
    let users = [c.alice.clone(), c.bob.clone(), c.carol.clone()];
    Session {
        id,
        users,
        n: p.edges.len() + 1,
        lo_mark: ref7 + ref7 * lo_bps / 10_000 - 1,
        hi_mark: ref7 + ref7 * hi_bps / 10_000 + 1,
        c,
    }
}

impl Session {
    /// Applies one op. Returns an error string on any unexpected contract error.
    fn apply(&self, op: &Op, b: i128) -> Result<(), std::string::String> {
        let c = &self.c;
        match *op {
            Op::Buy { user, legs } => {
                let mut v = crate::storage::zeros(&c.env, self.n as u32);
                for (bucket, amt) in legs {
                    let i = (bucket % self.n) as u32;
                    v.set(i, v.get_unchecked(i) + amt * (b / 8));
                }
                if v.iter().all(|x| x == 0) {
                    return Ok(());
                }
                let r = c.wb.try_buy(&self.users[user], &self.id, &v, &i128::MAX);
                match r {
                    Ok(Ok(_)) => Ok(()),
                    other => Err(std::format!("buy {v:?} -> {other:?}")),
                }
            }
            Op::Sell { user, bucket, pct } => {
                let u = &self.users[user];
                let i = (bucket % self.n) as u32;
                let held = c.wb.position(&self.id, u).get_unchecked(i);
                let amt = held * pct / 100;
                if amt == 0 {
                    return Ok(());
                }
                let mut v = crate::storage::zeros(&c.env, self.n as u32);
                v.set(i, amt);
                match c.wb.try_sell(u, &self.id, &v, &0) {
                    Ok(Ok(_)) => Ok(()),
                    other => Err(std::format!("sell {v:?} -> {other:?}")),
                }
            }
            Op::Wait { secs } => {
                c.advance(secs);
                Ok(())
            }
        }
    }

    /// The invariants that hold after every trade.
    fn check(&self, feeds_mark: bool) -> Result<(), TestCaseError> {
        let c = &self.c;
        let m = c.wb.get_market(&self.id);
        prop_assert_eq!(c.balance(&c.wb.address), m.collateral + m.fees);
        for s in m.shares.iter() {
            prop_assert!(m.collateral >= s, "insolvent: {} < {}", m.collateral, s);
        }
        let odds = c.wb.odds(&self.id);
        let sum: i128 = odds.iter().sum();
        prop_assert!(
            (ODDS_SCALE - self.n as i128..=ODDS_SCALE).contains(&sum),
            "odds sum {}",
            sum
        );
        let mark = c.wb.implied_open(&self.id);
        prop_assert!(
            (self.lo_mark..=self.hi_mark).contains(&mark),
            "implied open {} outside [{}, {}]",
            mark,
            self.lo_mark,
            self.hi_mark
        );
        if feeds_mark {
            let lp =
                c.wb.lastprice(&crate::Asset::Other(Symbol::new(&c.env, "TSLA")))
                    .unwrap();
            prop_assert_eq!(lp.price, mark);
        }
        Ok(())
    }
}

/// Random trading, then settlement: after every trade the contract holds
/// exactly `collateral + fees`, collateral covers every outcome, odds sum to ~1
/// and the mark stays inside the bucket range (and equals `lastprice`). After
/// settlement every winner is paid, the funder takes the rest, and the contract
/// is exactly empty.
#[test]
fn random_trading_then_settle_drains_exactly() {
    check(
        "random_trading_then_settle_drains_exactly",
        48,
        (
            params_strategy(),
            proptest::collection::vec(op_strategy(), 1..40),
        ),
        |(p, ops)| {
            let s = start(&p);
            let feeds = p.b >= LASTPRICE_MIN_B;
            s.check(feeds)?;
            for op in &ops {
                if let Err(e) = s.apply(op, p.b) {
                    prop_assert!(false, "{}", e);
                }
                s.check(feeds)?;
            }
            let c = &s.c;
            let fx = fixtures::load(FX);
            c.to_open(&fx);
            c.wb.settle(&s.id, &fx.open.bytes(&c.env));
            let m = c.wb.get_market(&s.id);
            prop_assert_eq!(m.status, Status::Settled);
            let w = m.winning;
            let mut paid = 0;
            for u in &s.users {
                if c.wb.position(&s.id, u).get_unchecked(w) > 0 {
                    paid += c.wb.claim(u, &s.id);
                } else {
                    prop_assert_eq!(c.wb.try_claim(u, &s.id), Err(Ok(Error::NothingToClaim)));
                }
            }
            prop_assert_eq!(paid, m.shares.get_unchecked(w));
            prop_assert!(c.wb.withdraw_funder(&s.id) >= 0);
            prop_assert_eq!(c.balance(&c.wb.address), 0);
            Ok(())
        },
    );
}

/// Random trading, then a void: total refunds never exceed the collateral at
/// the void (nor the reserve), the funder's share is never negative, and once
/// everyone is refunded and the funder withdraws, the contract is exactly empty.
#[test]
fn random_trading_then_void_never_overpays() {
    check(
        "random_trading_then_void_never_overpays",
        48,
        (
            params_strategy(),
            proptest::collection::vec(op_strategy(), 1..40),
            any::<bool>(),
        ),
        |(p, ops, funder_first)| {
            let s = start(&p);
            for op in &ops {
                if let Err(e) = s.apply(op, p.b) {
                    prop_assert!(false, "{}", e);
                }
            }
            let c = &s.c;
            let m = c.wb.get_market(&s.id);
            let void_at = (m.open_ts_us / 1_000_000).max(m.close_ts) + VOID_AFTER;
            c.env.ledger().set_timestamp(void_at);
            c.wb.void_market(&s.id);
            let at_void = c.wb.get_market(&s.id);
            let mut out = 0;
            if funder_first {
                let w = c.wb.withdraw_funder(&s.id);
                prop_assert!(w >= 0);
                out += w;
            }
            let mut refunds = 0;
            for u in &s.users {
                let pos = c.wb.position(&s.id, u);
                if pos.iter().any(|x| x > 0) {
                    // Every refund is paid in full at the frozen prices: the reserve
                    // never runs short, whatever the order.
                    let p = c
                        .env
                        .as_contract(&c.wb.address, || crate::storage::void_prices(&c.env, s.id));
                    let value: i128 = pos.iter().zip(p.iter()).map(|(q, p)| q * p).sum();
                    let r = c.wb.refund(u, &s.id);
                    prop_assert_eq!(r, value / SCALE);
                    refunds += r;
                } else {
                    prop_assert_eq!(c.wb.try_refund(u, &s.id), Err(Ok(Error::NothingToClaim)));
                }
            }
            prop_assert!(
                refunds <= at_void.collateral,
                "refunds {} > collateral {}",
                refunds,
                at_void.collateral
            );
            out += refunds + c.wb.withdraw_funder(&s.id);
            prop_assert_eq!(out, at_void.collateral + at_void.fees);
            prop_assert_eq!(c.balance(&c.wb.address), 0);
            Ok(())
        },
    );
}
