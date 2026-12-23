//! # Weekend Lender (demo)
//!
//! The smallest lending pool that shows what the Weekend Guard is for: users
//! deposit a stock token (wbTSLA) as collateral and borrow test USDC up to `ltv_bps`
//! of its value, where the value comes from any SEP-40 oracle's
//! `lastprice(Asset::Stellar(collateral))` (Blend's call). When the oracle returns
//! `None` (stale, or a weekend mark outside the guard's band), borrowing and
//! withdrawing against debt stop instead of using a bad price.
//!
//! Not a real lending protocol: no interest, no liquidations, one collateral and one
//! debt token. Fund it by transferring the debt token to the contract.

#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, vec, Address, Env,
    IntoVal, Symbol,
};

#[cfg(test)]
mod test;

/// SEP-40 price record.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

/// SEP-40 asset identifier.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// The oracle returned no price for the collateral.
    PriceUnavailable = 1,
    /// The debt would exceed `ltv_bps` of the collateral value.
    ExceedsLtv = 2,
    /// Amount must be positive.
    BadAmount = 3,
    /// Withdrawing more collateral than deposited, or repaying more than owed.
    TooMuch = 4,
}

/// A user's position, in token base units.
#[contracttype]
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct Position {
    pub collateral: i128,
    pub debt: i128,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Oracle,
    Collateral,
    Debt,
    Ltv,
    Pos(Address),
}

#[contractevent(topics = ["lender", "borrow"])]
pub struct Borrowed {
    #[topic]
    pub user: Address,
    pub amount: i128,
    /// Oracle price used (7 decimals).
    pub price: i128,
    pub debt: i128,
}

/// 10^7: both tokens and the oracle use 7 decimals.
const SCALE: i128 = 10_000_000;

#[contract]
pub struct WeekendLender;

#[contractimpl]
impl WeekendLender {
    pub fn __constructor(
        env: Env,
        oracle: Address,
        collateral: Address,
        debt: Address,
        ltv_bps: u32,
    ) {
        let s = env.storage().instance();
        s.set(&DataKey::Oracle, &oracle);
        s.set(&DataKey::Collateral, &collateral);
        s.set(&DataKey::Debt, &debt);
        s.set(&DataKey::Ltv, &ltv_bps.min(9_000));
        s.extend_ttl(17_280 * 14, 17_280 * 60);
    }

    /// Deposits `amount` of the collateral token.
    pub fn deposit(env: Env, user: Address, amount: i128) -> Result<Position, Error> {
        user.require_auth();
        if amount <= 0 {
            return Err(Error::BadAmount);
        }
        token::TokenClient::new(&env, &get(&env, DataKey::Collateral)).transfer(
            &user,
            env.current_contract_address(),
            &amount,
        );
        let mut p = Self::position(env.clone(), user.clone());
        p.collateral += amount;
        set_pos(&env, &user, &p);
        Ok(p)
    }

    /// Borrows `amount` of the debt token if the new debt stays within the LTV at the
    /// oracle's current price.
    pub fn borrow(env: Env, user: Address, amount: i128) -> Result<Position, Error> {
        user.require_auth();
        if amount <= 0 {
            return Err(Error::BadAmount);
        }
        let price = collateral_price(&env).ok_or(Error::PriceUnavailable)?;
        let mut p = Self::position(env.clone(), user.clone());
        p.debt += amount;
        if p.debt > limit(&env, p.collateral, price.price) {
            return Err(Error::ExceedsLtv);
        }
        set_pos(&env, &user, &p);
        token::TokenClient::new(&env, &get(&env, DataKey::Debt)).transfer(
            &env.current_contract_address(),
            &user,
            &amount,
        );
        Borrowed {
            user,
            amount,
            price: price.price,
            debt: p.debt,
        }
        .publish(&env);
        Ok(p)
    }

    /// Repays up to the outstanding debt.
    pub fn repay(env: Env, user: Address, amount: i128) -> Result<Position, Error> {
        user.require_auth();
        let mut p = Self::position(env.clone(), user.clone());
        if amount <= 0 {
            return Err(Error::BadAmount);
        }
        if amount > p.debt {
            return Err(Error::TooMuch);
        }
        token::TokenClient::new(&env, &get(&env, DataKey::Debt)).transfer(
            &user,
            env.current_contract_address(),
            &amount,
        );
        p.debt -= amount;
        set_pos(&env, &user, &p);
        Ok(p)
    }

    /// Withdraws collateral. With debt outstanding this needs a price and must keep
    /// the position within the LTV.
    pub fn withdraw(env: Env, user: Address, amount: i128) -> Result<Position, Error> {
        user.require_auth();
        let mut p = Self::position(env.clone(), user.clone());
        if amount <= 0 {
            return Err(Error::BadAmount);
        }
        if amount > p.collateral {
            return Err(Error::TooMuch);
        }
        p.collateral -= amount;
        if p.debt > 0 {
            let price = collateral_price(&env).ok_or(Error::PriceUnavailable)?;
            if p.debt > limit(&env, p.collateral, price.price) {
                return Err(Error::ExceedsLtv);
            }
        }
        set_pos(&env, &user, &p);
        token::TokenClient::new(&env, &get(&env, DataKey::Collateral)).transfer(
            &env.current_contract_address(),
            &user,
            &amount,
        );
        Ok(p)
    }

    pub fn position(env: Env, user: Address) -> Position {
        env.storage()
            .persistent()
            .get(&DataKey::Pos(user))
            .unwrap_or_default()
    }

    /// How much more `user` can borrow now, or `None` when the oracle has no price.
    pub fn available(env: Env, user: Address) -> Option<i128> {
        let price = collateral_price(&env)?;
        let p = Self::position(env.clone(), user);
        Some((limit(&env, p.collateral, price.price) - p.debt).max(0))
    }

    /// The oracle's current price for the collateral token.
    pub fn price(env: Env) -> Option<PriceData> {
        collateral_price(&env)
    }

    pub fn ltv_bps(env: Env) -> u32 {
        get(&env, DataKey::Ltv)
    }

    pub fn oracle(env: Env) -> Address {
        get(&env, DataKey::Oracle)
    }
}

fn get<T: soroban_sdk::TryFromVal<Env, soroban_sdk::Val>>(env: &Env, k: DataKey) -> T {
    env.storage().instance().get(&k).unwrap()
}

fn set_pos(env: &Env, user: &Address, p: &Position) {
    let k = DataKey::Pos(user.clone());
    env.storage().persistent().set(&k, p);
    env.storage()
        .persistent()
        .extend_ttl(&k, 17_280 * 14, 17_280 * 60);
    env.storage()
        .instance()
        .extend_ttl(17_280 * 14, 17_280 * 60);
}

fn limit(env: &Env, collateral: i128, price: i128) -> i128 {
    let ltv: u32 = get(env, DataKey::Ltv);
    collateral * price / SCALE * ltv as i128 / 10_000
}

/// `lastprice(Stellar(collateral))` on the oracle; `None` on any failure.
fn collateral_price(env: &Env) -> Option<PriceData> {
    let asset = Asset::Stellar(get(env, DataKey::Collateral));
    match env.try_invoke_contract::<Option<PriceData>, soroban_sdk::Error>(
        &get(env, DataKey::Oracle),
        &Symbol::new(env, "lastprice"),
        vec![env, asset.into_val(env)],
    ) {
        Ok(Ok(Some(p))) if p.price > 0 => Some(p),
        _ => None,
    }
}
