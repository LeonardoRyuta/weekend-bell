//! Public types and storage access.
//!
//! Instance storage holds the configuration (admin, token, Pyth verifier) and the
//! market counter. Each market, each user position, each market's refund liability
//! and the "latest market per symbol" index live in persistent storage, and their
//! TTL is extended whenever they are written or read by a state-changing call.

use soroban_sdk::{contracttype, panic_with_error, Address, Env, Symbol, Vec};

use crate::errors::Error;

/// About one day of ledgers at 5 s per ledger.
const DAY_LEDGERS: u32 = 17_280;
/// Extend TTLs when they fall below this.
const TTL_THRESHOLD: u32 = 14 * DAY_LEDGERS;
/// Extend TTLs to this.
const TTL_EXTEND_TO: u32 = 60 * DAY_LEDGERS;

/// Market status. "Closed" is not stored: it is `Open` with ledger time `>= close_ts`.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Status {
    Open,
    Settled,
    Voided,
}

/// One weekend market on one feed.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Market {
    pub id: u32,
    pub symbol: Symbol,
    pub feed_id: u32,
    pub funder: Address,
    /// Timestamp (µs) of the verified reference message.
    pub ref_ts_us: u64,
    /// Reference price mantissa from the verified message.
    pub ref_price: i64,
    /// Price exponent from the verified message (e.g. -5).
    pub exponent: i32,
    /// Timestamp (µs) the settlement message must carry exactly.
    pub open_ts_us: u64,
    /// Trading cutoff, unix seconds.
    pub close_ts: u64,
    /// LMSR liquidity parameter in token base units.
    pub b: i128,
    pub fee_bps: u32,
    /// 10 strictly increasing gap edges in bps.
    pub edges_bps: Vec<i32>,
    /// 11 prior probabilities in bps, summing to 10000.
    pub prior_bps: Vec<u32>,
    /// Outstanding (unclaimed) shares per bucket, in token base units.
    pub shares: Vec<i128>,
    /// Pool collateral: deposit + net trade cost - payouts (excludes fees).
    pub collateral: i128,
    /// Fees accrued to the funder and not yet withdrawn.
    pub fees: i128,
    /// Funder deposit made at creation (the maximum possible market-maker loss).
    pub deposit: i128,
    pub status: Status,
    /// Verified opening price mantissa, 0 until settled.
    pub open_price: i64,
    /// Winning bucket, 99 until settled.
    pub winning: u32,
}

/// A user's holdings in one market.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Position {
    /// Shares per bucket, in token base units.
    pub shares: Vec<i128>,
    /// Gross buy cost minus gross sell proceeds, fees excluded. Refunded if voided.
    pub net_paid: i128,
}

/// SEP-40 price record.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

/// SEP-40 asset identifier. Weekend Bell answers for `Other(symbol)`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Admin,
    Token,
    Pyth,
    Count,
    Market(u32),
    Position(u32, Address),
    /// Sum over users of max(0, net_paid): what a void would owe.
    Liability(u32),
    /// Newest market id for a symbol.
    Latest(Symbol),
}

/// Stores the configuration at deploy time.
pub fn init(env: &Env, admin: &Address, token: &Address, pyth: &Address) {
    let s = env.storage().instance();
    s.set(&DataKey::Admin, admin);
    s.set(&DataKey::Token, token);
    s.set(&DataKey::Pyth, pyth);
    s.set(&DataKey::Count, &0u32);
}

/// Extends the contract instance TTL.
pub fn bump_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
}

fn instance_get<T: soroban_sdk::TryFromVal<Env, soroban_sdk::Val>>(env: &Env, k: &DataKey) -> T {
    env.storage().instance().get(k).unwrap()
}

/// Admin set at deploy (informational; no function is admin-gated).
pub fn admin(env: &Env) -> Address {
    instance_get(env, &DataKey::Admin)
}

/// Collateral token (a Stellar Asset Contract).
pub fn token(env: &Env) -> Address {
    instance_get(env, &DataKey::Token)
}

/// Pyth Lazer verifier contract.
pub fn pyth(env: &Env) -> Address {
    instance_get(env, &DataKey::Pyth)
}

/// Number of markets created so far; ids are `0..count`.
pub fn count(env: &Env) -> u32 {
    env.storage().instance().get(&DataKey::Count).unwrap_or(0)
}

/// Allocates the next market id.
pub fn next_id(env: &Env) -> u32 {
    let id = count(env);
    env.storage().instance().set(&DataKey::Count, &(id + 1));
    id
}

fn bump(env: &Env, k: &DataKey) {
    env.storage()
        .persistent()
        .extend_ttl(k, TTL_THRESHOLD, TTL_EXTEND_TO);
}

/// Loads a market or fails with `NotFound`.
pub fn market(env: &Env, id: u32) -> Market {
    env.storage()
        .persistent()
        .get(&DataKey::Market(id))
        .unwrap_or_else(|| panic_with_error!(env, Error::NotFound))
}

/// Saves a market and extends its TTL.
pub fn set_market(env: &Env, m: &Market) {
    let k = DataKey::Market(m.id);
    env.storage().persistent().set(&k, m);
    bump(env, &k);
}

/// Returns the user's position, or an empty one.
pub fn position(env: &Env, id: u32, user: &Address) -> Position {
    env.storage()
        .persistent()
        .get(&DataKey::Position(id, user.clone()))
        .unwrap_or_else(|| Position {
            shares: zeros(env),
            net_paid: 0,
        })
}

/// Saves a position and extends its TTL.
pub fn set_position(env: &Env, id: u32, user: &Address, p: &Position) {
    let k = DataKey::Position(id, user.clone());
    env.storage().persistent().set(&k, p);
    bump(env, &k);
}

/// Deletes a position (after claim or refund).
pub fn remove_position(env: &Env, id: u32, user: &Address) {
    env.storage()
        .persistent()
        .remove(&DataKey::Position(id, user.clone()));
}

/// Refund liability of a market: sum over users of max(0, net_paid).
pub fn liability(env: &Env, id: u32) -> i128 {
    env.storage()
        .persistent()
        .get(&DataKey::Liability(id))
        .unwrap_or(0)
}

/// Saves the refund liability of a market.
pub fn set_liability(env: &Env, id: u32, v: i128) {
    let k = DataKey::Liability(id);
    env.storage().persistent().set(&k, &v);
    bump(env, &k);
}

/// Newest market id created for `symbol`.
pub fn latest(env: &Env, symbol: &Symbol) -> Option<u32> {
    env.storage()
        .persistent()
        .get(&DataKey::Latest(symbol.clone()))
}

/// Records `id` as the newest market for `symbol`.
pub fn set_latest(env: &Env, symbol: &Symbol, id: u32) {
    let k = DataKey::Latest(symbol.clone());
    env.storage().persistent().set(&k, &id);
    bump(env, &k);
}

/// A vector of 11 zeros.
pub fn zeros(env: &Env) -> Vec<i128> {
    let mut v = Vec::new(env);
    for _ in 0..crate::math::N {
        v.push_back(0);
    }
    v
}
