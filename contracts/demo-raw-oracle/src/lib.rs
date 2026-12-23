//! # Raw forecast oracle (testnet demo only)
//!
//! **Do not lend against this.** It is the unguarded oracle of the
//! `npm run demo:attack:blend` twin pools: a thin SEP-40 adapter that passes Weekend
//! Bell's `lastprice` (the forecast at this instant, moved by any trade) straight
//! through, and serves one stablecoin at exactly $1 so a Blend v2 pool can price
//! its borrow side from the same oracle. Weekend Bell itself cannot be a Blend
//! oracle on its own because it has no price for the stablecoin.
//!
//! No caps, no band, no averaging, no admin: it is the "price from a thin market"
//! design the YieldBlox pool was drained through (February 2026), here so the demo
//! can show Blend's own code lending against a pushed price, next to a pool priced
//! by Weekend Guard that refuses.

#![no_std]

#[cfg(test)]
extern crate std;

use soroban_sdk::{contract, contractimpl, contracttype, vec, Address, Env, IntoVal, Symbol, Vec};

/// SEP-40 price record (same XDR shape as Weekend Bell's and Weekend Guard's).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

/// SEP-40 asset (same XDR shape).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

#[contracttype]
enum Key {
    Bell,
    Usd,
}

/// $1.0000000 at 7 decimals.
pub const ONE_USD: i128 = 10_000_000;

#[contract]
pub struct RawForecastOracle;

fn bell(env: &Env) -> Address {
    env.storage().instance().get(&Key::Bell).unwrap()
}

fn usd(env: &Env) -> Address {
    env.storage().instance().get(&Key::Usd).unwrap()
}

#[contractimpl]
impl RawForecastOracle {
    /// `bell`: the Weekend Bell contract (its stock tokens mapped with `map_asset`).
    /// `usd`: the stablecoin served at $1.
    pub fn __constructor(env: Env, bell: Address, usd: Address) {
        env.storage().instance().set(&Key::Bell, &bell);
        env.storage().instance().set(&Key::Usd, &usd);
        env.storage()
            .instance()
            .extend_ttl(17_280 * 14, 17_280 * 60);
    }

    /// SEP-40: `Other("USD")`.
    pub fn base(env: Env) -> Asset {
        Asset::Other(Symbol::new(&env, "USD"))
    }

    /// SEP-40: Weekend Bell's assets plus the stablecoin.
    pub fn assets(env: Env) -> Vec<Asset> {
        let mut out: Vec<Asset> =
            env.invoke_contract(&bell(&env), &Symbol::new(&env, "assets"), vec![&env]);
        out.push_back(Asset::Stellar(usd(&env)));
        out
    }

    /// SEP-40: 7 (Weekend Bell's).
    pub fn decimals(_env: Env) -> u32 {
        7
    }

    /// SEP-40: 1 second (Weekend Bell's marks are event-driven).
    pub fn resolution(_env: Env) -> u32 {
        1
    }

    /// SEP-40: the stablecoin at $1 stamped now; anything else is Weekend Bell's
    /// `lastprice`, unchanged.
    pub fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        if asset == Asset::Stellar(usd(&env)) {
            let timestamp = env.ledger().timestamp();
            return Some(PriceData {
                price: ONE_USD,
                timestamp,
            });
        }
        env.invoke_contract(
            &bell(&env),
            &Symbol::new(&env, "lastprice"),
            vec![&env, asset.into_val(&env)],
        )
    }

    /// SEP-40: the stablecoin at $1; anything else is Weekend Bell's `price`.
    pub fn price(env: Env, asset: Asset, timestamp: u64) -> Option<PriceData> {
        if asset == Asset::Stellar(usd(&env)) {
            return Some(PriceData {
                price: ONE_USD,
                timestamp,
            });
        }
        env.invoke_contract(
            &bell(&env),
            &Symbol::new(&env, "price"),
            vec![&env, asset.into_val(&env), timestamp.into_val(&env)],
        )
    }

    /// SEP-40: the stablecoin at $1 (one record); anything else is Weekend Bell's
    /// `prices`.
    pub fn prices(env: Env, asset: Asset, records: u32) -> Option<Vec<PriceData>> {
        if asset == Asset::Stellar(usd(&env)) {
            if records == 0 {
                return None;
            }
            let timestamp = env.ledger().timestamp();
            return Some(vec![
                &env,
                PriceData {
                    price: ONE_USD,
                    timestamp,
                },
            ]);
        }
        env.invoke_contract(
            &bell(&env),
            &Symbol::new(&env, "prices"),
            vec![&env, asset.into_val(&env), records.into_val(&env)],
        )
    }

    /// The Weekend Bell contract it reads.
    pub fn bell(env: Env) -> Address {
        bell(&env)
    }
}

#[cfg(test)]
mod test;
