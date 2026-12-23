//! Contract error codes. The numbers are part of the public interface.

use soroban_sdk::contracterror;

/// Every way a `weekend_guard` call can fail. Read paths (`lastprice`, `price`,
/// `prices`, `quote`) never fail: they return `None` and a [`crate::Verdict`].
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// The token is not registered with `set_asset`.
    UnknownAsset = 1,
    /// The Pyth verifier rejected the message, or the verified payload is malformed.
    BadPayload = 2,
    /// The verified payload contains none of the registered feeds.
    WrongFeed = 3,
    /// A registered feed is in the payload but not in the regular session (0).
    WrongSession = 4,
    /// The feed's `publisherCount` is below `min_publishers`.
    TooFewPublishers = 5,
    /// The feed has no price or exponent, or a non-positive price.
    NoPrice = 6,
    /// The message is not newer than the stored price for that feed.
    NotNewer = 7,
    /// The message timestamp is in the future (beyond the allowed clock skew).
    FutureTimestamp = 8,
    /// `refresh_mark` outside the weekend window.
    NotWeekend = 9,
    /// `refresh_mark` with no fresh Friday reference price stored.
    NoReference = 10,
    /// `refresh_mark` sooner than `min_interval` after the previous snapshot.
    TooSoon = 11,
    /// The weekend-mark oracle returned nothing usable: no live market, the call
    /// failed, a non-positive price, or its history does not reach back over the
    /// whole averaging period (`mark_twap`).
    MarkUnavailable = 12,
    /// Invalid configuration.
    BadConfig = 13,
    /// `refresh_mark`: the weekend mark in force at the start of the averaging
    /// period is older than this weekend window (it is an earlier window's mark,
    /// e.g. last Monday's settled open before this weekend's market exists).
    MarkBeforeWindow = 14,
    /// v2.2, `refresh_mark` with a cost-of-corruption check set: moving the forecast
    /// by one step costs less than that step could extract from the lender
    /// (`CocQuote::ok` is false). Nothing is stored.
    Unaffordable = 15,
    /// v2.2, `refresh_mark` with a cost-of-corruption check set: Weekend Bell has no
    /// open live market for the symbol among its newest markets, or `mark_cost`
    /// failed in both directions. Nothing is stored.
    NoMarketCost = 16,
}
