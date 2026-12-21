//! Trading, claim, void, refund and withdraw flows.

use soroban_sdk::{testutils::Events as _, vec, Symbol, Vec};

use super::fixtures;
use super::setup::*;
use crate::{Asset, Error, Status, MAX_B, ODDS_SCALE, VOID_AFTER};

/// TSLA 2026-02-09 (synthetic: +224 bps, so bucket 7 ([150, 250)) wins).
const FX: &str = "TSLA_2026-02-09";

/// Winning bucket of `FX` (from the real archive or the synthetic prices).
fn win() -> u32 {
    fixtures::load(FX).bucket()
}

#[test]
fn buy_settle_claim_withdraw_drains_exactly() {
    let fx = fixtures::load(FX);
    let c = Ctx::for_fixture(&fx);
    let id = c.create(&fx);
    let m = c.wb.get_market(&id);
    // 100 * ln(1 / 0.01) tokens, rounded up, plus the 1-unit guard.
    assert_eq!(m.deposit, 4_605_170_187);
    assert!(m.replay);
    assert_eq!(m.min_publishers, 3);
    assert_eq!(c.balance(&c.wb.address), m.deposit);

    let a0 = c.balance(&c.alice);
    let paid_a =
        c.wb.buy(&c.alice, &id, &c.one(win(), 50 * ONE), &(1_000 * ONE));
    assert_eq!(c.balance(&c.alice), a0 - paid_a);
    assert!(c.wb.quote_buy(&id, &c.one(win(), ONE)) > 0);
    let paid_b = c.wb.buy(&c.bob, &id, &c.one(2, 30 * ONE), &(1_000 * ONE));
    assert!(paid_a > 0 && paid_b > 0);
    assert_eq!(c.wb.position(&id, &c.alice), c.one(win(), 50 * ONE));

    // Claims are not possible before settlement; trading stops at close.
    assert_eq!(c.wb.try_claim(&c.alice, &id), Err(Ok(Error::NotSettled)));
    assert_eq!(c.wb.try_withdraw_funder(&id), Err(Ok(Error::NotSettled)));
    c.close();
    assert_eq!(
        c.wb.try_buy(&c.alice, &id, &c.one(0, ONE), &ONE),
        Err(Ok(Error::TradingClosed))
    );
    assert_eq!(
        c.wb.try_sell(&c.alice, &id, &c.one(win(), ONE), &0),
        Err(Ok(Error::TradingClosed))
    );

    assert_eq!(c.wb.settle(&id, &fx.open.bytes(&c.env)), win());
    let a1 = c.balance(&c.alice);
    assert_eq!(c.wb.claim(&c.alice, &id), 50 * ONE);
    assert_eq!(c.balance(&c.alice), a1 + 50 * ONE);
    assert_eq!(
        c.wb.try_claim(&c.alice, &id),
        Err(Ok(Error::NothingToClaim))
    );
    assert_eq!(c.wb.try_claim(&c.bob, &id), Err(Ok(Error::NothingToClaim)));

    let f0 = c.balance(&c.funder);
    let got = c.wb.withdraw_funder(&id);
    assert_eq!(c.balance(&c.funder), f0 + got);
    assert_eq!(c.wb.withdraw_funder(&id), 0);
    assert_eq!(c.balance(&c.wb.address), 0);
    // Funder P&L = fees + losers' payments - winner's profit.
    assert_eq!(got - m.deposit, paid_a + paid_b - 50 * ONE);
}

#[test]
fn withdraw_before_claims_keeps_winners_whole() {
    let fx = fixtures::load(FX);
    let c = Ctx::for_fixture(&fx);
    let id = c.create(&fx);
    c.wb.buy(&c.alice, &id, &c.one(win(), 400 * ONE), &(10_000 * ONE));
    c.wb.buy(&c.bob, &id, &c.one(win(), 300 * ONE), &(10_000 * ONE));
    c.close();
    c.wb.settle(&id, &fx.open.bytes(&c.env));
    c.wb.withdraw_funder(&id);
    assert_eq!(c.balance(&c.wb.address), 700 * ONE);
    assert_eq!(c.wb.claim(&c.bob, &id), 300 * ONE);
    assert_eq!(c.wb.claim(&c.alice, &id), 400 * ONE);
    assert_eq!(c.balance(&c.wb.address), 0);
}

#[test]
fn sell_and_slippage() {
    let fx = fixtures::load(FX);
    let c = Ctx::for_fixture(&fx);
    let id = c.create(&fx);
    let shares = c.one(3, 20 * ONE);
    let q = c.wb.quote_buy(&id, &shares);
    assert_eq!(
        c.wb.try_buy(&c.alice, &id, &shares, &(q - 1)),
        Err(Ok(Error::Slippage))
    );
    assert_eq!(c.wb.buy(&c.alice, &id, &shares, &q), q);

    assert_eq!(
        c.wb.try_sell(&c.alice, &id, &c.one(3, 21 * ONE), &0),
        Err(Ok(Error::InsufficientPosition))
    );
    assert_eq!(
        c.wb.try_sell(&c.bob, &id, &c.one(3, ONE), &0),
        Err(Ok(Error::InsufficientPosition))
    );
    let half = c.one(3, 10 * ONE);
    let qs = c.wb.quote_sell(&id, &half);
    assert_eq!(
        c.wb.try_sell(&c.alice, &id, &half, &(qs + 1)),
        Err(Ok(Error::Slippage))
    );
    let a0 = c.balance(&c.alice);
    assert_eq!(c.wb.sell(&c.alice, &id, &half, &qs), qs);
    assert_eq!(c.balance(&c.alice), a0 + qs);
    assert_eq!(c.wb.position(&id, &c.alice), half);
    let m = c.wb.get_market(&id);
    assert_eq!(m.shares, half);
    assert!(m.fees > 0);
    assert_eq!(c.balance(&c.wb.address), m.collateral + m.fees);
    // Selling the rest deletes the position entirely.
    c.wb.sell(&c.alice, &id, &half, &0);
    assert_eq!(
        c.wb.position(&id, &c.alice),
        crate::storage::zeros(&c.env, 11)
    );
}

#[test]
fn void_refunds_at_frozen_odds() {
    let fx = fixtures::load(FX);
    let c = Ctx::for_fixture(&fx);
    let id = c.create(&fx);
    c.wb.buy(&c.alice, &id, &c.one(1, 40 * ONE), &(1_000 * ONE));
    let paid_b = c.wb.buy(&c.bob, &id, &c.one(9, 25 * ONE), &(1_000 * ONE));
    let odds = c.wb.odds(&id);

    assert_eq!(c.wb.try_refund(&c.alice, &id), Err(Ok(Error::NotVoided)));
    c.close();
    assert_eq!(c.wb.try_void_market(&id), Err(Ok(Error::TooEarly)));
    // Replay market: the planned open is in the past, so the deadline runs from close.
    c.advance(VOID_AFTER - 1);
    assert_eq!(c.wb.try_void_market(&id), Err(Ok(Error::TooEarly)));
    c.advance(1);
    c.wb.void_market(&id);
    let m = c.wb.get_market(&id);
    assert_eq!(m.status, Status::Voided);
    assert_eq!(c.wb.try_void_market(&id), Err(Ok(Error::AlreadySettled)));
    assert_eq!(
        c.wb.try_settle(&id, &fx.open.bytes(&c.env)),
        Err(Ok(Error::AlreadySettled))
    );
    assert_eq!(c.wb.try_claim(&c.alice, &id), Err(Ok(Error::NotSettled)));

    // Refund values at the frozen odds (1e7 odds -> close to the 1e18 prices used).
    let want_a = 40 * ONE * odds.get_unchecked(1) / ODDS_SCALE;
    let want_b = 25 * ONE * odds.get_unchecked(9) / ODDS_SCALE;

    // Funder can withdraw before traders refund: refunds stay reserved.
    let f0 = c.balance(&c.funder);
    let w = c.wb.withdraw_funder(&id);
    assert_eq!(c.balance(&c.funder), f0 + w);
    // want_* come from 1e7 odds, so allow 1e-7 relative.
    assert!((m.collateral + m.fees - w - (want_a + want_b)).abs() <= 200);

    let a0 = c.balance(&c.alice);
    let r = c.wb.refund(&c.alice, &id);
    assert!((r - want_a).abs() <= 100, "refund {r} vs {want_a}");
    assert_eq!(c.balance(&c.alice), a0 + r);
    assert_eq!(
        c.wb.try_refund(&c.alice, &id),
        Err(Ok(Error::NothingToClaim))
    );
    assert_eq!(
        c.wb.try_refund(&c.carol, &id),
        Err(Ok(Error::NothingToClaim))
    );
    let rb = c.wb.refund(&c.bob, &id);
    // The last buyer is refunded at the post-trade mark, which can exceed what he
    // paid; the difference is bounded by the deposit (see INTERFACE.md).
    assert!(
        (rb - want_b).abs() <= 100,
        "{rb} vs {want_b} (paid {paid_b})"
    );
    // At most rounding dust (one unit per refund plus the ceil) is left.
    let dust = c.balance(&c.wb.address);
    assert_eq!(c.wb.withdraw_funder(&id), dust);
    assert_eq!(c.balance(&c.wb.address), 0);
}

#[test]
fn rejects_bad_params() {
    let fx = fixtures::load(FX);
    let c = Ctx::for_fixture(&fx);
    let env = &c.env;
    let close = c.now() + 60;
    let try_create = |b: i128, fee: u32, edges: Vec<i32>, prior: Vec<u32>| {
        c.wb.try_create_market(
            &c.funder,
            &Symbol::new(env, "TSLA"),
            &fx.feed_id,
            &fx.reference.bytes(env),
            &fx.reference.ts_us,
            &fx.open.ts_us,
            &close,
            &b,
            &fee,
            &edges,
            &prior,
            &true,
            &None,
        )
    };
    let bad = Err(Ok(Error::BadParams));
    let e = default_edges(env);
    let p = default_prior(env);
    assert_eq!(try_create(0, 100, e.clone(), p.clone()), bad);
    assert_eq!(try_create(MAX_B + 1, 100, e.clone(), p.clone()), bad);
    assert_eq!(try_create(B, 1_001, e.clone(), p.clone()), bad);
    assert_eq!(try_create(B, 100, vec![env, -1, 1], p.clone()), bad);
    let unsorted = vec![env, -600, -400, -250, -150, 50, -50, 150, 250, 400, 600];
    assert_eq!(try_create(B, 100, unsorted, p.clone()), bad);
    let wide = vec![env, -10_001, -400, -250, -150, -50, 50, 150, 250, 400, 600];
    assert_eq!(try_create(B, 100, wide, p.clone()), bad);
    let wide = vec![env, -600, -400, -250, -150, -50, 50, 150, 250, 400, 10_001];
    assert_eq!(try_create(B, 100, wide, p.clone()), bad);
    let mut zero = p.clone();
    zero.set(0, 0);
    zero.set(5, 3300);
    assert_eq!(try_create(B, 100, e.clone(), zero), bad);
    let mut sum = p.clone();
    sum.set(0, 101);
    assert_eq!(try_create(B, 100, e.clone(), sum), bad);
    assert!(try_create(B, 100, e, p).is_ok());

    let id = 0u32;
    let z = crate::storage::zeros(env, 11);
    let bad_trade = Err(Ok(Error::BadParams));
    assert_eq!(c.wb.try_buy(&c.alice, &id, &z, &ONE), bad_trade);
    assert_eq!(c.wb.try_buy(&c.alice, &id, &c.one(0, -1), &ONE), bad_trade);
    assert_eq!(
        c.wb.try_buy(&c.alice, &id, &vec![env, ONE], &ONE),
        bad_trade
    );
    assert_eq!(
        c.wb.try_buy(&c.alice, &9, &c.one(0, ONE), &ONE),
        Err(Ok(Error::NotFound))
    );
}

#[test]
fn live_market_odds_implied_open_and_lastprice() {
    let fx = fixtures::load(FX);
    let c = Ctx::live_for_fixture(&fx);
    let id = c.create_live(&fx);
    let m = c.wb.get_market(&id);
    assert!(!m.replay);
    let odds = c.wb.odds(&id);
    let prior = default_prior(&c.env);
    let sum: i128 = odds.iter().sum();
    assert!((ODDS_SCALE - 11..=ODDS_SCALE).contains(&sum), "sum {sum}");
    for (o, p) in odds.iter().zip(prior.iter()) {
        assert!((o - p as i128 * 1_000).abs() <= 1, "odds {o} vs prior {p}");
    }
    // Initial implied open = ref * (1 + sum prior_i * mid_i / 1e8).
    let mids = [-700i128, -500, -325, -200, -100, 0, 100, 200, 325, 500, 700];
    let w: i128 = prior.iter().zip(mids).map(|(p, m)| p as i128 * m).sum();
    let ref7 = fx.ref_price as i128 * 100;
    let want = ref7 + ref7 * w / 100_000_000;
    assert!((c.wb.implied_open(&id) - want).abs() <= ref7 / 10_000_000 + 1);

    let tsla = Asset::Other(Symbol::new(&c.env, "TSLA"));
    assert_eq!(c.wb.lastprice(&tsla).unwrap().timestamp, m.created_at);

    // Buying the top bucket moves odds and the mark up.
    let before = c.wb.implied_open(&id);
    c.advance(60);
    c.wb.buy(&c.alice, &id, &c.one(10, 200 * ONE), &(10_000 * ONE));
    let odds2 = c.wb.odds(&id);
    assert!(odds2.get_unchecked(10) > odds.get_unchecked(10));
    let sum2: i128 = odds2.iter().sum();
    assert!((ODDS_SCALE - 11..=ODDS_SCALE).contains(&sum2));
    let after = c.wb.implied_open(&id);
    assert!(after > before);

    assert_eq!(c.wb.decimals(), 7);
    let lp = c.wb.lastprice(&tsla).unwrap();
    assert_eq!(lp.price, after);
    assert_eq!(lp.timestamp, m.created_at + 60);
    assert_eq!(
        c.wb.lastprice(&Asset::Other(Symbol::new(&c.env, "QQQ"))),
        None
    );
    // Unmapped tokens have no mark (see test::sep40 for map_asset).
    assert_eq!(c.wb.lastprice(&Asset::Stellar(c.alice.clone())), None);

    // A replay market for the same symbol does not take over the mark.
    c.advance(10);
    let replay_ctx_close = c.now() + 600;
    c.wb.create_market(
        &c.funder,
        &Symbol::new(&c.env, "TSLA"),
        &fx.feed_id,
        &fx.reference.bytes(&c.env),
        &fx.reference.ts_us,
        &fx.open.ts_us,
        &replay_ctx_close,
        &B,
        &FEE_BPS,
        &default_edges(&c.env),
        &default_prior(&c.env),
        &true,
        &None,
    );
    assert_eq!(c.wb.lastprice(&tsla).unwrap().price, after);

    // Settle the live market at the real open.
    assert_eq!(
        c.wb.try_settle(&id, &fx.open.bytes(&c.env)),
        Err(Ok(Error::TooEarly))
    );
    c.to_open(&fx);
    assert_eq!(c.wb.settle(&id, &fx.open.bytes(&c.env)), win());
    // v3: after settlement the mark is the verified open, stamped with its time.
    let lp = c.wb.lastprice(&tsla).unwrap();
    assert_eq!(lp.price, fx.open_price as i128 * 100);
    assert_eq!(lp.timestamp, fx.open.ts_us / 1_000_000);
}

#[test]
fn emits_events() {
    let fx = fixtures::load(FX);
    let c = Ctx::for_fixture(&fx);
    let id = c.create(&fx);
    assert!(!c.env.events().all().events().is_empty());
    c.wb.buy(&c.alice, &id, &c.one(win(), ONE), &(10 * ONE));
    // The last event of the buy is ours: ("wb", "buy", id).
    let evs = c.env.events().all().filter_by_contract(&c.wb.address);
    let last = evs.events().last().unwrap().clone();
    let s = std::format!("{last:?}");
    assert!(s.contains("wb") && s.contains("buy"), "{s}");
}
