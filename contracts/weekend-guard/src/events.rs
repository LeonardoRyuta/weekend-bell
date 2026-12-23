//! Contract events. Topics are `("guard", <name>, token)`.

use soroban_sdk::{contractevent, Address, Vec};

use crate::{AssetConfig, Closure, Config, Mode};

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
