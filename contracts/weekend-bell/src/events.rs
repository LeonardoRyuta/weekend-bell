//! Contract events. Topics are `("wb", <name>, market_id)`; the data is a map of
//! the named fields below.

use soroban_sdk::{contractevent, Address, Symbol, Vec};

/// A market was created and funded.
#[contractevent(topics = ["wb", "create"])]
pub struct Created {
    #[topic]
    pub market_id: u32,
    pub funder: Address,
    pub symbol: Symbol,
    pub feed_id: u32,
    pub ref_price: i64,
    pub open_ts_us: u64,
    pub close_ts: u64,
    pub b: i128,
    pub deposit: i128,
}

/// Shares were bought. `cost` excludes the fee; `total = cost + fee` was paid.
#[contractevent(topics = ["wb", "buy"])]
pub struct Bought {
    #[topic]
    pub market_id: u32,
    pub user: Address,
    pub shares: Vec<i128>,
    pub cost: i128,
    pub fee: i128,
    pub total: i128,
}

/// Shares were sold. `proceeds` is gross; `net = proceeds - fee` was paid out.
#[contractevent(topics = ["wb", "sell"])]
pub struct Sold {
    #[topic]
    pub market_id: u32,
    pub user: Address,
    pub shares: Vec<i128>,
    pub proceeds: i128,
    pub fee: i128,
    pub net: i128,
}

/// The market was settled with a verified Pyth opening price.
#[contractevent(topics = ["wb", "settle"])]
pub struct Settled {
    #[topic]
    pub market_id: u32,
    pub open_price: i64,
    pub gap_bps: i128,
    pub winning: u32,
}

/// Winning shares were paid out.
#[contractevent(topics = ["wb", "claim"])]
pub struct Claimed {
    #[topic]
    pub market_id: u32,
    pub user: Address,
    pub payout: i128,
}

/// The market was voided because it was not settled in time.
#[contractevent(topics = ["wb", "void"])]
pub struct Voided {
    #[topic]
    pub market_id: u32,
    pub collateral: i128,
}

/// A trader was refunded after a void.
#[contractevent(topics = ["wb", "refund"])]
pub struct Refunded {
    #[topic]
    pub market_id: u32,
    pub user: Address,
    pub amount: i128,
}

/// The funder withdrew leftover collateral and fees.
#[contractevent(topics = ["wb", "withdraw"])]
pub struct Withdrawn {
    #[topic]
    pub market_id: u32,
    pub funder: Address,
    pub amount: i128,
}
