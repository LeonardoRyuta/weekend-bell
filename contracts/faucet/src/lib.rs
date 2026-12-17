//! # wb_faucet
//!
//! Test-USDC faucet for the hosted Weekend Bell web app. It pays out from its own
//! token balance, so the web app needs no keys: the recipient signs `drip` with
//! their own wallet. Each address can drip once per 24 h; the cooldown lives in
//! temporary storage, which expires by itself.

#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, Env,
};

/// Default payout: 1,000 tokens at 7 decimals.
pub const DEFAULT_AMOUNT: i128 = 10_000_000_000;
/// Cooldown between drips to the same address.
pub const COOLDOWN_SECS: u64 = 86_400;
/// Ledgers to keep a cooldown entry alive: 2 days at 5 s per ledger, so it outlives
/// the 24 h cooldown even if ledgers close faster. The timestamp check is exact.
const COOLDOWN_LEDGERS: u32 = 2 * 17_280;
const DAY_LEDGERS: u32 = 17_280;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// The faucet holds no tokens.
    Empty = 1,
    /// This address already dripped in the last 24 h.
    TooSoon = 2,
    /// Amount must be positive.
    BadAmount = 3,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Admin,
    Token,
    Amount,
    /// Temporary: ledger time of the address's last drip.
    Last(Address),
}

/// Tokens were sent to `to`.
#[contractevent(topics = ["wbf", "drip"])]
pub struct Dripped {
    #[topic]
    pub to: Address,
    pub amount: i128,
}

/// The admin changed the payout.
#[contractevent(topics = ["wbf", "amount"])]
pub struct AmountSet {
    pub amount: i128,
}

/// The admin withdrew tokens.
#[contractevent(topics = ["wbf", "withdraw"])]
pub struct Withdrawn {
    #[topic]
    pub to: Address,
    pub amount: i128,
}

#[contract]
pub struct Faucet;

#[contractimpl]
impl Faucet {
    /// Sets the admin and the token (a SAC) the faucet hands out.
    pub fn __constructor(env: Env, admin: Address, token: Address) {
        let s = env.storage().instance();
        s.set(&DataKey::Admin, &admin);
        s.set(&DataKey::Token, &token);
        s.set(&DataKey::Amount, &DEFAULT_AMOUNT);
        bump(&env);
    }

    /// Sends the payout (or whatever is left, if less) to `to`, who must sign.
    /// Once per address per 24 h. Returns the amount sent.
    pub fn drip(env: Env, to: Address) -> Result<i128, Error> {
        to.require_auth();
        let now = env.ledger().timestamp();
        let key = DataKey::Last(to.clone());
        let tmp = env.storage().temporary();
        if let Some(last) = tmp.get::<_, u64>(&key) {
            if now < last.saturating_add(COOLDOWN_SECS) {
                return Err(Error::TooSoon);
            }
        }
        let client = token_client(&env);
        let balance = client.balance(&env.current_contract_address());
        if balance <= 0 {
            return Err(Error::Empty);
        }
        let amount = Self::amount(env.clone()).min(balance);
        tmp.set(&key, &now);
        tmp.extend_ttl(&key, COOLDOWN_LEDGERS, COOLDOWN_LEDGERS);
        client.transfer(&env.current_contract_address(), &to, &amount);
        bump(&env);
        Dripped { to, amount }.publish(&env);
        Ok(amount)
    }

    /// Admin only: sets the payout per drip.
    pub fn set_amount(env: Env, amount: i128) -> Result<(), Error> {
        admin(&env).require_auth();
        if amount <= 0 {
            return Err(Error::BadAmount);
        }
        env.storage().instance().set(&DataKey::Amount, &amount);
        bump(&env);
        AmountSet { amount }.publish(&env);
        Ok(())
    }

    /// Admin only: sends `amount` of the faucet's tokens to `to`.
    pub fn withdraw(env: Env, to: Address, amount: i128) -> Result<(), Error> {
        admin(&env).require_auth();
        if amount <= 0 {
            return Err(Error::BadAmount);
        }
        token_client(&env).transfer(&env.current_contract_address(), &to, &amount);
        bump(&env);
        Withdrawn { to, amount }.publish(&env);
        Ok(())
    }

    /// Current payout per drip.
    pub fn amount(env: Env) -> i128 {
        env.storage()
            .instance()
            .get(&DataKey::Amount)
            .unwrap_or(DEFAULT_AMOUNT)
    }

    /// Unix time from which `who` may drip again (0 if now).
    pub fn next_drip(env: Env, who: Address) -> u64 {
        env.storage()
            .temporary()
            .get::<_, u64>(&DataKey::Last(who))
            .map(|t| t.saturating_add(COOLDOWN_SECS))
            .filter(|&t| t > env.ledger().timestamp())
            .unwrap_or(0)
    }

    /// The admin address.
    pub fn admin(env: Env) -> Address {
        admin(&env)
    }

    /// The token handed out.
    pub fn token(env: Env) -> Address {
        env.storage().instance().get(&DataKey::Token).unwrap()
    }
}

fn admin(env: &Env) -> Address {
    env.storage().instance().get(&DataKey::Admin).unwrap()
}

fn token_client(env: &Env) -> token::TokenClient<'_> {
    token::TokenClient::new(env, &Faucet::token(env.clone()))
}

fn bump(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(14 * DAY_LEDGERS, 60 * DAY_LEDGERS);
}

#[cfg(test)]
mod test;
