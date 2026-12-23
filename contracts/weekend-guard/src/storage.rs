//! Storage layout. Instance: admin, verifier, weekend-mark oracle, config, asset
//! list. Persistent, per token: asset config, newest Pyth observation, newest
//! weekend snapshot, served-price history.

use soroban_sdk::{contracttype, Address, Env, Vec};

use crate::types::{
    AssetConfig, Closure, CocConfig, Config, Mode, Observation, PriceData, Snapshot,
};

const DAY_LEDGERS: u32 = 17_280;
const TTL_THRESHOLD: u32 = 14 * DAY_LEDGERS;
const TTL_EXTEND_TO: u32 = 60 * DAY_LEDGERS;

/// Records kept per asset for SEP-40 `price` / `prices`.
pub const HISTORY_LEN: u32 = 32;

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Admin,
    Verifier,
    MarkOracle,
    Config,
    Assets,
    Asset(Address),
    Pyth(Address),
    Mark(Address),
    History(Address),
    // v2 (absent on a v1 instance; defaults keep v1 behaviour)
    Mode,
    Closures,
    Fixed(Address),
    // v2.1 (absent on an instance upgraded from v2; `mark_twap` defaults to 300 s)
    MarkTwap,
    // v2.2 (absent unless the admin sets a cost-of-corruption check for the token)
    Coc(Address),
}

pub fn bump_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
}

fn iget<T: soroban_sdk::TryFromVal<Env, soroban_sdk::Val>>(env: &Env, k: &DataKey) -> T {
    env.storage().instance().get(k).unwrap()
}

fn pget<T: soroban_sdk::TryFromVal<Env, soroban_sdk::Val>>(env: &Env, k: &DataKey) -> Option<T> {
    env.storage().persistent().get(k)
}

fn pset<T: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(env: &Env, k: &DataKey, v: &T) {
    let p = env.storage().persistent();
    p.set(k, v);
    p.extend_ttl(k, TTL_THRESHOLD, TTL_EXTEND_TO);
}

pub fn admin(env: &Env) -> Address {
    iget(env, &DataKey::Admin)
}
pub fn set_admin(env: &Env, a: &Address) {
    env.storage().instance().set(&DataKey::Admin, a);
}
pub fn verifier(env: &Env) -> Address {
    iget(env, &DataKey::Verifier)
}
pub fn set_verifier(env: &Env, a: &Address) {
    env.storage().instance().set(&DataKey::Verifier, a);
}
pub fn mark_oracle(env: &Env) -> Address {
    iget(env, &DataKey::MarkOracle)
}
pub fn set_mark_oracle(env: &Env, a: &Address) {
    env.storage().instance().set(&DataKey::MarkOracle, a);
}
pub fn config(env: &Env) -> Config {
    iget(env, &DataKey::Config)
}
pub fn set_config(env: &Env, c: &Config) {
    env.storage().instance().set(&DataKey::Config, c);
}

pub fn assets(env: &Env) -> Vec<Address> {
    env.storage()
        .instance()
        .get(&DataKey::Assets)
        .unwrap_or(Vec::new(env))
}
pub fn set_assets(env: &Env, v: &Vec<Address>) {
    env.storage().instance().set(&DataKey::Assets, v);
}

pub fn asset(env: &Env, token: &Address) -> Option<AssetConfig> {
    pget(env, &DataKey::Asset(token.clone()))
}
pub fn set_asset(env: &Env, token: &Address, c: &AssetConfig) {
    pset(env, &DataKey::Asset(token.clone()), c);
}
pub fn remove_asset(env: &Env, token: &Address) {
    let p = env.storage().persistent();
    for k in [
        DataKey::Asset(token.clone()),
        DataKey::Pyth(token.clone()),
        DataKey::Mark(token.clone()),
        DataKey::History(token.clone()),
        DataKey::Fixed(token.clone()),
        DataKey::Coc(token.clone()),
    ] {
        p.remove(&k);
    }
}

pub fn pyth(env: &Env, token: &Address) -> Option<Observation> {
    pget(env, &DataKey::Pyth(token.clone()))
}
pub fn set_pyth(env: &Env, token: &Address, o: &Observation) {
    pset(env, &DataKey::Pyth(token.clone()), o);
}

pub fn mark(env: &Env, token: &Address) -> Option<Snapshot> {
    pget(env, &DataKey::Mark(token.clone()))
}
pub fn set_mark(env: &Env, token: &Address, s: &Snapshot) {
    pset(env, &DataKey::Mark(token.clone()), s);
}

/// Served-price history, oldest first.
pub fn history(env: &Env, token: &Address) -> Vec<PriceData> {
    pget(env, &DataKey::History(token.clone())).unwrap_or(Vec::new(env))
}
pub fn push_history(env: &Env, token: &Address, d: PriceData) {
    let mut h = history(env, token);
    // Keep timestamps strictly increasing: a same-second record replaces the last,
    // an older one (a late-submitted message) is not recorded.
    if let Some(last) = h.last() {
        if last.timestamp > d.timestamp {
            return;
        }
        if last.timestamp == d.timestamp {
            h.pop_back();
        }
    }
    h.push_back(d);
    while h.len() > HISTORY_LEN {
        h.pop_front();
    }
    pset(env, &DataKey::History(token.clone()), &h);
}

/// Extends the TTL of every persistent entry of `token`.
pub fn bump_asset(env: &Env, token: &Address) {
    let p = env.storage().persistent();
    for k in [
        DataKey::Asset(token.clone()),
        DataKey::Pyth(token.clone()),
        DataKey::Mark(token.clone()),
        DataKey::History(token.clone()),
        DataKey::Fixed(token.clone()),
        DataKey::Coc(token.clone()),
    ] {
        if p.has(&k) {
            p.extend_ttl(&k, TTL_THRESHOLD, TTL_EXTEND_TO);
        }
    }
}

/// `Mode::Strict` unless the admin chose `Hold`.
pub fn mode(env: &Env) -> Mode {
    env.storage()
        .instance()
        .get(&DataKey::Mode)
        .unwrap_or(Mode::Strict)
}
pub fn set_mode(env: &Env, m: &Mode) {
    env.storage().instance().set(&DataKey::Mode, m);
}

pub fn closures(env: &Env) -> Vec<Closure> {
    env.storage()
        .instance()
        .get(&DataKey::Closures)
        .unwrap_or(Vec::new(env))
}
pub fn set_closures(env: &Env, v: &Vec<Closure>) {
    env.storage().instance().set(&DataKey::Closures, v);
}

pub fn fixed(env: &Env, token: &Address) -> Option<i128> {
    pget(env, &DataKey::Fixed(token.clone()))
}
pub fn set_fixed(env: &Env, token: &Address, price: i128) {
    pset(env, &DataKey::Fixed(token.clone()), &price);
}

/// Seconds the weekend mark is time-averaged over (`DEFAULT_MARK_TWAP` when unset,
/// e.g. right after an upgrade from v2).
pub fn mark_twap(env: &Env) -> u64 {
    env.storage()
        .instance()
        .get(&DataKey::MarkTwap)
        .unwrap_or(crate::DEFAULT_MARK_TWAP)
}
pub fn set_mark_twap(env: &Env, secs: u64) {
    env.storage().instance().set(&DataKey::MarkTwap, &secs);
}

/// The token's cost-of-corruption check, if the admin set one.
pub fn coc(env: &Env, token: &Address) -> Option<CocConfig> {
    pget(env, &DataKey::Coc(token.clone()))
}
pub fn set_coc(env: &Env, token: &Address, c: &Option<CocConfig>) {
    match c {
        Some(c) => pset(env, &DataKey::Coc(token.clone()), c),
        None => env
            .storage()
            .persistent()
            .remove(&DataKey::Coc(token.clone())),
    }
}

pub fn init(env: &Env, admin: &Address, verifier: &Address, mark_oracle: &Address, c: &Config) {
    set_admin(env, admin);
    set_verifier(env, verifier);
    set_mark_oracle(env, mark_oracle);
    set_config(env, c);
}
