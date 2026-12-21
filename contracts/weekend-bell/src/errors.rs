//! Contract error codes. The numbers are part of the public interface: the keeper and
//! the web app map them to messages, so never renumber an existing variant.

use soroban_sdk::contracterror;

/// Every way a `weekend_bell` call can fail.
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// No market with this id.
    NotFound = 1,
    /// The market is past `close_ts`, settled or voided, so it no longer trades.
    TradingClosed = 2,
    /// The quote moved past the caller's `max_cost` / `min_return`.
    Slippage = 3,
    /// The Pyth verifier rejected the message, or the verified payload is malformed,
    /// has no price or exponent, or has a non-positive price.
    BadPayload = 4,
    /// The payload timestamp is not exactly the expected one.
    WrongTimestamp = 5,
    /// The payload does not contain the market's feed.
    WrongFeed = 6,
    /// The feed's market session is not `regular` (0).
    WrongSession = 7,
    /// The payload is not from the `fixed_rate@200ms` channel (3).
    WrongChannel = 8,
    /// The market has not been settled yet.
    NotSettled = 9,
    /// The market is already settled or voided.
    AlreadySettled = 10,
    /// Too early: settlement before `close_ts`, or voiding before the void deadline.
    TooEarly = 11,
    /// The caller has nothing to claim or refund.
    NothingToClaim = 12,
    /// Invalid arguments (lengths, ranges, zero trade, ordering, grid or bounds of times).
    BadParams = 13,
    /// The caller tried to sell more shares than they hold.
    InsufficientPosition = 14,
    /// The trade would leave the pool unable to pay the worst-case outcome.
    Insolvent = 15,
    /// Refund requested on a market that is not voided.
    NotVoided = 16,
    /// v2: the symbol is not registered with `set_feed`, or maps to another feed.
    UnknownSymbol = 17,
    /// v2: the open message's `publisherCount` is below the market's `min_publishers`.
    TooFewPublishers = 18,
    /// v3: the open message's price is stale: its `feedUpdateTimestamp` is missing or
    /// more than `FRESH_TOL_US` before the open. Use `settle_late`.
    StaleOpen = 19,
    /// v3: `settle_late` was given an open message that does not prove staleness
    /// (it is fresh, or it lacks `feedUpdateTimestamp`), so `settle` must be used.
    NotStale = 20,
    /// v3: the fallback message at `open_ts_us + FALLBACK_DELAY_US` is stale too, or
    /// lacks `feedUpdateTimestamp`. The market can then only be voided.
    StaleFallback = 21,
    /// v3: `mark_cost` asked for a move the market cannot reach (beyond the outer
    /// bucket's midpoint).
    Unreachable = 22,
}
