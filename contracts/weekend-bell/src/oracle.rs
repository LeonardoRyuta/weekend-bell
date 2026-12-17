//! Pyth Pro verification: a cross-contract call to the Pyth Lazer verifier, then
//! strict checks on the verified payload.
//!
//! The verifier's `verify_update(data: Bytes) -> Result<Bytes, ContractError>`
//! checks the secp256k1 signature of a `leEcdsa` message against Pyth's trusted
//! signer and returns the inner payload. We call it with `try_invoke_contract`, so
//! any verifier failure (bad signature, untrusted or expired signer, malformed
//! envelope) surfaces as our own `BadPayload` instead of the verifier's error code,
//! whose numbers would clash with ours.

use soroban_sdk::{vec, Address, Bytes, Env, IntoVal, Symbol};

use crate::errors::Error;
use crate::payload::{self, CHANNEL_FIXED_RATE_200MS, MAX_PAYLOAD_LEN, SESSION_REGULAR};

/// A verified regular-session price at an exact timestamp.
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub struct Observation {
    /// Price mantissa (always > 0).
    pub price: i64,
    /// Price exponent, within `[-18, 0]`.
    pub exponent: i32,
}

/// Exponents outside this range are rejected (`BadPayload`).
pub const EXPONENT_RANGE: core::ops::RangeInclusive<i32> = -18..=0;

/// Verifies `signed` with the Pyth verifier at `pyth` and checks that it is the
/// `fixed_rate@200ms`, regular-session message for `feed_id` at exactly `ts_us`,
/// aggregated from at least `min_publishers` publishers.
///
/// Checks run in this order: timestamp, channel, feed, session, publisher count,
/// then price and exponent.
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

/// Parses a verified payload and applies the settlement rules.
pub fn check(
    inner: &Bytes,
    feed_id: u32,
    ts_us: u64,
    min_publishers: u32,
) -> Result<Observation, Error> {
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
            })
        }
        _ => Err(Error::BadPayload),
    }
}
