//! Public contract types: the SEP-40 types (identical XDR shape to the
//! `sep-40-oracle` crate and to Weekend Bell's own), the guard configuration and the
//! read verdicts.

use soroban_sdk::{contracttype, Address, Symbol};

/// SEP-40 price record. `price` has `decimals()` decimals; `timestamp` is unix
/// seconds.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

/// SEP-40 asset identifier. The guard answers for `Stellar(token)` (what Blend asks
/// for); it queries the weekend-mark oracle with whatever `AssetConfig::mark_asset`
/// says.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

/// What to do when the weekend mark is more than `band_bps` from the Friday
/// reference.
#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum BandPolicy {
    /// Return `None`: the consumer treats the price as unavailable (Blend reverts
    /// borrows and liquidations rather than using a wild price).
    Refuse,
    /// Haircut: clamp the mark to the band edge nearest to it
    /// (Hyperliquid-style `reference +- band`).
    Clamp,
}

/// Guard configuration (admin-set). All times in seconds.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    /// A regular-session Pyth price is served while at most this old.
    pub max_age: u64,
    /// A weekend-mark snapshot is served while at most this old.
    pub mark_max_age: u64,
    /// The Friday reference (newest regular-session price) must be at most this old
    /// for the weekend path to serve anything.
    pub ref_max_age: u64,
    /// Divergence band around the Friday reference, in bps.
    pub band_bps: u32,
    /// What to do outside the band.
    pub policy: BandPolicy,
    /// Largest move of one weekend snapshot from the previous one (the first
    /// snapshot of a weekend moves from the Friday reference), in bps.
    pub max_move_bps: u32,
    /// Minimum time between two weekend snapshots of one asset.
    pub min_interval: u64,
    /// Weekend window opens on Friday this many seconds after 00:00 UTC.
    pub fri_close: u64,
    /// Weekend window closes on Monday this many seconds after 00:00 UTC.
    pub mon_open: u64,
    /// Minimum Pyth `publisherCount` for a regular-session price.
    pub min_publishers: u32,
    /// SEP-40 `resolution()`: the keeper's intended update interval.
    pub resolution: u32,
}

/// Per-asset configuration, keyed by the token contract.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AssetConfig {
    /// Pyth Pro feed id of the underlying stock (TSLA = 1435).
    pub feed_id: u32,
    /// How to ask the weekend-mark oracle: `Other(symbol)` for Weekend Bell v2,
    /// `Stellar(token)` or `Other(symbol)` for v3.
    pub mark_asset: Asset,
}

/// A stored regular-session Pyth price.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Observation {
    /// 7 decimals.
    pub price: i128,
    /// Pyth message time, unix seconds.
    pub timestamp: u64,
    /// Pyth message time, microseconds (ordering key).
    pub ts_us: u64,
    pub publishers: u32,
}

/// A stored weekend-mark snapshot.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Snapshot {
    /// After the per-update move cap (7 decimals).
    pub price: i128,
    /// What the weekend-mark oracle returned.
    pub raw: i128,
    /// Ledger time of the snapshot.
    pub timestamp: u64,
    /// The mark's own timestamp (Weekend Bell: last trade time).
    pub source_ts: u64,
    /// The weekend window this snapshot belongs to.
    pub window: u64,
}

/// Why `lastprice` returned what it did.
#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum Verdict {
    /// Fresh regular-session Pyth price.
    Regular,
    /// Weekend mark within the band.
    Weekend,
    /// Weekend mark outside the band, clamped to the band edge.
    WeekendClamped,
    /// Refused: unknown asset or not a `Stellar` asset.
    UnknownAsset,
    /// Refused: no fresh Pyth price and not in the weekend window (overnight,
    /// holiday, or the keeper stopped).
    StalePrice,
    /// Refused: weekend, but the Friday reference is missing or too old.
    NoReference,
    /// Refused: weekend, but no snapshot of this weekend's mark, or it is too old.
    StaleMark,
    /// Refused: weekend mark outside the band and the policy is `Refuse`.
    Diverged,
    /// `Mode::Hold` only: no source passes the guards right now, so the newest
    /// price the guard ever served is returned with its own (old) timestamp. The
    /// consumer's staleness rule decides (Blend v2 rejects prices > 24 h old).
    Held,
    /// An admin-set fixed price (a test stablecoin at $1), timestamped now.
    Fixed,
}

/// What `lastprice` does when no source passes the guards.
#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum Mode {
    /// v1 behaviour (the default): return `None`. Fine for a consumer that pauses
    /// on `None`, such as the demo lender.
    Strict,
    /// Return the newest served price with its true timestamp (`Verdict::Held`)
    /// instead of `None`, once the asset has one. For consumers that panic on
    /// `None` but apply their own age limit, such as Blend v2's `load_price`.
    Hold,
}

/// An admin-set market closure (a holiday or an early close), unix seconds,
/// `[start, end)`. Inside it the guard behaves as on a weekend: it takes and serves
/// weekend-mark snapshots. A closure that touches a weekend window (or another
/// closure) joins it into one window, so the snapshot chain and its move cap carry
/// on across, e.g. Thursday's early close through Christmas Day into the weekend.
#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub struct Closure {
    pub start: u64,
    pub end: u64,
}

/// v2.2: the cost-of-corruption check of one token (admin-set with `set_coc`; absent
/// by default, so a token without it behaves exactly as in v2.1).
///
/// On every weekend step, `refresh_mark` asks Weekend Bell what the cheapest single
/// trade that moves the forecast by one full step (`max_move_bps`, up or down,
/// whichever is cheaper) needs in capital (`mark_cost`), and compares it with what
/// one such step could extract from the lender: `secured × ltv_bps × step`. The
/// step is stored only if `cost ≥ secured × ltv × step × safety_bps`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CocConfig {
    /// The Weekend Bell symbol whose live market makes this token's forecast (the
    /// guard finds that market by scanning the newest markets for it).
    pub symbol: Symbol,
    /// Value of this token's collateral the lender accepts, in the quote unit at 7
    /// decimals (for Blend: the reserve's supply cap × price).
    pub secured: i128,
    /// The lender's loan-to-value for this collateral, bps (for Blend:
    /// `c_factor × l_factor`).
    pub ltv_bps: u32,
    /// Safety factor, bps (`10_000` = 1×: the push must cost at least what it could
    /// extract).
    pub safety_bps: u32,
}

/// v2.2: the cost-of-corruption check as it stands now (`coc_quote`).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CocQuote {
    /// The Weekend Bell market the forecast comes from.
    pub market_id: u32,
    /// The step the check is made at (`Config::max_move_bps`).
    pub step_bps: u32,
    /// Capital the cheapest single trade needs to move the forecast by one step, up
    /// or down, whichever is cheaper (Weekend Bell `mark_cost`, fee included).
    pub cost: i128,
    /// What one step could extract at the configured `secured` and `ltv_bps`, times
    /// `safety_bps`.
    pub required: i128,
    /// The most borrowing this forecast can back now: the largest
    /// `secured × ltv` with `required ≤ cost`. In the quote unit, 7 decimals.
    pub capacity: i128,
    /// `required ≤ cost`: `refresh_mark` would accept a step now.
    pub ok: bool,
}
