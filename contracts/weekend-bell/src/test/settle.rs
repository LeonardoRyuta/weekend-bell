//! Settlement and market creation against real signed Pyth messages.

use soroban_sdk::{Bytes, Env, Symbol};

use super::fixtures::{self, Fixture};
use super::setup::*;
use crate::{oracle, Error, Status, UNSETTLED};

const EDGES: [i64; 10] = [-600, -400, -250, -150, -50, 50, 150, 250, 400, 600];

/// Bucket computed independently in i128 from the fixture's metadata.
fn expected_bucket(fx: &Fixture) -> u32 {
    let gap = ((fx.open_price - fx.ref_price) as i128 * 10_000).div_euclid(fx.ref_price as i128);
    EDGES.iter().filter(|&&e| gap >= e as i128).count() as u32
}

/// Every weekend settles to the bucket computed independently from its prices,
/// except: too few publishers (`TooFewPublishers`), and a stale open (v3,
/// `StaleOpen`), which then settles with `settle_late` on the fallback message when
/// one is available (real archive: `fixtures/pyth/probe`).
#[test]
fn every_genuine_open_settles() {
    let all = fixtures::all();
    assert!(all.len() >= 2, "need fixtures");
    let (mut fresh, mut late, mut stale_no_fallback) = (0, 0, 0);
    for fx in &all {
        let c = Ctx::for_fixture(fx);
        let id = c.create(fx);
        let m = c.wb.get_market(&id);
        assert_eq!(m.ref_price, fx.ref_price, "{}", fx.name);
        assert_eq!(m.exponent, -5);
        assert_eq!(m.winning, UNSETTLED);
        c.close();
        if fx.open_publishers < crate::DEFAULT_MIN_PUBLISHERS {
            let r = c.wb.try_settle(&id, &fx.open.bytes(&c.env));
            assert_eq!(r, Err(Ok(Error::TooFewPublishers)), "{}", fx.name);
            continue;
        }
        if fx.open_stale {
            let r = c.wb.try_settle(&id, &fx.open.bytes(&c.env));
            assert_eq!(r, Err(Ok(Error::StaleOpen)), "{}", fx.name);
            let Some(fb) = &fx.fallback else {
                stale_no_fallback += 1;
                continue;
            };
            let w =
                c.wb.settle_late(&id, &fx.open.bytes(&c.env), &fb.bytes(&c.env));
            let fb_price = fixtures::feed_of(fb, fx.feed_id).price.unwrap();
            let gap = ((fb_price - fx.ref_price) as i128 * 10_000).div_euclid(fx.ref_price as i128);
            assert_eq!(
                w,
                crate::bucket_of(&default_edges(&c.env), gap),
                "{}",
                fx.name
            );
            let m = c.wb.get_market(&id);
            assert_eq!(m.open_price, fb_price);
            assert_eq!(m.settle_ts_us, fx.open.ts_us + crate::FALLBACK_DELAY_US);
            late += 1;
            continue;
        }
        let w = c.wb.settle(&id, &fx.open.bytes(&c.env));
        assert_eq!(w, expected_bucket(fx), "{}", fx.name);
        let m = c.wb.get_market(&id);
        assert_eq!(m.status, Status::Settled);
        assert_eq!(m.open_price, fx.open_price, "{}", fx.name);
        assert_eq!(m.winning, w);
        assert_eq!(m.settle_ts_us, fx.open.ts_us);
        fresh += 1;
    }
    std::println!(
        "settle: {fresh} fresh opens, {late} stale opens settled late, {stale_no_fallback} stale without a fallback message"
    );
    assert!(fresh >= 2 && late >= 1, "{fresh} {late}");
}

#[test]
fn premarket_message_is_wrong_session() {
    for fx in fixtures::all() {
        let c = Ctx::for_fixture(&fx);
        // A market whose planned open is the pre-market tick, so only the session differs.
        let id = c.create_with_open(&fx, fx.premarket.ts_us);
        c.close();
        let r = c.wb.try_settle(&id, &fx.premarket.bytes(&c.env));
        assert_eq!(r, Err(Ok(Error::WrongSession)), "{}", fx.name);
    }
}

#[test]
fn wrong_timestamp_rejected() {
    let fx = fixtures::load("TSLA_2026-02-09");
    let c = Ctx::for_fixture(&fx);
    let id = c.create(&fx);
    c.close();
    // The pre-market message is 200 ms early.
    assert_eq!(
        c.wb.try_settle(&id, &fx.premarket.bytes(&c.env)),
        Err(Ok(Error::WrongTimestamp))
    );
    // The reference message used as the open.
    assert_eq!(
        c.wb.try_settle(&id, &fx.reference.bytes(&c.env)),
        Err(Ok(Error::WrongTimestamp))
    );
    // A different weekend's open.
    let other = fixtures::load("TSLA_2026-02-23");
    assert_eq!(
        c.wb.try_settle(&id, &other.open.bytes(&c.env)),
        Err(Ok(Error::WrongTimestamp))
    );
    // The genuine one still settles afterwards.
    c.wb.settle(&id, &fx.open.bytes(&c.env));
}

#[test]
fn wrong_feed_rejected() {
    let tsla = fixtures::load("TSLA_2026-02-09");
    let qqq = fixtures::load("QQQ_2026-02-09");
    assert_eq!(tsla.open.ts_us, qqq.open.ts_us);
    let c = Ctx::for_fixture(&tsla);
    let id = c.create(&tsla);
    c.close();
    assert_eq!(
        c.wb.try_settle(&id, &qqq.open.bytes(&c.env)),
        Err(Ok(Error::WrongFeed))
    );
}

#[test]
fn tampered_message_rejected() {
    let fx = fixtures::load("TSLA_2026-02-09");
    let c = Ctx::for_fixture(&fx);
    let id = c.create(&fx);
    c.close();
    let mut raw = hex::decode(&fx.open.hex).unwrap();
    // Flip one bit of the price inside the signed payload.
    raw[71 + 24] ^= 1;
    let r = c.wb.try_settle(&id, &Bytes::from_slice(&c.env, &raw));
    assert_eq!(r, Err(Ok(Error::BadPayload)));
    // Truncated envelope.
    let r = c.wb.try_settle(&id, &Bytes::from_slice(&c.env, &raw[..60]));
    assert_eq!(r, Err(Ok(Error::BadPayload)));
}

#[test]
fn settle_timing_and_once() {
    let fx = fixtures::load("QQQ_2026-03-02");
    let c = Ctx::for_fixture(&fx);
    let id = c.create(&fx);
    let open = fx.open.bytes(&c.env);
    assert_eq!(c.wb.try_settle(&id, &open), Err(Ok(Error::TooEarly)));
    c.close();
    c.wb.settle(&id, &open);
    assert_eq!(c.wb.try_settle(&id, &open), Err(Ok(Error::AlreadySettled)));
    assert_eq!(c.wb.try_settle(&99, &open), Err(Ok(Error::NotFound)));
}

#[test]
fn create_market_checks_reference() {
    let fx = fixtures::load("TSLA_2026-02-09");
    let c = Ctx::for_fixture(&fx);
    let env = &c.env;
    let create = |payload: &Fixture, feed: u32, ref_ts: u64, open_ts: u64, close: u64| {
        c.wb.try_create_market(
            &c.funder,
            &Symbol::new(env, "TSLA"),
            &feed,
            &payload.reference.bytes(env),
            &ref_ts,
            &open_ts,
            &close,
            &B,
            &FEE_BPS,
            &default_edges(env),
            &default_prior(env),
            &true,
            &None,
        )
    };
    let close = c.now() + 60;
    let r = fx.reference.ts_us;
    let o = fx.open.ts_us;
    assert_eq!(
        create(&fx, 1363, r, o, close),
        Err(Ok(Error::UnknownSymbol))
    );
    assert_eq!(
        create(&fx, fx.feed_id, r + 200_000, o, close),
        Err(Ok(Error::WrongTimestamp))
    );
    assert_eq!(
        create(&fx, fx.feed_id, r, r, close),
        Err(Ok(Error::BadParams))
    );
    assert_eq!(
        create(&fx, fx.feed_id, r, o, c.now()),
        Err(Ok(Error::BadParams))
    );
    assert!(create(&fx, fx.feed_id, r, o, close).is_ok());
    assert_eq!(c.wb.market_count(), 1);
}

/// Hand-made inner payloads exercise the checks the archive cannot (channel,
/// missing price), bypassing the verifier.
#[test]
fn payload_checks() {
    let env = Env::default();
    let base = "75d3c793002a6ce09862060003019b05000004\
                00005a620200000000\
                04fbff\
                090000\
                05e030000000000000";
    let ts = 1_797_258_600_000_000u64;
    let check = |h: &str| {
        oracle::check(
            &Bytes::from_slice(&env, &hex::decode(h).unwrap()),
            1435,
            ts,
            0,
        )
    };
    let ok = check(base).unwrap();
    assert_eq!((ok.price, ok.exponent), (40_000_000, -5));
    assert_eq!(
        check(&base.replacen("0003019b", "0001019b", 1)),
        Err(Error::WrongChannel)
    );
    assert_eq!(
        check(&base.replace("00005a620200000000", "000000000000000000")),
        Err(Error::BadPayload)
    );
    assert_eq!(
        check(&base.replace("04fbff", "031300")),
        Err(Error::BadPayload)
    );
    assert_eq!(
        check(&base.replace("090000", "090200")),
        Err(Error::WrongSession)
    );
    assert_eq!(
        check(&base.replace("090000", "031300")),
        Err(Error::WrongSession)
    );
    // Negative price.
    assert_eq!(
        check(&base.replace("00005a620200000000", "00ffffffffffffffff")),
        Err(Error::BadPayload)
    );
    assert_eq!(check(&base[..base.len() - 2]), Err(Error::BadPayload));
    // Publisher floor: the base payload has no publisherCount (treated as 0).
    let with_pubs = base.replace("090000", "090000031300");
    let with_pubs = with_pubs.replacen("9b05000004", "9b05000005", 1);
    let chk = |h: &str, min: u32| {
        oracle::check(
            &Bytes::from_slice(&env, &hex::decode(h).unwrap()),
            1435,
            ts,
            min,
        )
    };
    assert!(chk(&with_pubs, 19).is_ok());
    assert_eq!(chk(&with_pubs, 20), Err(Error::TooFewPublishers));
    assert_eq!(chk(base, 1), Err(Error::TooFewPublishers));
    // Exponent outside [-18, 0].
    assert_eq!(
        check(&base.replace("04fbff", "040100")),
        Err(Error::BadPayload)
    );
}

/// The open is compared in a common scale when its exponent differs (M2).
#[test]
fn exponent_change_is_normalised() {
    // ref 100.00000 (e-5); open 101.0000000 (e-7) -> +100 bps, open stored as 10100000 (e-5).
    assert_eq!(
        crate::gap_and_open(10_000_000, -5, 1_010_000_000, -7),
        Some((100, 10_100_000))
    );
    // ref 100.0000000 (e-7); open 99.000 (e-3) -> -100 bps, stored as 990000000 (e-7).
    assert_eq!(
        crate::gap_and_open(1_000_000_000, -7, 99_000, -3),
        Some((-100, 990_000_000))
    );
    assert_eq!(
        crate::gap_and_open(40_000_000, -5, 40_000_000, -5),
        Some((0, 40_000_000))
    );
    // Overflow is reported, not panicking.
    assert_eq!(crate::gap_and_open(i64::MAX, 0, i64::MAX, -18), None);
}

/// A VOO weekend whose open has no price and one publisher can never settle; it
/// voids and refunds instead.
#[test]
fn unusable_open_voids() {
    let fx = fixtures::load("_unusable_VOO_2026-01-05");
    let c = Ctx::for_fixture(&fx);
    let id = c.create(&fx);
    c.close();
    assert_eq!(
        c.wb.try_settle(&id, &fx.open.bytes(&c.env)),
        Err(Ok(Error::TooFewPublishers))
    );
    c.advance(crate::VOID_AFTER);
    c.wb.void_market(&id);
}
