//! v3: stale-price settlement (`settle_late`), variable bucket counts, the full
//! SEP-40 surface with `map_asset` and mark history, and `mark_cost`. All on
//! synthetic messages signed with the public test key, so they always run.

use soroban_sdk::{contractclient, testutils::Address as _, vec, Address, Env, Symbol, Vec};
use wb_pyth_sign::CHANNEL_200MS;

use super::fixtures::{self, message, message_upd, Fixture};
use super::setup::*;
use crate::{Asset, Error, PriceData, Status, FALLBACK_DELAY_US, FRESH_TOL_US, MARK_HISTORY};

const VOO: u32 = 1472;

/// The SEP-40 trait exactly as in `sep-40-oracle` 1.4.0 (MIT, script3). That crate
/// pins soroban-sdk 25, which cannot be linked next to soroban-sdk 30, so the
/// trait is restated here and its generated client calls our contract.
#[allow(dead_code)]
#[contractclient(name = "PriceFeedClient")]
pub trait PriceFeedTrait {
    fn base(env: Env) -> Asset;
    fn assets(env: Env) -> Vec<Asset>;
    fn decimals(env: Env) -> u32;
    fn resolution(env: Env) -> u32;
    fn price(env: Env, asset: Asset, timestamp: u64) -> Option<PriceData>;
    fn prices(env: Env, asset: Asset, records: u32) -> Option<Vec<PriceData>>;
    fn lastprice(env: Env, asset: Asset) -> Option<PriceData>;
}

/// Synthetic stale VOO weekend and a replay market on it, past close.
fn stale_market() -> (Ctx, Fixture, u32) {
    let fx = fixtures::synthetic("VOO_2026-04-13").unwrap();
    let c = Ctx::with_signer(fx.open.ts_us / 1_000_000 + 100, fixtures::test_signer);
    let id = c.create(&fx);
    c.close();
    (c, fx, id)
}

/// A VOO message at `ts` with price `p` and the given `feedUpdateTimestamp`.
fn voo(ts: u64, p: i64, upd: Option<u64>) -> fixtures::Msg {
    message_upd(ts, CHANNEL_200MS, VOO, Some(p), -5, 3, 0, upd)
}

fn err<T: core::fmt::Debug, C: core::fmt::Debug>(
    r: Result<Result<T, C>, Result<Error, soroban_sdk::InvokeError>>,
) -> Error {
    match r {
        Err(Ok(e)) => e,
        other => panic!("expected a contract error, got {other:?}"),
    }
}

// ----- stale-price settlement -----

#[test]
fn fresh_primary_settles_and_late_path_is_refused() {
    let fx = fixtures::synthetic("TSLA_2026-02-09").unwrap();
    let c = Ctx::with_signer(fx.open.ts_us / 1_000_000 + 100, fixtures::test_signer);
    let id = c.create(&fx);
    c.close();
    let open = fx.open.bytes(&c.env);
    let fb = message(
        fx.open.ts_us + FALLBACK_DELAY_US,
        CHANNEL_200MS,
        1435,
        Some(1),
        -5,
        7,
        0,
    );
    // A fresh open does not prove staleness, so the settler cannot pick 09:35.
    assert_eq!(
        err(c.wb.try_settle_late(&id, &open, &fb.bytes(&c.env))),
        Error::NotStale
    );
    assert_eq!(c.wb.settle(&id, &open), 7);
    let m = c.wb.get_market(&id);
    assert_eq!(m.settle_ts_us, fx.open.ts_us);
}

#[test]
fn stale_primary_rejected_then_settle_late() {
    let (c, fx, id) = stale_market();
    let open = fx.open.bytes(&c.env);
    assert_eq!(err(c.wb.try_settle(&id, &open)), Error::StaleOpen);
    let fb = fx.fallback.clone().unwrap();
    // Too early is checked first; settle_late also needs the market past close.
    assert_eq!(c.wb.settle_late(&id, &open, &fb.bytes(&c.env)), 7);
    let m = c.wb.get_market(&id);
    assert_eq!(m.status, Status::Settled);
    assert_eq!(m.open_price, 59_000_000);
    assert_eq!(m.settle_ts_us, fx.open.ts_us + FALLBACK_DELAY_US);
    assert_eq!(
        err(c.wb.try_settle_late(&id, &open, &fb.bytes(&c.env))),
        Error::AlreadySettled
    );
}

#[test]
fn settle_late_too_early() {
    let fx = fixtures::synthetic("VOO_2026-04-13").unwrap();
    let c = Ctx::with_signer(fx.open.ts_us / 1_000_000 + 100, fixtures::test_signer);
    let id = c.create(&fx);
    let fb = fx.fallback.clone().unwrap();
    assert_eq!(
        err(c
            .wb
            .try_settle_late(&id, &fx.open.bytes(&c.env), &fb.bytes(&c.env))),
        Error::TooEarly
    );
}

#[test]
fn stale_fallback_is_rejected() {
    let (c, fx, id) = stale_market();
    let ts = fx.open.ts_us + FALLBACK_DELAY_US;
    let open = fx.open.bytes(&c.env);
    // Fallback still carrying Friday's update time.
    let stale = voo(ts, 59_000_000, Some(fx.reference.ts_us));
    assert_eq!(
        err(c.wb.try_settle_late(&id, &open, &stale.bytes(&c.env))),
        Error::StaleFallback
    );
    // Fallback without feedUpdateTimestamp.
    let missing = voo(ts, 59_000_000, None);
    assert_eq!(
        err(c.wb.try_settle_late(&id, &open, &missing.bytes(&c.env))),
        Error::StaleFallback
    );
    // Fresh, but at the wrong time (one tick early): no choice of fallback time.
    let early = voo(ts - 200_000, 59_000_000, Some(ts - 200_000));
    assert_eq!(
        err(c.wb.try_settle_late(&id, &open, &early.bytes(&c.env))),
        Error::WrongTimestamp
    );
    // A pre-market or wrong-feed staleness proof is not accepted either.
    let pre = message_upd(
        fx.open.ts_us,
        CHANNEL_200MS,
        VOO,
        Some(1),
        -5,
        3,
        1,
        Some(0),
    );
    assert_eq!(
        err(c.wb.try_settle_late(
            &id,
            &pre.bytes(&c.env),
            &fx.fallback.clone().unwrap().bytes(&c.env)
        )),
        Error::WrongSession
    );
    // The market is still open and voids after 72 h.
    assert_eq!(c.wb.get_market(&id).status, Status::Open);
    c.advance(crate::VOID_AFTER);
    c.wb.void_market(&id);
}

#[test]
fn missing_feed_update_timestamp_is_stale() {
    let (c, fx, id) = stale_market();
    let missing = voo(fx.open.ts_us, 58_500_000, None);
    let fb = fx.fallback.clone().unwrap();
    // Not trusted as a fresh open...
    assert_eq!(
        err(c.wb.try_settle(&id, &missing.bytes(&c.env))),
        Error::StaleOpen
    );
    // ...and not accepted as proof of staleness (the settler chooses which
    // properties to request, so it could strip property 12 from a fresh open).
    assert_eq!(
        err(c
            .wb
            .try_settle_late(&id, &missing.bytes(&c.env), &fb.bytes(&c.env))),
        Error::NotStale
    );
}

#[test]
fn freshness_tolerance_boundary() {
    let (c, fx, id) = stale_market();
    let t = fx.open.ts_us;
    // Updated just over 1 s before the open: stale.
    let old = voo(t, 58_500_000, Some(t - FRESH_TOL_US - 1));
    assert_eq!(
        err(c.wb.try_settle(&id, &old.bytes(&c.env))),
        Error::StaleOpen
    );
    // Exactly 1 s before: fresh. +86 bps -> bucket 6.
    let ok = voo(t, 58_500_000, Some(t - FRESH_TOL_US));
    assert_eq!(c.wb.settle(&id, &ok.bytes(&c.env)), 6);
}

// ----- bucket counts -----

fn create_with(c: &Ctx, fx: &Fixture, edges: Vec<i32>, prior: Vec<u32>) -> Result<u32, Error> {
    let env = &c.env;
    match c.wb.try_create_market(
        &c.funder,
        &Symbol::new(env, &fx.symbol),
        &fx.feed_id,
        &fx.reference.bytes(env),
        &fx.reference.ts_us,
        &fx.open.ts_us,
        &(c.now() + WINDOW),
        &B,
        &FEE_BPS,
        &edges,
        &prior,
        &true,
        &None,
    ) {
        Ok(Ok(id)) => Ok(id),
        Err(Ok(e)) => Err(e),
        other => panic!("{other:?}"),
    }
}

fn even_prior(env: &Env, n: u32) -> Vec<u32> {
    let mut v = Vec::new(env);
    for i in 0..n {
        v.push_back(10_000 / n + if i < 10_000 % n { 1 } else { 0 });
    }
    v
}

/// Twelve buckets with a 0 bps edge, so "Up" (gap >= 0) and "Down" (gap < 0) are
/// exact unions of buckets; an Up span is one `buy` over buckets 6..=11.
#[test]
fn twelve_buckets_with_zero_edge_and_span_trade() {
    let fx = fixtures::synthetic("TSLA_2026-02-09").unwrap();
    let c = Ctx::with_signer(fx.open.ts_us / 1_000_000 + 100, fixtures::test_signer);
    let env = &c.env;
    let edges = vec![env, -600, -400, -250, -150, -50, 0, 50, 150, 250, 400, 600];
    let id = create_with(&c, &fx, edges, even_prior(env, 12)).unwrap();
    assert_eq!(c.wb.odds(&id).len(), 12);
    let mut up = Vec::new(env);
    for i in 0..12 {
        up.push_back(if i >= 6 { 10 * ONE } else { 0 });
    }
    let q = c.wb.quote_buy(&id, &up);
    assert_eq!(c.wb.buy(&c.alice, &id, &up, &q), q);
    assert_eq!(c.wb.position(&id, &c.alice), up);
    // An 11-entry vector no longer fits this market.
    assert_eq!(
        err(c.wb.try_buy(&c.alice, &id, &c.one(3, ONE), &i128::MAX)),
        Error::BadParams
    );
    c.close();
    // +224 bps -> [150, 250) is bucket 8 with the 0 edge.
    assert_eq!(c.wb.settle(&id, &fx.open.bytes(env)), 8);
    assert_eq!(c.wb.claim(&c.alice, &id), 10 * ONE);
    c.wb.withdraw_funder(&id);
    assert_eq!(c.balance(&c.wb.address), 0);
}

#[test]
fn bucket_count_limits() {
    let fx = fixtures::synthetic("TSLA_2026-02-09").unwrap();
    let c = Ctx::with_signer(fx.open.ts_us / 1_000_000 + 100, fixtures::test_signer);
    let env = &c.env;
    let edges = |n: i32| {
        let mut v = Vec::new(env);
        for i in 0..n {
            v.push_back(-1_000 + 100 * i);
        }
        v
    };
    // 16 buckets (15 edges) is the maximum; 2 buckets the minimum.
    let id16 = create_with(&c, &fx, edges(15), even_prior(env, 16)).unwrap();
    assert_eq!(c.wb.odds(&id16).len(), 16);
    assert!(create_with(&c, &fx, edges(1), even_prior(env, 2)).is_ok());
    assert_eq!(
        create_with(&c, &fx, edges(16), even_prior(env, 17)),
        Err(Error::BadParams)
    );
    assert_eq!(
        create_with(&c, &fx, edges(0), even_prior(env, 1)),
        Err(Error::BadParams)
    );
    // Prior length must match the edges.
    assert_eq!(
        create_with(&c, &fx, edges(11), even_prior(env, 11)),
        Err(Error::BadParams)
    );
    // A 16-bucket trade across every bucket works.
    let mut all = Vec::new(env);
    for _ in 0..16 {
        all.push_back(ONE);
    }
    c.wb.buy(&c.bob, &id16, &all, &i128::MAX);
}

// ----- SEP-40 -----

fn live(c: &Ctx, fx: &Fixture) -> u32 {
    c.create_live(fx)
}

#[test]
fn sep40_surface_and_map_asset() {
    let fx = fixtures::synthetic("TSLA_2026-02-09").unwrap();
    let c = Ctx::with_signer(fx.reference.ts_us / 1_000_000 + 100, fixtures::test_signer);
    let env = &c.env;
    let feed = PriceFeedClient::new(env, &c.wb.address);
    let tsla = Symbol::new(env, "TSLA");
    let wb_tsla = Address::generate(env);

    assert_eq!(feed.base(), Asset::Other(Symbol::new(env, "USD")));
    assert_eq!(feed.decimals(), 7);
    assert_eq!(feed.resolution(), 1);
    assert_eq!(feed.lastprice(&Asset::Other(tsla.clone())), None);

    // map_asset is admin-only and needs a registered symbol.
    assert_eq!(
        err(c.wb.try_map_asset(&wb_tsla, &Symbol::new(env, "NOPE"))),
        Error::UnknownSymbol
    );
    c.wb.map_asset(&wb_tsla, &tsla);
    let signers: std::vec::Vec<Address> = env.auths().iter().map(|(a, _)| a.clone()).collect();
    assert_eq!(signers, std::vec![c.admin.clone()]);
    c.wb.map_asset(&wb_tsla, &tsla); // idempotent
    let assets = feed.assets();
    assert_eq!(assets.len(), 4);
    assert_eq!(assets.get_unchecked(0), Asset::Other(tsla.clone()));
    assert_eq!(assets.get_unchecked(3), Asset::Stellar(wb_tsla.clone()));

    // The live market writes a point at creation and after each trade.
    let id = live(&c, &fx);
    let t0 = c.now();
    let by_token = Asset::Stellar(wb_tsla.clone());
    let p0 = feed.lastprice(&by_token).unwrap();
    assert_eq!(p0.price, c.wb.implied_open(&id));
    assert_eq!(p0.timestamp, t0);
    c.advance(100);
    c.wb.buy(&c.alice, &id, &c.one(10, 100 * ONE), &i128::MAX);
    c.advance(100);
    c.wb.sell(&c.alice, &id, &c.one(10, 50 * ONE), &0);
    let last = feed.lastprice(&by_token).unwrap();
    assert_eq!(last, feed.lastprice(&Asset::Other(tsla.clone())).unwrap());
    assert_eq!(last.price, c.wb.implied_open(&id));
    assert_eq!(last.timestamp, t0 + 200);

    let ps = feed.prices(&by_token, &10).unwrap();
    assert_eq!(ps.len(), 3);
    assert_eq!(ps.get_unchecked(0), last); // newest first
    assert_eq!(ps.get_unchecked(2), p0);
    assert_eq!(feed.prices(&by_token, &0), None);
    assert_eq!(feed.prices(&Asset::Stellar(c.bob.clone()), &5), None);

    // As-of lookups.
    assert_eq!(feed.price(&by_token, &(t0 - 1)), None);
    assert_eq!(feed.price(&by_token, &t0).unwrap(), p0);
    assert_eq!(
        feed.price(&by_token, &(t0 + 150)).unwrap(),
        ps.get_unchecked(1)
    );
    assert_eq!(feed.price(&by_token, &u64::MAX).unwrap(), last);

    // A small replay market does not write the history.
    let replay = c.create(&fx);
    c.wb.buy(&c.bob, &replay, &c.one(0, 10 * ONE), &i128::MAX);
    assert_eq!(feed.prices(&by_token, &10).unwrap().len(), 3);

    // After settlement the mark is the verified open (7 decimals), stamped with
    // the open's time, and stays there.
    c.to_open(&fx);
    c.wb.settle(&id, &fx.open.bytes(env));
    let settled = feed.lastprice(&by_token).unwrap();
    assert_eq!(settled.price, fx.open_price as i128 * 100);
    assert_eq!(settled.timestamp, fx.open.ts_us / 1_000_000);
    c.advance(86_400);
    assert_eq!(feed.lastprice(&by_token).unwrap(), settled);
}

#[test]
fn mark_history_is_a_ring_buffer() {
    let fx = fixtures::synthetic("TSLA_2026-02-09").unwrap();
    let c = Ctx::with_signer(fx.reference.ts_us / 1_000_000 + 100, fixtures::test_signer);
    let id = live(&c, &fx);
    for i in 0..40u32 {
        c.advance(10);
        c.wb.buy(&c.alice, &id, &c.one(i % 11, ONE), &i128::MAX);
    }
    let a = Asset::Other(Symbol::new(&c.env, "TSLA"));
    let ps = c.wb.prices(&a, &100).unwrap();
    assert_eq!(ps.len(), MARK_HISTORY);
    assert_eq!(ps.get_unchecked(0).timestamp, c.now());
    assert_eq!(
        ps.get_unchecked(MARK_HISTORY - 1).timestamp,
        c.now() - 10 * (MARK_HISTORY as u64 - 1)
    );
}

// ----- mark_cost -----

#[test]
fn mark_cost_matches_the_trade() {
    let fx = fixtures::synthetic("TSLA_2026-02-09").unwrap();
    let c = Ctx::with_signer(fx.reference.ts_us / 1_000_000 + 100, fixtures::test_signer);
    let id = live(&c, &fx);
    for bps in [100i32, -100, 25, -300] {
        let mc = c.wb.mark_cost(&id, &bps);
        let want = mc.mark_before + mc.mark_before * bps as i128 / 10_000;
        // The mark moves by the target within 0.01 bp (odds are rounded to 1e-7).
        let tol = mc.mark_before / 100_000 + 1;
        assert!(
            (mc.mark_after - want).abs() <= tol,
            "{bps}: {mc:?} want {want}"
        );
        assert_eq!(mc.bucket, if bps > 0 { 10 } else { 0 });
        let trade = c.one(mc.bucket, mc.shares);
        assert_eq!(c.wb.quote_buy(&id, &trade), mc.cost);
        std::println!(
            "mark_cost: move {bps:+} bps on b = 100 tokens costs {} tokens",
            mc.cost as f64 / ONE as f64
        );
    }
    // Executing the trade moves the mark as promised.
    let mc = c.wb.mark_cost(&id, &100);
    c.wb.buy(&c.alice, &id, &c.one(mc.bucket, mc.shares), &mc.cost);
    assert_eq!(c.wb.implied_open(&id), mc.mark_after);
    // Bad inputs.
    assert_eq!(err(c.wb.try_mark_cost(&id, &0)), Error::BadParams);
    assert_eq!(err(c.wb.try_mark_cost(&id, &10_001)), Error::BadParams);
    // The top bucket's midpoint is +700 bps: +900 bps is out of reach.
    assert_eq!(err(c.wb.try_mark_cost(&id, &900)), Error::Unreachable);
}
