//! Trading, claim, void, refund and withdraw flows.

use soroban_sdk::{testutils::Events as _, vec, Symbol, Vec};

use super::fixtures;
use super::setup::*;
use crate::{Asset, Error, Status, MAX_B, ODDS_SCALE, VOID_AFTER};

/// TSLA 2026-01-05 gapped +224 bps, so bucket 7 ([150, 250)) wins.
const FX: &str = "TSLA_2026-01-05";
const WIN: u32 = 7;

#[test]
fn buy_settle_claim_withdraw_drains_exactly() {
    let fx = fixtures::load(FX);
    let c = Ctx::for_fixture(&fx);
    let id = c.create(&fx);
    let m = c.wb.get_market(&id);
    // 100 * ln(1 / 0.01) tokens, rounded up, plus the 1-unit guard.
    assert_eq!(m.deposit, 4_605_170_187);
    assert_eq!(c.balance(&c.wb.address), m.deposit);

    let a0 = c.balance(&c.alice);
    let paid_a =
        c.wb.buy(&c.alice, &id, &c.one(WIN, 50 * ONE), &(1_000 * ONE));
    assert_eq!(c.balance(&c.alice), a0 - paid_a);
    assert!(c.wb.quote_buy(&id, &c.one(WIN, ONE)) > 0);
    let paid_b = c.wb.buy(&c.bob, &id, &c.one(2, 30 * ONE), &(1_000 * ONE));
    assert!(paid_a > 0 && paid_b > 0);
    assert_eq!(c.wb.position(&id, &c.alice), c.one(WIN, 50 * ONE));

    // Claims are not possible before settlement; trading stops at close.
    assert_eq!(c.wb.try_claim(&c.alice, &id), Err(Ok(Error::NotSettled)));
    assert_eq!(c.wb.try_withdraw_funder(&id), Err(Ok(Error::NotSettled)));
    c.close();
    assert_eq!(
        c.wb.try_buy(&c.alice, &id, &c.one(0, ONE), &ONE),
        Err(Ok(Error::TradingClosed))
    );
    assert_eq!(
        c.wb.try_sell(&c.alice, &id, &c.one(WIN, ONE), &0),
        Err(Ok(Error::TradingClosed))
    );

    assert_eq!(c.wb.settle(&id, &fx.open.bytes(&c.env)), WIN);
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
    c.wb.buy(&c.alice, &id, &c.one(WIN, 400 * ONE), &(10_000 * ONE));
    c.wb.buy(&c.bob, &id, &c.one(WIN, 300 * ONE), &(10_000 * ONE));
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
}

#[test]
fn void_refund_withdraw() {
    let fx = fixtures::load(FX);
    let c = Ctx::for_fixture(&fx);
    let id = c.create(&fx);
    let paid_a = c.wb.buy(&c.alice, &id, &c.one(1, 40 * ONE), &(1_000 * ONE));
    let paid_b = c.wb.buy(&c.bob, &id, &c.one(9, 25 * ONE), &(1_000 * ONE));
    let m = c.wb.get_market(&id);
    let fee_a = paid_a - paid_a * 10_000 / (10_000 + FEE_BPS as i128);

    assert_eq!(c.wb.try_refund(&c.alice, &id), Err(Ok(Error::NotVoided)));
    c.close();
    assert_eq!(c.wb.try_void_market(&id), Err(Ok(Error::TooEarly)));
    // Replay market: the planned open is in the past, so the deadline runs from close.
    c.advance(VOID_AFTER - 1);
    assert_eq!(c.wb.try_void_market(&id), Err(Ok(Error::TooEarly)));
    c.advance(1);
    c.wb.void_market(&id);
    assert_eq!(c.wb.get_market(&id).status, Status::Voided);
    assert_eq!(c.wb.try_void_market(&id), Err(Ok(Error::AlreadySettled)));
    assert_eq!(
        c.wb.try_settle(&id, &fx.open.bytes(&c.env)),
        Err(Ok(Error::AlreadySettled))
    );
    assert_eq!(c.wb.try_claim(&c.alice, &id), Err(Ok(Error::NotSettled)));

    // Funder can withdraw before traders refund: refunds stay reserved.
    let f0 = c.balance(&c.funder);
    let w = c.wb.withdraw_funder(&id);
    assert_eq!(w, m.deposit + m.fees);
    assert_eq!(c.balance(&c.funder), f0 + w);

    let a0 = c.balance(&c.alice);
    let r = c.wb.refund(&c.alice, &id);
    assert!(
        r > 0 && (r - (paid_a - fee_a)).abs() <= 1,
        "refund {r} vs {paid_a}"
    );
    assert_eq!(c.balance(&c.alice), a0 + r);
    assert_eq!(
        c.wb.try_refund(&c.alice, &id),
        Err(Ok(Error::NothingToClaim))
    );
    assert_eq!(
        c.wb.try_refund(&c.carol, &id),
        Err(Ok(Error::NothingToClaim))
    );
    assert!(c.wb.refund(&c.bob, &id) < paid_b);
    assert_eq!(c.wb.withdraw_funder(&id), 0);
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
    let mut zero = p.clone();
    zero.set(0, 0);
    zero.set(5, 3300);
    assert_eq!(try_create(B, 100, e.clone(), zero), bad);
    let mut sum = p.clone();
    sum.set(0, 101);
    assert_eq!(try_create(B, 100, e.clone(), sum), bad);
    assert!(try_create(B, 100, e, p).is_ok());

    let id = 0u32;
    let z = crate::storage::zeros(env);
    assert_eq!(
        c.wb.try_buy(&c.alice, &id, &z, &ONE),
        Err(Ok(Error::BadParams))
    );
    assert_eq!(
        c.wb.try_buy(&c.alice, &id, &c.one(0, -1), &ONE),
        Err(Ok(Error::BadParams))
    );
    assert_eq!(
        c.wb.try_buy(&c.alice, &id, &vec![env, ONE], &ONE),
        Err(Ok(Error::BadParams))
    );
    assert_eq!(
        c.wb.try_buy(&c.alice, &9, &c.one(0, ONE), &ONE),
        Err(Ok(Error::NotFound))
    );
}

#[test]
fn odds_implied_open_and_lastprice() {
    let fx = fixtures::load(FX);
    let c = Ctx::for_fixture(&fx);
    let id = c.create(&fx);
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

    // Buying the top bucket moves odds and the mark up.
    let before = c.wb.implied_open(&id);
    c.wb.buy(&c.alice, &id, &c.one(10, 200 * ONE), &(10_000 * ONE));
    let odds2 = c.wb.odds(&id);
    assert!(odds2.get_unchecked(10) > odds.get_unchecked(10));
    let sum2: i128 = odds2.iter().sum();
    assert!((ODDS_SCALE - 11..=ODDS_SCALE).contains(&sum2));
    let after = c.wb.implied_open(&id);
    assert!(after > before);

    assert_eq!(c.wb.decimals(), 7);
    let lp =
        c.wb.lastprice(&Asset::Other(Symbol::new(&c.env, "TSLA")))
            .unwrap();
    assert_eq!(lp.price, after);
    assert_eq!(
        c.wb.lastprice(&Asset::Other(Symbol::new(&c.env, "QQQ"))),
        None
    );
    assert_eq!(c.wb.lastprice(&Asset::Stellar(c.alice.clone())), None);
    c.close();
    c.wb.settle(&id, &fx.open.bytes(&c.env));
    assert_eq!(
        c.wb.lastprice(&Asset::Other(Symbol::new(&c.env, "TSLA"))),
        None
    );
}

#[test]
fn emits_events() {
    let fx = fixtures::load(FX);
    let c = Ctx::for_fixture(&fx);
    let id = c.create(&fx);
    assert!(!c.env.events().all().events().is_empty());
    c.wb.buy(&c.alice, &id, &c.one(WIN, ONE), &(10 * ONE));
    // The last event of the buy is ours: ("wb", "buy", id).
    let evs = c.env.events().all().filter_by_contract(&c.wb.address);
    let last = evs.events().last().unwrap().clone();
    let s = std::format!("{last:?}");
    assert!(s.contains("wb") && s.contains("buy"), "{s}");
}
