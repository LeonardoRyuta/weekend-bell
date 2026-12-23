//! Contract events. Topics are `("guard", <name>, token)`.

use soroban_sdk::{contractevent, Address, BytesN, Vec};

use crate::{AssetConfig, Closure, CocConfig, Config, Mode};

/// A regular-session Pyth price was verified and stored.
#[contractevent(topics = ["guard", "pyth"])]
pub struct PythStored {
    #[topic]
    pub token: Address,
    pub feed_id: u32,
    /// 7 decimals.
    pub price: i128,
    /// Pyth message time, unix seconds.
    pub timestamp: u64,
    pub publishers: u32,
}

/// A weekend-mark snapshot was taken.
#[contractevent(topics = ["guard", "mark"])]
pub struct MarkStored {
    #[topic]
    pub token: Address,
    /// What the weekend-mark oracle returned (7 decimals).
    pub raw: i128,
    /// What was stored after the per-update move cap.
    pub price: i128,
    /// Whether the move cap changed the value.
    pub capped: bool,
    /// The Friday reference the band is measured against.
    pub reference: i128,
    /// Whether the stored value is outside the band (refused or clamped on read).
    pub diverged: bool,
}

/// The guard configuration changed.
#[contractevent(topics = ["guard", "config"])]
pub struct ConfigSet {
    pub config: Config,
}

/// An asset was registered or updated.
#[contractevent(topics = ["guard", "asset"])]
pub struct AssetSet {
    #[topic]
    pub token: Address,
    pub config: AssetConfig,
}

/// An asset was removed.
#[contractevent(topics = ["guard", "unasset"])]
pub struct AssetRemoved {
    #[topic]
    pub token: Address,
}

/// The read mode changed (`Strict` or `Hold`).
#[contractevent(topics = ["guard", "mode"])]
pub struct ModeSet {
    pub mode: Mode,
}

/// The list of market closures was replaced.
#[contractevent(topics = ["guard", "closures"])]
pub struct ClosuresSet {
    pub closures: Vec<Closure>,
}

/// A token was given a fixed price.
#[contractevent(topics = ["guard", "fixed"])]
pub struct FixedSet {
    #[topic]
    pub token: Address,
    /// 7 decimals.
    pub price: i128,
}

/// How `refresh_mark` read the weekend mark (published just before `MarkStored`).
#[contractevent(topics = ["guard", "markavg"])]
pub struct MarkAveraged {
    #[topic]
    pub token: Address,
    /// Time-weighted average over the period: the value the move cap is applied to.
    pub twap: i128,
    /// The oracle's newest point (its `lastprice`), including any trade in this
    /// transaction. A large `spot - twap` gap is a push the average ignored.
    pub spot: i128,
    /// Averaging period, seconds.
    pub period: u64,
    /// Timestamp of the point in force at the start of the period.
    pub anchor_ts: u64,
    /// History points used.
    pub points: u32,
    /// The weekend window the snapshot belongs to.
    pub window: u64,
}

/// The averaging period changed.
#[contractevent(topics = ["guard", "marktwap"])]
pub struct MarkTwapSet {
    pub secs: u64,
}

/// The admin role moved.
#[contractevent(topics = ["guard", "admin"])]
pub struct AdminSet {
    pub admin: Address,
}

/// The Pyth verifier changed.
#[contractevent(topics = ["guard", "verifier"])]
pub struct VerifierSet {
    pub verifier: Address,
}

/// The weekend-mark oracle changed.
#[contractevent(topics = ["guard", "oracle"])]
pub struct MarkOracleSet {
    pub mark_oracle: Address,
}

/// The contract code was upgraded.
#[contractevent(topics = ["guard", "upgrade"])]
pub struct Upgraded {
    pub wasm_hash: BytesN<32>,
}

/// v2.2: a token's cost-of-corruption check was set (`Some`) or removed (`None`).
#[contractevent(topics = ["guard", "cocset"])]
pub struct CocSet {
    #[topic]
    pub token: Address,
    pub config: Option<CocConfig>,
}

/// v2.2: the cost-of-corruption check passed for a weekend step (published with
/// every snapshot of a token that has a check; a failed check stores nothing and
/// fails the call with `Unaffordable`).
#[contractevent(topics = ["guard", "coc"])]
pub struct CocChecked {
    #[topic]
    pub token: Address,
    pub market_id: u32,
    pub step_bps: u32,
    /// Capital to move the forecast by one step (Weekend Bell `mark_cost`).
    pub cost: i128,
    /// What one step could extract, times the safety factor.
    pub required: i128,
    /// The most borrowing the forecast can back now.
    pub capacity: i128,
}
