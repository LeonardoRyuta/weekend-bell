//! Regression tests for the security review (docs/REVIEW_CONTRACT.md). Each test
//! replays the review's proof of concept and asserts that v2 defeats it.

use soroban_sdk::{testutils::Address as _, vec, Address, Symbol, Vec};

use super::fixtures;
use super::setup::*;
use crate::{Asset, Error, MAX_CLOSE_AHEAD, VOID_AFTER};

/// C1: two attacker addresses round-trip a cheap bucket (ending with zero shares)
/// and then hope for a void. v2 refunds positions at frozen odds, so the attacker
/// gets nothing back and only pays fees; the honest trader is refunded at her mark.
#[test]
fn c1_void_sybil_round_trip_is_unprofitable() {
    let fx = fixtures::load("TSLA_2026-01-05");
    let c = Ctx::for_fixture(&fx);
    c.env.cost_estimate().budget().reset_unlimited();
    let id = c.create(&fx);
    let (alice, bob, carol) = (&c.alice, &c.bob, &c.carol);
    let deposit = c.wb.get_market(&id).deposit;

    let carol_paid = c.wb.buy(carol, &id, &c.one(5, 100 * ONE), &i128::MAX);
    let a0 = c.balance(alice) + c.balance(bob);
    c.wb.buy(alice, &id, &c.one(0, 1000 * ONE), &i128::MAX);
    c.wb.buy(bob, &id, &c.one(0, 3000 * ONE), &i128::MAX);
    c.wb.sell(alice, &id, &c.one(0, 1000 * ONE), &0);
    c.wb.sell(bob, &id, &c.one(0, 3000 * ONE), &0);
    let zeros: Vec<i128> = Vec::from_array(&c.env, [0i128; 11]);
    assert_eq!(c.wb.position(&id, alice), zeros);
    assert_eq!(c.wb.position(&id, bob), zeros);
    let carol_mark = 100 * ONE * c.wb.odds(&id).get_unchecked(5) / crate::ODDS_SCALE;

    c.close();
    c.advance(VOID_AFTER);
    c.wb.void_market(&id);
    assert_eq!(c.wb.try_refund(bob, &id), Err(Ok(Error::NothingToClaim)));
    assert_eq!(c.wb.try_refund(alice, &id), Err(Ok(Error::NothingToClaim)));
    let r_carol = c.wb.refund(carol, &id);
    let w = c.wb.withdraw_funder(&id);
    let gain = c.balance(alice) + c.balance(bob) - a0;
    std::println!(
        "C1 v2: attacker gain {gain} | carol paid {carol_paid} refund {r_carol} | funder withdraw {w} (deposit {deposit})"
    );
    assert!(gain < 0, "attacker must lose (fees), gain {gain}");
    assert!(
        (r_carol - carol_mark).abs() <= 200,
        "carol {r_carol} vs mark {carol_mark}"
    );
    assert!(
        w >= deposit - r_carol,
        "funder keeps the deposit minus marks"
    );
    assert_eq!(c.balance(&c.wb.address), 0);
}

/// C1 variant: refunds are order independent and the reserve covers everyone.
#[test]
fn c1_refund_order_does_not_matter() {
    let fx = fixtures::load("TSLA_2026-01-05");
    let run = |reverse: bool| {
        let c = Ctx::for_fixture(&fx);
        let id = c.create(&fx);
        c.wb.buy(&c.alice, &id, &c.one(0, 2000 * ONE), &i128::MAX);
        c.wb.buy(&c.bob, &id, &c.one(0, 500 * ONE), &i128::MAX);
        c.wb.buy(&c.carol, &id, &c.one(6, 50 * ONE), &i128::MAX);
        c.close();
        c.advance(VOID_AFTER);
        c.wb.void_market(&id);
        c.wb.withdraw_funder(&id);
        let mut users = std::vec![c.alice.clone(), c.bob.clone(), c.carol.clone()];
        if reverse {
            users.reverse();
        }
        let mut out: std::vec::Vec<(Address, i128)> = users
            .iter()
            .map(|u| (u.clone(), c.wb.refund(u, &id)))
            .collect();
        if reverse {
            out.reverse();
        }
        let dust = c.balance(&c.wb.address);
        assert_eq!(c.wb.withdraw_funder(&id), dust);
        assert_eq!(c.balance(&c.wb.address), 0);
        out.into_iter()
            .map(|(_, r)| r)
            .collect::<std::vec::Vec<_>>()
    };
    assert_eq!(run(false), run(true));
}

/// M1: a non-replay market cannot be created once the open is in the past, and a
/// live market stops trading before the open.
#[test]
fn m1_known_outcome_cannot_be_traded_on_live_markets() {
    let fx = fixtures::load("TSLA_2026-01-05");
    let c = Ctx::for_fixture(&fx);
    let env = &c.env;
    let r = c.wb.try_create_market(
        &c.funder,
        &Symbol::new(env, "TSLA"),
        &fx.feed_id,
        &fx.reference.bytes(env),
        &fx.reference.ts_us,
        &fx.open.ts_us,
        &(c.now() + 600),
        &B,
        &FEE_BPS,
        &default_edges(env),
        &default_prior(env),
        &false,
        &None,
    );
    assert_eq!(r, Err(Ok(Error::BadParams)));

    let c = Ctx::live_for_fixture(&fx);
    let id = c.create_live(&fx);
    c.to_open(&fx);
    assert_eq!(
        c.wb.try_buy(&c.alice, &id, &c.one(7, 2000 * ONE), &i128::MAX),
        Err(Ok(Error::TradingClosed))
    );
    // A reference more than 4 days before the open is rejected too.
    let old = fixtures::load("TSLA_2026-01-12");
    let c = Ctx::live_for_fixture(&fx);
    let r = c.wb.try_create_market(
        &c.funder,
        &Symbol::new(&c.env, "TSLA"),
        &fx.feed_id,
        &fx.reference.bytes(&c.env),
        &fx.reference.ts_us,
        &old.open.ts_us,
        &(fx.open.ts_us / 1_000_000),
        &B,
        &FEE_BPS,
        &default_edges(&c.env),
        &default_prior(&c.env),
        &false,
        &None,
    );
    assert_eq!(r, Err(Ok(Error::BadParams)));
}

/// H1: market creation needs the admin, symbols are bound to feeds, edges are
/// bounded, tiny-b markets do not feed `lastprice`, and the mark is never negative.
#[test]
fn h1_lastprice_cannot_be_hijacked() {
    let tsla = fixtures::load("TSLA_2026-01-05");
    let qqq = fixtures::load("QQQ_2026-01-05");
    let c = Ctx::live_for_fixture(&tsla);
    let env = &c.env;
    let legit = c.create_live(&tsla);
    // Both the admin and the funder authorised the creation.
    let signers: std::vec::Vec<Address> = env.auths().iter().map(|(a, _)| a.clone()).collect();
    assert!(signers.contains(&c.admin) && signers.contains(&c.funder));
    let sym = Symbol::new(env, "TSLA");
    let mark = c.wb.lastprice(&Asset::Other(sym.clone())).unwrap();

    let attacker = c.carol.clone();
    let create = |feed: u32, fx: &fixtures::Fixture, close: u64, b: i128, edges: Vec<i32>| {
        c.wb.try_create_market(
            &attacker,
            &sym,
            &feed,
            &fx.reference.bytes(env),
            &fx.reference.ts_us,
            &fx.open.ts_us,
            &close,
            &b,
            &0,
            &edges,
            &default_prior(env),
            &false,
            &None,
        )
    };
    let close = tsla.open.ts_us / 1_000_000 - 60;
    let wild: Vec<i32> = vec![
        env, -900_000, -800_000, -700_000, -600_000, -500_000, 500_000, 600_000, 700_000, 800_000,
        900_000,
    ];
    assert_eq!(
        create(qqq.feed_id, &qqq, close, ONE, default_edges(env)),
        Err(Ok(Error::UnknownSymbol))
    );
    assert_eq!(
        create(tsla.feed_id, &tsla, close, ONE, wild),
        Err(Ok(Error::BadParams))
    );
    assert_eq!(
        create(tsla.feed_id, &tsla, u64::MAX, ONE, default_edges(env)),
        Err(Ok(Error::BadParams))
    );
    // A 1-token market is allowed but does not take over the mark.
    let tiny = create(tsla.feed_id, &tsla, close, ONE, default_edges(env))
        .unwrap()
        .unwrap();
    c.wb.buy(&attacker, &tiny, &c.one(0, 20 * ONE), &i128::MAX);
    assert_eq!(
        c.wb.lastprice(&Asset::Other(sym.clone())).unwrap().price,
        mark.price
    );
    assert_eq!(c.wb.implied_open(&legit), mark.price);

    // Extreme (but in-bounds) edges cannot produce a negative mark.
    let low: Vec<i32> = vec![
        env, -10_000, -9_990, -9_980, -9_970, -9_960, -9_950, -9_940, -9_930, -9_920, -9_910,
    ];
    let id = create(tsla.feed_id, &tsla, close, B, low).unwrap().unwrap();
    c.wb.buy(&c.alice, &id, &c.one(0, 5_000 * ONE), &i128::MAX);
    assert_eq!(c.wb.implied_open(&id), 0);
}

/// M3: `close_ts` far in the future is rejected, and the latest allowed close can
/// still be voided (saturating deadline).
#[test]
fn m3_no_overflow_lockup() {
    let fx = fixtures::load("TSLA_2026-01-05");
    let c = Ctx::for_fixture(&fx);
    let env = &c.env;
    let create = |close: u64| {
        c.wb.try_create_market(
            &c.funder,
            &Symbol::new(env, "TSLA"),
            &fx.feed_id,
            &fx.reference.bytes(env),
            &fx.reference.ts_us,
            &fx.open.ts_us,
            &close,
            &B,
            &0,
            &default_edges(env),
            &default_prior(env),
            &true,
            &None,
        )
    };
    assert_eq!(create(u64::MAX), Err(Ok(Error::BadParams)));
    assert_eq!(
        create(c.now() + MAX_CLOSE_AHEAD + 1),
        Err(Ok(Error::BadParams))
    );
    let id = create(c.now() + MAX_CLOSE_AHEAD).unwrap().unwrap();
    c.advance(MAX_CLOSE_AHEAD + VOID_AFTER);
    c.wb.void_market(&id);
}

/// M2: the admin can point the contract at a new verifier, and nobody else can.
#[test]
fn m2_set_verifier_is_admin_only() {
    let c = Ctx::new(1_800_000_000);
    let new = Address::generate(&c.env);
    c.wb.set_verifier(&new);
    let signers: std::vec::Vec<Address> = c.env.auths().iter().map(|(a, _)| a.clone()).collect();
    assert_eq!(signers, std::vec![c.admin.clone()]);
    assert_eq!(c.wb.verifier(), new);
    c.wb.set_feed(&Symbol::new(&c.env, "SPY"), &1398);
    assert_eq!(c.wb.feed_of(&Symbol::new(&c.env, "SPY")), Some(1398));
}
