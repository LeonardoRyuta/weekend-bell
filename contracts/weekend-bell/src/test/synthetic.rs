//! Settlement scenarios on synthetic messages signed with the public test key.
//! These always run (with or without the private Pyth archive) and also cover
//! cases the archive cannot: other channels, a missing price at a regular-session
//! open, exponent changes and multi-feed payloads.

use soroban_sdk::{Bytes, Symbol};
use wb_pyth_sign::{self as signing, Feed, CHANNEL_200MS};

use super::fixtures::{self, message, Fixture};
use super::setup::*;
use crate::{Error, Status};

const TSLA: u32 = 1435;
const QQQ: u32 = 1363;

/// Synthetic TSLA weekend (+224 bps -> bucket 7) and a replay market on it.
fn market() -> (Ctx, Fixture, u32) {
    let fx = fixtures::synthetic("TSLA_2026-02-09").unwrap();
    let c = Ctx::with_signer(fx.open.ts_us / 1_000_000 + 100, fixtures::test_signer);
    let id = c.create(&fx);
    c.close();
    (c, fx, id)
}

fn settle_with(c: &Ctx, id: u32, hex: &str) -> Result<u32, Error> {
    let b = Bytes::from_slice(&c.env, &hex::decode(hex).unwrap());
    match c.wb.try_settle(&id, &b) {
        Ok(Ok(w)) => Ok(w),
        Err(Ok(e)) => Err(e),
        other => panic!("unexpected {other:?}"),
    }
}

#[test]
fn genuine_open_settles() {
    let (c, fx, id) = market();
    assert_eq!(settle_with(&c, id, &fx.open.hex), Ok(7));
    let m = c.wb.get_market(&id);
    assert_eq!((m.status, m.open_price), (Status::Settled, fx.open_price));
}

#[test]
fn premarket_wrong_session_and_timestamps() {
    let (c, fx, id) = market();
    assert_eq!(
        settle_with(&c, id, &fx.premarket.hex),
        Err(Error::WrongTimestamp)
    );
    assert_eq!(
        settle_with(&c, id, &fx.reference.hex),
        Err(Error::WrongTimestamp)
    );
    // Right timestamp, pre-market session (with a price).
    let pre = message(
        fx.open.ts_us,
        CHANNEL_200MS,
        TSLA,
        Some(40_000_000),
        -5,
        7,
        1,
    );
    assert_eq!(settle_with(&c, id, &pre.hex), Err(Error::WrongSession));
    let post = message(
        fx.open.ts_us,
        CHANNEL_200MS,
        TSLA,
        Some(40_000_000),
        -5,
        7,
        2,
    );
    assert_eq!(settle_with(&c, id, &post.hex), Err(Error::WrongSession));
}

#[test]
fn wrong_feed_and_channel() {
    let (c, fx, id) = market();
    let qqq = message(
        fx.open.ts_us,
        CHANNEL_200MS,
        QQQ,
        Some(60_000_000),
        -5,
        7,
        0,
    );
    assert_eq!(settle_with(&c, id, &qqq.hex), Err(Error::WrongFeed));
    let realtime = message(fx.open.ts_us, 1, TSLA, Some(40_896_000), -5, 7, 0);
    assert_eq!(settle_with(&c, id, &realtime.hex), Err(Error::WrongChannel));
    let per_second = message(fx.open.ts_us, 4, TSLA, Some(40_896_000), -5, 7, 0);
    assert_eq!(
        settle_with(&c, id, &per_second.hex),
        Err(Error::WrongChannel)
    );
}

#[test]
fn missing_price_and_too_few_publishers() {
    let (c, fx, id) = market();
    let no_price = message(fx.open.ts_us, CHANNEL_200MS, TSLA, None, -5, 7, 0);
    assert_eq!(settle_with(&c, id, &no_price.hex), Err(Error::BadPayload));
    let two = message(
        fx.open.ts_us,
        CHANNEL_200MS,
        TSLA,
        Some(40_896_000),
        -5,
        2,
        0,
    );
    assert_eq!(settle_with(&c, id, &two.hex), Err(Error::TooFewPublishers));
    let three = message(
        fx.open.ts_us,
        CHANNEL_200MS,
        TSLA,
        Some(40_896_000),
        -5,
        3,
        0,
    );
    assert_eq!(settle_with(&c, id, &three.hex), Ok(7));
}

#[test]
fn min_publishers_is_per_market() {
    let fx = fixtures::synthetic("QQQ_2026-01-12").unwrap();
    let c = Ctx::with_signer(fx.open.ts_us / 1_000_000 + 100, fixtures::test_signer);
    let env = &c.env;
    let id = c.wb.create_market(
        &c.funder,
        &Symbol::new(env, "QQQ"),
        &QQQ,
        &fx.reference.bytes(env),
        &fx.reference.ts_us,
        &fx.open.ts_us,
        &(c.now() + WINDOW),
        &B,
        &FEE_BPS,
        &default_edges(env),
        &default_prior(env),
        &true,
        &Some(2),
    );
    c.close();
    assert_eq!(c.wb.settle(&id, &fx.open.bytes(env)), 6);
}

#[test]
fn tampered_or_foreign_signature_rejected() {
    let (c, fx, id) = market();
    let mut raw = hex::decode(&fx.open.hex).unwrap();
    raw[71 + 24] ^= 1;
    assert_eq!(
        settle_with(&c, id, &hex::encode(&raw)),
        Err(Error::BadPayload)
    );
    let payload = &hex::decode(&fx.open.hex).unwrap()[71..];
    let foreign = signing::sign_envelope(&[7u8; 32], payload);
    assert_eq!(
        settle_with(&c, id, &hex::encode(foreign)),
        Err(Error::BadPayload)
    );
    assert_eq!(
        settle_with(&c, id, &fx.open.hex[..100]),
        Err(Error::BadPayload)
    );
}

#[test]
fn exponent_change_is_normalised() {
    let (c, fx, id) = market();
    // Same +224 bps open, expressed with exponent -7.
    let open = message(
        fx.open.ts_us,
        CHANNEL_200MS,
        TSLA,
        Some(4_089_600_000),
        -7,
        7,
        0,
    );
    assert_eq!(settle_with(&c, id, &open.hex), Ok(7));
    assert_eq!(c.wb.get_market(&id).open_price, 40_896_000);
}

#[test]
fn multi_feed_payload() {
    let (c, fx, id) = market();
    let feeds = [
        Feed {
            feed_id: QQQ,
            price: Some(1),
            exponent: -5,
            publishers: 9,
            session: 1,
        },
        Feed {
            feed_id: TSLA,
            price: Some(39_000_000),
            exponent: -5,
            publishers: 9,
            session: 0,
        },
    ];
    let env_bytes = signing::sign_envelope(
        &signing::TEST_SECRET,
        &signing::encode_payload_upd(fx.open.ts_us, CHANNEL_200MS, &feeds, Some(fx.open.ts_us)),
    );
    // -250 bps -> bucket 3 ([-250, -150)).
    assert_eq!(settle_with(&c, id, &hex::encode(env_bytes)), Ok(3));
}
