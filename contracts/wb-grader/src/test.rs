//! Tests against the committed Weekend Bell builds: v3 (`weekend-bell/dist`, the
//! live CBY7KWF4…SZ6D bytecode) and v2 (`testdata/`, the live CB63FPWJ…CAGT
//! bytecode, from git). Synthetic prices signed with the public test key from
//! `wb_pyth_sign`, verified by `wb_mock_verifier`.

use soroban_sdk::{
    testutils::{Address as _, Events as _, Ledger},
    vec, Address, Bytes, BytesN, Env, Symbol, Vec,
};
use wb_pyth_sign::{self as signing, Feed, TEST_SECRET};

use crate::{Error, Grade, Record, Scores, WbGrader, WbGraderClient};

mod verifier {
    soroban_sdk::contractimport!(file = "../mock-verifier/dist/wb_mock_verifier.wasm");
}

#[allow(clippy::too_many_arguments)]
mod bell3 {
    soroban_sdk::contractimport!(file = "../weekend-bell/dist/weekend_bell.wasm");
}

#[allow(clippy::too_many_arguments)]
mod bell2 {
    soroban_sdk::contractimport!(file = "testdata/weekend_bell_v2.wasm");
}

const DAY: u64 = 86_400;
const HOUR: u64 = 3_600;
const FRIDAY: u64 = 1_797_552_000;
const FRI_CLOSE: u64 = FRIDAY + 21 * HOUR;
const OPEN: u64 = FRIDAY + 3 * DAY + 14 * HOUR + 30 * 60;
const CLOSE: u64 = OPEN - HOUR;
const TSLA: u32 = 1435;
const QQQ: u32 = 1363;
/// $400.00000 with exponent −5.
const REF: i64 = 40_000_000;
const SHARE: i128 = 10_000_000;

fn edges(env: &Env) -> Vec<i32> {
    vec![env, -600, -400, -250, -150, -50, 50, 150, 250, 400, 600]
}
fn prior(env: &Env) -> Vec<u32> {
    vec![
        env, 100, 346, 948, 1169, 1556, 1715, 1565, 1181, 965, 355, 100,
    ]
}

fn msg(env: &Env, feed_id: u32, ts: u64, mantissa: i64) -> Bytes {
    let f = Feed {
        feed_id,
        price: Some(mantissa),
        exponent: -5,
        publishers: 10,
        session: 0,
    };
    Bytes::from_slice(
        env,
        &signing::signed_message(ts * 1_000_000, signing::CHANNEL_200MS, f),
    )
}

fn bucket(env: &Env, i: u32, amount: i128) -> Vec<i128> {
    let mut v = Vec::new(env);
    for j in 0..11 {
        v.push_back(if j == i { amount } else { 0 });
    }
    v
}

struct Fx {
    env: Env,
    admin: Address,
    trader: Address,
    v3: Address,
    v2: Address,
    grader: WbGraderClient<'static>,
}

impl Fx {
    fn new() -> Fx {
        let env = Env::default();
        env.mock_all_auths_allowing_non_root_auth();
        env.ledger().set_timestamp(FRI_CLOSE + 40);
        let admin = Address::generate(&env);
        let trader = Address::generate(&env);
        let sac = env.register_stellar_asset_contract_v2(admin.clone());
        let mint = soroban_sdk::token::StellarAssetClient::new(&env, &sac.address());
        mint.mint(&admin, &(10_000_000 * SHARE));
        mint.mint(&trader, &(10_000_000 * SHARE));
        let key = BytesN::from_array(&env, &signing::public_key(&TEST_SECRET));
        let pyth = env.register(verifier::WASM, (key,));
        let v3 = env.register(bell3::WASM, (admin.clone(), sac.address(), pyth.clone()));
        let v2 = env.register(bell2::WASM, (admin.clone(), sac.address(), pyth));
        for (s, f) in [("TSLA", TSLA), ("QQQ", QQQ)] {
            bell3::Client::new(&env, &v3).set_feed(&Symbol::new(&env, s), &f);
            bell2::Client::new(&env, &v2).set_feed(&Symbol::new(&env, s), &f);
        }
        let gid = env.register(WbGrader, (vec![&env, v2.clone(), v3.clone()],));
        let grader = WbGraderClient::new(&env, &gid);
        Fx {
            env,
            admin,
            trader,
            v3,
            v2,
            grader,
        }
    }
    fn at(&self, ts: u64) {
        self.env.ledger().set_timestamp(ts);
    }
    fn b3(&self) -> bell3::Client<'_> {
        bell3::Client::new(&self.env, &self.v3)
    }
    fn b2(&self) -> bell2::Client<'_> {
        bell2::Client::new(&self.env, &self.v2)
    }
    /// A live (non-replay) market, b = 100 tokens, on v3.
    fn market3(&self, sym: &str, feed: u32, replay: bool) -> u32 {
        let e = &self.env;
        self.b3().create_market(
            &self.admin,
            &Symbol::new(e, sym),
            &feed,
            &msg(e, feed, FRI_CLOSE - 1, REF),
            &((FRI_CLOSE - 1) * 1_000_000),
            &(OPEN * 1_000_000),
            &CLOSE,
            &(100 * SHARE),
            &100,
            &edges(e),
            &prior(e),
            &replay,
            &None,
        )
    }
    fn market2(&self, sym: &str, feed: u32) -> u32 {
        let e = &self.env;
        self.b2().create_market(
            &self.admin,
            &Symbol::new(e, sym),
            &feed,
            &msg(e, feed, FRI_CLOSE - 1, REF),
            &((FRI_CLOSE - 1) * 1_000_000),
            &(OPEN * 1_000_000),
            &CLOSE,
            &(100 * SHARE),
            &100,
            &edges(e),
            &prior(e),
            &false,
            &None,
        )
    }
    fn settle3(&self, id: u32, feed: u32, open: i64) {
        self.at(OPEN + 60);
        self.b3().settle(&id, &msg(&self.env, feed, OPEN, open));
    }
    fn settle2(&self, id: u32, feed: u32, open: i64) {
        self.at(OPEN + 60);
        self.b2().settle(&id, &msg(&self.env, feed, OPEN, open));
    }
    fn grader_events(&self) -> usize {
        self.env
            .events()
            .all()
            .filter_by_contract(&self.grader.address)
            .events()
            .len()
    }
}

#[test]
fn untraded_v3_market_is_graded_but_not_scored() {
    let f = Fx::new();
    let id = f.market3("TSLA", TSLA, false);
    let prior_mark = f.b3().implied_open(&id);
    f.settle3(id, TSLA, 40_400_000); // +1.00%
    let g = f.grader.grade(&f.v3, &id);
    assert_eq!(f.grader_events(), 1);
    assert_eq!(g.symbol, Symbol::new(&f.env, "TSLA"));
    assert_eq!(g.bell_version, 3);
    assert!(!g.traded && !g.scored);
    assert_eq!(g.forecast, prior_mark);
    assert_eq!(g.ref_price, 4_000_000_000);
    assert_eq!(g.open_price, 4_040_000_000);
    assert_eq!(g.gap_bps, 100);
    assert_eq!(g.close_err_bps, 100);
    assert_eq!(g.settle_ts_us, OPEN * 1_000_000);
    let r = f.grader.record(&Symbol::new(&f.env, "TSLA"));
    assert_eq!((r.graded, r.scored, r.wins), (1, 0, 0));
    assert_eq!(r.mean_forecast_err_bps, 0);
    assert_eq!(f.grader.scorecard(), r);
}

#[test]
fn traded_market_uses_the_closing_mark_even_after_claims() {
    let f = Fx::new();
    let id = f.market3("TSLA", TSLA, false);
    // Saturday: a buy of the +2.5..4% range; Sunday: a smaller one of +1.5..2.5%.
    f.at(FRIDAY + DAY + 12 * HOUR);
    f.b3()
        .buy(&f.trader, &id, &bucket(&f.env, 8, 60 * SHARE), &i128::MAX);
    f.at(FRIDAY + 2 * DAY + 20 * HOUR);
    f.b3()
        .buy(&f.trader, &id, &bucket(&f.env, 7, 40 * SHARE), &i128::MAX);
    let closing = f.b3().implied_open(&id);
    let last_trade = FRIDAY + 2 * DAY + 20 * HOUR;
    // Monday open +2.00% → bucket 7 wins; the trader claims before anyone grades.
    f.settle3(id, TSLA, 40_800_000);
    f.b3().claim(&f.trader, &id);
    assert_ne!(
        f.b3().implied_open(&id),
        closing,
        "claims move implied_open"
    );

    let g = f.grader.grade(&f.v3, &id);
    assert!(g.traded && g.scored);
    assert_eq!(g.forecast, closing);
    assert_eq!(g.forecast_ts, last_trade);
    let s = Scores::of(REF, 40_800_000, -5, closing);
    assert_eq!(g.forecast_err_bps, s.forecast_err_bps);
    assert_eq!(g.close_err_bps, 200);
    assert!(g.forecast_bps > 0 && g.forecast_err_bps < 200 && g.beat_close);
    let r = f.grader.record(&Symbol::new(&f.env, "TSLA"));
    assert_eq!((r.graded, r.scored, r.wins), (1, 1, 1));
    assert_eq!(r.mean_forecast_err_bps, g.forecast_err_bps);
    assert_eq!(r.mean_close_err_bps, 200);
}

#[test]
fn a_forecast_on_the_wrong_side_loses_to_friday_close() {
    let f = Fx::new();
    let id = f.market3("QQQ", QQQ, false);
    f.at(FRIDAY + DAY);
    f.b3()
        .buy(&f.trader, &id, &bucket(&f.env, 9, 80 * SHARE), &i128::MAX);
    f.settle3(id, QQQ, 39_800_000); // −0.50%
    let g = f.grader.grade(&f.v3, &id);
    assert!(g.scored && !g.beat_close);
    assert_eq!(g.gap_bps, -50);
    assert_eq!(g.close_err_bps, 50);
    let r = f.grader.record(&Symbol::new(&f.env, "QQQ"));
    assert_eq!((r.scored, r.wins), (1, 0));
}

#[test]
fn grading_twice_is_a_no_op() {
    let f = Fx::new();
    let id = f.market3("TSLA", TSLA, false);
    f.settle3(id, TSLA, 40_100_000);
    let g1 = f.grader.grade(&f.v3, &id);
    f.at(OPEN + 999);
    let g2 = f.grader.grade(&f.v3, &id);
    assert_eq!(g1, g2);
    assert_eq!(f.grader_events(), 0, "no event on the second call");
    assert_eq!(f.grader.record(&Symbol::new(&f.env, "TSLA")).graded, 1);
    assert_eq!(f.grader.grades(&Symbol::new(&f.env, "TSLA")).len(), 1);
    assert_eq!(f.grader.grade_of(&f.v3, &id), Some(g1));
}

#[test]
fn refuses_open_voided_replay_missing_and_unknown() {
    let f = Fx::new();
    let open = f.market3("TSLA", TSLA, false);
    assert_eq!(f.grader.try_grade(&f.v3, &open), Err(Ok(Error::NotSettled)));
    let replay = f.market3("QQQ", QQQ, true);
    f.settle3(replay, QQQ, 40_000_000);
    assert_eq!(f.grader.try_grade(&f.v3, &replay), Err(Ok(Error::Replay)));
    // 72 h after the open, the unsettled market can be voided.
    f.at(OPEN + 73 * HOUR);
    f.b3().void_market(&open);
    assert_eq!(f.grader.try_grade(&f.v3, &open), Err(Ok(Error::NotSettled)));
    assert_eq!(f.grader.try_grade(&f.v3, &99), Err(Ok(Error::NotFound)));
    let stranger = Address::generate(&f.env);
    assert_eq!(
        f.grader.try_grade(&stranger, &open),
        Err(Ok(Error::UnknownBell))
    );
    assert_eq!(f.grader.grade_of(&f.v3, &open), None);
    assert_eq!(f.grader.scorecard(), Record::default());
}

#[test]
fn v2_bell_untraded_markets_grade_and_traded_ones_are_refused() {
    let f = Fx::new();
    let quiet = f.market2("TSLA", TSLA);
    let busy = f.market2("QQQ", QQQ);
    f.at(FRIDAY + DAY);
    f.b2()
        .buy(&f.trader, &busy, &bucket(&f.env, 7, 10 * SHARE), &i128::MAX);
    f.settle2(quiet, TSLA, 40_600_000);
    f.at(OPEN + 61);
    f.b2().settle(&busy, &msg(&f.env, QQQ, OPEN, 40_600_000));
    let g = f.grader.grade(&f.v2, &quiet);
    assert_eq!(g.bell_version, 2);
    assert!(!g.scored);
    assert_eq!(g.settle_ts_us, OPEN * 1_000_000);
    assert_eq!(g.forecast, f.b2().implied_open(&quiet));
    assert_eq!(g.gap_bps, 150);
    assert_eq!(
        f.grader.try_grade(&f.v2, &busy),
        Err(Ok(Error::ForecastUnavailable))
    );
}

#[test]
fn history_rolled_past_the_close_is_refused_not_guessed() {
    let f = Fx::new();
    let old = f.market3("TSLA", TSLA, false);
    f.at(FRIDAY + DAY);
    f.b3()
        .buy(&f.trader, &old, &bucket(&f.env, 6, 10 * SHARE), &i128::MAX);
    // A newer TSLA market takes over the mark history and trades 32 times.
    f.at(FRIDAY + DAY + 60);
    let new = f.market3("TSLA", TSLA, false);
    for i in 0..32u64 {
        f.at(FRIDAY + DAY + 120 + i * 10);
        f.b3()
            .buy(&f.trader, &new, &bucket(&f.env, 5, SHARE), &i128::MAX);
    }
    f.settle3(old, TSLA, 40_000_000);
    assert_eq!(
        f.grader.try_grade(&f.v3, &old),
        Err(Ok(Error::ForecastUnavailable))
    );
}

#[test]
fn a_mark_written_by_another_market_is_not_taken() {
    let f = Fx::new();
    let old = f.market3("TSLA", TSLA, false);
    // A newer TSLA market becomes the symbol's live market first...
    f.at(FRIDAY + DAY);
    let _new = f.market3("TSLA", TSLA, false);
    // ...so this trade on the old one writes no mark.
    f.at(FRIDAY + DAY + 100);
    f.b3()
        .buy(&f.trader, &old, &bucket(&f.env, 6, 10 * SHARE), &i128::MAX);
    f.settle3(old, TSLA, 40_000_000);
    assert_eq!(
        f.grader.try_grade(&f.v3, &old),
        Err(Ok(Error::ForecastUnavailable))
    );
}

#[test]
fn record_and_scorecard_aggregate_across_markets_and_symbols() {
    let f = Fx::new();
    let a = f.market3("TSLA", TSLA, false);
    let b = f.market3("QQQ", QQQ, false);
    f.at(FRIDAY + DAY);
    f.b3()
        .buy(&f.trader, &a, &bucket(&f.env, 7, 50 * SHARE), &i128::MAX);
    f.b3()
        .buy(&f.trader, &b, &bucket(&f.env, 3, 50 * SHARE), &i128::MAX);
    f.settle3(a, TSLA, 40_800_000);
    f.b3().settle(&b, &msg(&f.env, QQQ, OPEN, 40_800_000));
    let ga: Grade = f.grader.grade(&f.v3, &a);
    let gb: Grade = f.grader.grade(&f.v3, &b);
    let total = f.grader.scorecard();
    assert_eq!((total.graded, total.scored), (2, 2));
    assert_eq!(total.wins, ga.beat_close as u32 + gb.beat_close as u32);
    assert_eq!(
        total.sum_forecast_err_bps,
        ga.forecast_err_bps + gb.forecast_err_bps
    );
    assert_eq!(
        total.mean_close_err_bps,
        (ga.close_err_bps + gb.close_err_bps) / 2
    );
    assert_eq!(
        f.grader.symbols(),
        vec![
            &f.env,
            Symbol::new(&f.env, "TSLA"),
            Symbol::new(&f.env, "QQQ")
        ]
    );
    assert_eq!(
        f.grader.grades(&Symbol::new(&f.env, "QQQ")),
        vec![&f.env, gb]
    );
    assert_eq!(f.grader.bells(), vec![&f.env, f.v2.clone(), f.v3.clone()]);
}

#[test]
fn constructor_rejects_empty_and_duplicate_bells() {
    let env = Env::default();
    let empty: Vec<Address> = Vec::new(&env);
    assert!(std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        env.register(WbGrader, (empty,));
    }))
    .is_err());
    let env = Env::default();
    let a2 = Address::generate(&env);
    assert!(std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        env.register(WbGrader, (vec![&env, a2.clone(), a2.clone()],));
    }))
    .is_err());
}

// ----- the error math -----

#[test]
fn gap_matches_weekend_bell_and_errors_are_symmetric() {
    // gap_bps equals the bell's floor((open − ref)·1e4 / ref), both signs.
    for (open, gap) in [
        (40_400_000i64, 100i128),
        (39_600_000, -100),
        (40_000_001, 0),
        (39_999_999, -1),
        (40_002_000, 0),
        (39_998_000, -1),
    ] {
        let s = Scores::of(REF, open, -5, 4_000_000_000);
        assert_eq!(s.gap_bps, gap, "open {open}");
        // A forecast of exactly Friday's close ties it: never a beat.
        assert!(!s.beat_close);
        assert_eq!(s.forecast_err_bps, s.close_err_bps);
    }
    // Symmetry: a forecast d above the open scores the same as d below it.
    let mut x: u64 = 0x9e37_79b9_7f4a_7c15;
    for _ in 0..10_000 {
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        let open = 20_000_000 + (x % 40_000_000) as i64;
        let d = ((x >> 20) % 2_000_000_000) as i128;
        let o7 = open as i128 * 100;
        let up = Scores::of(REF, open, -5, o7 + d);
        let down = Scores::of(REF, open, -5, o7 - d);
        assert_eq!(up.forecast_err_bps, down.forecast_err_bps);
        assert_eq!(up.beat_close, down.beat_close);
        assert_eq!(up.close_err_bps, down.close_err_bps);
        assert!(up.forecast_err_bps >= 0 && up.close_err_bps >= 0);
    }
}

#[test]
fn finer_exponents_compare_exactly() {
    // Exponent −8: the 7-decimal forecast is scaled up, not the prices truncated.
    let s = Scores::of(40_000_000_000, 40_400_000_005, -8, 4_040_000_000);
    assert_eq!(s.gap_bps, 100);
    assert_eq!(s.forecast_err_bps, 0);
    assert!(s.beat_close);
}
