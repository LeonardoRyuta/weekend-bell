//! Public types and storage access.
//!
//! Instance storage holds the configuration (admin, token, Pyth verifier), the
//! market counter and the v3 lists of registered symbols and mapped tokens. Markets,
//! user positions, the symbol registry, the "latest market per symbol" index, the
//! void snapshot (frozen prices and reserved refunds), the v3 token -> symbol map and
//! the v3 mark history live in persistent storage. Every write extends the entry's TTL, and every
//! state-changing entrypoint extends the instance TTL.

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
    /// Price exponent of the reference (e.g. -5). `open_price` uses it too.
    pub exponent: i32,
    /// Timestamp (µs) the settlement message must carry exactly.
    pub open_ts_us: u64,
    /// Trading cutoff, unix seconds.
    pub close_ts: u64,
    /// LMSR liquidity parameter in token base units.
    pub b: i128,
    pub fee_bps: u32,
    /// 10 strictly increasing gap edges in bps, each within ±10000.
    pub edges_bps: Vec<i32>,
    /// 11 prior probabilities in bps, summing to 10000.
    pub prior_bps: Vec<u32>,
    /// Outstanding (unclaimed / unrefunded) shares per bucket, in token base units.
    pub shares: Vec<i128>,
    /// Pool collateral: deposit + net trade cost - payouts (excludes fees).
    pub collateral: i128,
    /// Fees accrued to the funder and not yet withdrawn.
    pub fees: i128,
    /// Funder deposit made at creation (the maximum possible market-maker loss).
    pub deposit: i128,
    pub status: Status,
    /// Verified opening price mantissa (in `exponent`), 0 until settled.
    pub open_price: i64,
    /// Winning bucket, 99 until settled.
    pub winning: u32,
    /// v2: demo replay of a past weekend (outcome public; never feeds `lastprice`).
    pub replay: bool,
    /// v2: minimum `publisherCount` the open message must carry.
    pub min_publishers: u32,
    /// v2: ledger time of creation (unix seconds).
    pub created_at: u64,
    /// v2: ledger time of the last trade, or `created_at` (unix seconds).
    pub last_trade_ts: u64,
    /// v3: timestamp (µs) of the Pyth message that settled the market: `open_ts_us`
    /// for `settle`, `open_ts_us + FALLBACK_DELAY_US` for `settle_late`; 0 until
    /// settled.
    pub settle_ts_us: u64,
}

/// SEP-40 price record.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

/// SEP-40 asset identifier. Weekend Bell answers for `Other(symbol)` and, after
/// `map_asset`, for `Stellar(token)`.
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
    /// A user's shares per bucket.
    Position(u32, Address),
    /// Symbol -> Pyth feed id registry (admin-managed).
    Feed(Symbol),
    /// Newest live (non-replay) market id for a symbol.
    Latest(Symbol),
    /// Prices (1e18) frozen when a market is voided.
    VoidPrices(u32),
    /// Collateral still reserved for refunds of a voided market.
    Reserved(u32),
    /// v3: token address -> symbol, for SEP-40 `Asset::Stellar`.
    AssetMap(Address),
    /// v3: the last `MARK_HISTORY` weekend marks of a symbol, oldest first.
    History(Symbol),
    /// v3: every symbol ever registered with `set_feed`, in order (instance).
    Symbols,
    /// v3: every token ever mapped with `map_asset`, in order (instance).
    Tokens,
}

/// v3: number of mark history points kept per symbol.
pub const MARK_HISTORY: u32 = 32;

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

/// Admin set at deploy. Creates markets, registers symbols, sets the verifier.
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

/// Replaces the Pyth Lazer verifier contract.
pub fn set_pyth(env: &Env, pyth: &Address) {
    env.storage().instance().set(&DataKey::Pyth, pyth);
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

fn set_persistent<V: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(env: &Env, k: &DataKey, v: &V) {
    let p = env.storage().persistent();
    p.set(k, v);
    p.extend_ttl(k, TTL_THRESHOLD, TTL_EXTEND_TO);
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
    set_persistent(env, &DataKey::Market(m.id), m);
}

/// Returns the user's shares, or `n` zeros.
pub fn position(env: &Env, id: u32, user: &Address, n: u32) -> Vec<i128> {
    env.storage()
        .persistent()
        .get(&DataKey::Position(id, user.clone()))
        .unwrap_or_else(|| zeros(env, n))
}

/// Saves a position (extending its TTL), or deletes it when it is all zeros.
pub fn set_position(env: &Env, id: u32, user: &Address, shares: &Vec<i128>) {
    if shares.iter().all(|s| s == 0) {
        remove_position(env, id, user);
    } else {
        set_persistent(env, &DataKey::Position(id, user.clone()), shares);
    }
}

/// Deletes a position (after claim or refund).
pub fn remove_position(env: &Env, id: u32, user: &Address) {
    env.storage()
        .persistent()
        .remove(&DataKey::Position(id, user.clone()));
}

/// Registered Pyth feed id for `symbol`.
pub fn feed(env: &Env, symbol: &Symbol) -> Option<u32> {
    env.storage()
        .persistent()
        .get(&DataKey::Feed(symbol.clone()))
}

/// Registers `symbol -> feed_id` and lists the symbol (once).
pub fn set_feed(env: &Env, symbol: &Symbol, feed_id: u32) {
    set_persistent(env, &DataKey::Feed(symbol.clone()), &feed_id);
    push_unique(env, &DataKey::Symbols, symbol);
}

fn push_unique<T>(env: &Env, k: &DataKey, item: &T)
where
    T: soroban_sdk::IntoVal<Env, soroban_sdk::Val>
        + soroban_sdk::TryFromVal<Env, soroban_sdk::Val>
        + Clone
        + PartialEq,
{
    let s = env.storage().instance();
    let mut list: Vec<T> = s.get(k).unwrap_or_else(|| Vec::new(env));
    if !list.contains(item) {
        list.push_back(item.clone());
        s.set(k, &list);
    }
}

/// v3: registered symbols, in registration order.
pub fn symbols(env: &Env) -> Vec<Symbol> {
    env.storage()
        .instance()
        .get(&DataKey::Symbols)
        .unwrap_or_else(|| Vec::new(env))
}

/// v3: mapped tokens, in mapping order.
pub fn tokens(env: &Env) -> Vec<Address> {
    env.storage()
        .instance()
        .get(&DataKey::Tokens)
        .unwrap_or_else(|| Vec::new(env))
}

/// v3: maps `token -> symbol` and lists the token (once).
pub fn set_asset(env: &Env, token: &Address, symbol: &Symbol) {
    set_persistent(env, &DataKey::AssetMap(token.clone()), symbol);
    push_unique(env, &DataKey::Tokens, token);
}

/// v3: symbol a token is mapped to.
pub fn asset_symbol(env: &Env, token: &Address) -> Option<Symbol> {
    env.storage()
        .persistent()
        .get(&DataKey::AssetMap(token.clone()))
}

/// v3: mark history of `symbol`, oldest first (empty if none).
pub fn history(env: &Env, symbol: &Symbol) -> Vec<PriceData> {
    env.storage()
        .persistent()
        .get(&DataKey::History(symbol.clone()))
        .unwrap_or_else(|| Vec::new(env))
}

/// v3: appends a mark, dropping the oldest beyond `MARK_HISTORY`.
pub fn push_mark(env: &Env, symbol: &Symbol, point: PriceData) {
    let mut h = history(env, symbol);
    h.push_back(point);
    while h.len() > MARK_HISTORY {
        h.pop_front();
    }
    set_persistent(env, &DataKey::History(symbol.clone()), &h);
}

/// Newest live market id created for `symbol`.
pub fn latest(env: &Env, symbol: &Symbol) -> Option<u32> {
    env.storage()
        .persistent()
        .get(&DataKey::Latest(symbol.clone()))
}

/// Records `id` as the newest live market for `symbol`.
pub fn set_latest(env: &Env, symbol: &Symbol, id: u32) {
    set_persistent(env, &DataKey::Latest(symbol.clone()), &id);
}

/// Prices (1e18) frozen at void time.
pub fn void_prices(env: &Env, id: u32) -> Vec<i128> {
    env.storage()
        .persistent()
        .get(&DataKey::VoidPrices(id))
        .unwrap_or_else(|| Vec::new(env))
}

/// Stores the frozen void prices.
pub fn set_void_prices(env: &Env, id: u32, p: &Vec<i128>) {
    set_persistent(env, &DataKey::VoidPrices(id), p);
}

/// Collateral still reserved for refunds of a voided market.
pub fn reserved(env: &Env, id: u32) -> i128 {
    env.storage()
        .persistent()
        .get(&DataKey::Reserved(id))
        .unwrap_or(0)
}

/// Saves the reserved refund amount.
pub fn set_reserved(env: &Env, id: u32, v: i128) {
    set_persistent(env, &DataKey::Reserved(id), &v);
}

/// A vector of `n` zeros.
pub fn zeros(env: &Env, n: u32) -> Vec<i128> {
    let mut v = Vec::new(env);
    for _ in 0..n {
        v.push_back(0);
    }
    v
}
