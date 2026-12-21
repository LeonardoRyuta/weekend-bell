//! Pyth Pro verification: a cross-contract call to the Pyth Lazer verifier, then
//! strict checks on the verified payload.
//!
//! The verifier's `verify_update(data: Bytes) -> Result<Bytes, ContractError>`
//! checks the secp256k1 signature of a `leEcdsa` message against Pyth's trusted
//! signer and returns the inner payload. We call it with `try_invoke_contract`, so
//! any verifier failure (bad signature, untrusted or expired signer, malformed
//! envelope) surfaces as our own `BadPayload` instead of the verifier's error code,
//! whose numbers would clash with ours.
//!
//! ## Freshness (v3)
//!
//! A `fixed_rate@200ms` message can carry a regular-session flag and still hold a
//! price that was last updated days earlier (Friday's close carried forward into
//! Monday's first tick). The message's `feedUpdateTimestamp` (property 12) says
//! when the price last changed. A price is **fresh** at `ts` when that property is
//! present and `feedUpdateTimestamp >= ts - FRESH_TOL_US`. A missing property is
//! never trusted.

use soroban_sdk::{vec, Address, Bytes, Env, IntoVal, Symbol};

use crate::errors::Error;
use crate::payload::{self, FeedData, CHANNEL_FIXED_RATE_200MS, MAX_PAYLOAD_LEN, SESSION_REGULAR};

/// Freshness tolerance: `feedUpdateTimestamp` may be at most 1 s older than the
/// message. In the archive (138 regular-session opens, 50 weekends per symbol) every
/// fresh message had `feedUpdateTimestamp == timestamp` exactly, and every stale one
/// was at least 65.5 h old, so any tolerance between 0.2 s and 65 h separates
/// them; 1 s (5 ticks) allows for publisher jitter without admitting a price from
/// before the opening bell.
pub const FRESH_TOL_US: u64 = 1_000_000;

/// Fallback settlement time after the open: 5 minutes (09:35:00.000 ET). In the
/// archive's 8 stale VOO opens, the feed first updated between 90 s and 180 s after
/// 09:30, and every one was fresh at +300 s.
pub const FALLBACK_DELAY_US: u64 = 300_000_000;

/// A verified regular-session price at an exact timestamp.
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub struct Observation {
    /// Price mantissa (always > 0).
    pub price: i64,
    /// Price exponent, within `[-18, 0]`.
    pub exponent: i32,
    /// `feedUpdateTimestamp` in µs, if the message carries it.
    pub feed_update_us: Option<u64>,
}

/// Exponents outside this range are rejected (`BadPayload`).
pub const EXPONENT_RANGE: core::ops::RangeInclusive<i32> = -18..=0;

/// True when `feed_update_us` is present and at most [`FRESH_TOL_US`] before `ts_us`.
pub fn is_fresh(feed_update_us: Option<u64>, ts_us: u64) -> bool {
    match feed_update_us {
        Some(t) => t.saturating_add(FRESH_TOL_US) >= ts_us,
        None => false,
    }
}

/// Verifies `signed` with the Pyth verifier at `pyth` and checks that it is the
/// `fixed_rate@200ms`, regular-session message for `feed_id` at exactly `ts_us`,
/// aggregated from at least `min_publishers` publishers.
///
/// Checks run in this order: timestamp, channel, feed, session, publisher count,
/// then price and exponent. Freshness is left to the caller.
pub fn verified_price(
    env: &Env,
    pyth: &Address,
    signed: &Bytes,
    feed_id: u32,
    ts_us: u64,
    min_publishers: u32,
) -> Result<Observation, Error> {
    let inner = verify(env, pyth, signed)?;
    check(&inner, feed_id, ts_us, min_publishers)
}

/// Verifies `signed` and applies only the header checks (timestamp, channel, feed,
/// regular session). Used for the staleness proof of `settle_late`, which does not
/// need a usable price.
pub fn verified_feed(
    env: &Env,
    pyth: &Address,
    signed: &Bytes,
    feed_id: u32,
    ts_us: u64,
) -> Result<FeedData, Error> {
    let inner = verify(env, pyth, signed)?;
    check_header(&inner, feed_id, ts_us)
}

/// Calls the verifier and returns the inner payload.
fn verify(env: &Env, pyth: &Address, signed: &Bytes) -> Result<Bytes, Error> {
    let res = env.try_invoke_contract::<Bytes, soroban_sdk::Error>(
        pyth,
        &Symbol::new(env, "verify_update"),
        vec![env, signed.into_val(env)],
    );
    match res {
        Ok(Ok(inner)) => Ok(inner),
        _ => Err(Error::BadPayload),
    }
}

/// Parses a verified payload and applies the timestamp, channel, feed and session
/// checks.
pub fn check_header(inner: &Bytes, feed_id: u32, ts_us: u64) -> Result<FeedData, Error> {
    let len = inner.len() as usize;
    if len > MAX_PAYLOAD_LEN {
        return Err(Error::BadPayload);
    }
    let mut buf = [0u8; MAX_PAYLOAD_LEN];
    inner.copy_into_slice(&mut buf[..len]);
    let u = payload::parse(&buf[..len], feed_id).map_err(|_| Error::BadPayload)?;

    if u.timestamp_us != ts_us {
        return Err(Error::WrongTimestamp);
    }
    if u.channel != CHANNEL_FIXED_RATE_200MS {
        return Err(Error::WrongChannel);
    }
    let feed = u.feed.ok_or(Error::WrongFeed)?;
    if feed.market_session != Some(SESSION_REGULAR) {
        return Err(Error::WrongSession);
    }
    Ok(feed)
}

/// Parses a verified payload and applies the settlement rules (header checks, then
/// publisher count, price and exponent).
pub fn check(
    inner: &Bytes,
    feed_id: u32,
    ts_us: u64,
    min_publishers: u32,
) -> Result<Observation, Error> {
    let feed = check_header(inner, feed_id, ts_us)?;
    if (feed.publisher_count.unwrap_or(0) as u32) < min_publishers {
        return Err(Error::TooFewPublishers);
    }
    match (feed.price, feed.exponent) {
        (Some(price), Some(exponent))
            if price > 0 && EXPONENT_RANGE.contains(&(exponent as i32)) =>
        {
            Ok(Observation {
                price,
                exponent: exponent as i32,
                feed_update_us: feed.feed_update_us,
            })
        }
        _ => Err(Error::BadPayload),
    }
}
