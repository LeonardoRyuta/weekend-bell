//! # Weekend Bell
//!
//! Fully paid prediction markets on where a US stock or ETF opens on Monday.
//!
//! Each market has 11 outcome buckets over the gap (in basis points) between the
//! Monday 09:30:00.000 ET open and a Friday reference price. The contract is the
//! market maker: a logarithmic market scoring rule (LMSR) with liquidity `b` quotes
//! every trade, and the funder deposits the LMSR's maximum loss up front, so every
//! winning share is always fully backed. Settlement takes a Pyth Pro signed message,
//! checks it with Pyth's on-chain verifier, and requires the exact timestamp,
//! channel, feed and regular session, so exactly one message can settle a market.
//!
//! Module map:
//! - [`math`]: fixed-point exp/ln/log-sum-exp and the LMSR cost function
//! - [`payload`]: parser for the verified Pyth payload
//! - [`oracle`]: the verifier call and the settlement checks
//! - [`storage`]: public types and persistent state
//! - [`events`], [`errors`]

#![no_std]

#[cfg(test)]
extern crate std;

pub mod errors;
pub mod events;
pub mod math;
pub mod oracle;
pub mod payload;
pub mod storage;

#[cfg(test)]
mod test;

use soroban_sdk::{contract, contractimpl, token, Address, Bytes, Env, Symbol, Vec};

pub use errors::Error;
use math::N;
pub use storage::{Asset, Market, Position, PriceData, Status};

/// Seconds after the later of the planned open and `close_ts` before an unsettled
/// market can be voided (72 h).
pub const VOID_AFTER: u64 = 259_200;
/// Highest allowed fee.
pub const MAX_FEE_BPS: u32 = 1_000;
/// Smallest allowed `b` (1 token).
pub const MIN_B: i128 = 10_000_000;
/// Largest allowed `b` (1e8 tokens). Keeps fixed-point error far below one base unit.
pub const MAX_B: i128 = 1_000_000_000_000_000;
/// Largest outstanding share count per bucket (1e11 tokens). Rules out overflow.
pub const MAX_SHARES: i128 = 1_000_000_000_000_000_000;
/// `winning` before settlement.
pub const UNSETTLED: u32 = 99;
/// Decimals of the collateral token and of `implied_open` / `lastprice`.
pub const DECIMALS: u32 = 7;
/// Scale of `odds`.
pub const ODDS_SCALE: i128 = 10_000_000;

type Arr = [i128; N as usize];

#[contract]
pub struct WeekendBell;

#[contractimpl]
impl WeekendBell {
    /// Sets the admin, the collateral token (SAC) and the Pyth Lazer verifier.
    pub fn __constructor(env: Env, admin: Address, token: Address, pyth: Address) {
        storage::init(&env, &admin, &token, &pyth);
        storage::bump_instance(&env);
    }

    /// Creates a market and pulls the funder's deposit, `ceil(b * ln(1 / min p))`.
    ///
    /// `ref_payload` is a signed Pyth message; it must verify and be the
    /// `fixed_rate@200ms`, regular-session message for `feed_id` at exactly
    /// `ref_ts_us`. Requires `ref_ts_us < open_ts_us` and `close_ts` in the future.
    /// `close_ts * 1e6 <= open_ts_us` is NOT required, so past weekends can be
    /// replayed with their archived open message (see INTERFACE.md).
    #[allow(clippy::too_many_arguments)]
    pub fn create_market(
        env: Env,
        funder: Address,
        symbol: Symbol,
        feed_id: u32,
        ref_payload: Bytes,
        ref_ts_us: u64,
        open_ts_us: u64,
        close_ts: u64,
        b: i128,
        fee_bps: u32,
        edges_bps: Vec<i32>,
        prior_bps: Vec<u32>,
    ) -> Result<u32, Error> {
        funder.require_auth();
        let now = env.ledger().timestamp();
        if ref_ts_us >= open_ts_us || close_ts <= now {
            return Err(Error::BadParams);
        }
        if !(MIN_B..=MAX_B).contains(&b) || fee_bps > MAX_FEE_BPS {
            return Err(Error::BadParams);
        }
        check_edges(&edges_bps)?;
        let min_prior = check_prior(&prior_bps)?;

        let obs =
            oracle::verified_price(&env, &storage::pyth(&env), &ref_payload, feed_id, ref_ts_us)?;
        if !(-18..=0).contains(&obs.exponent) {
            return Err(Error::BadPayload);
        }

        let deposit = math::max_loss(min_prior, b);
        token_client(&env).transfer(&funder, env.current_contract_address(), &deposit);

        let id = storage::next_id(&env);
        let m = Market {
            id,
            symbol: symbol.clone(),
            feed_id,
            funder: funder.clone(),
            ref_ts_us,
            ref_price: obs.price,
            exponent: obs.exponent,
            open_ts_us,
            close_ts,
            b,
            fee_bps,
            edges_bps,
            prior_bps,
            shares: storage::zeros(&env),
            collateral: deposit,
            fees: 0,
            deposit,
            status: Status::Open,
            open_price: 0,
            winning: UNSETTLED,
        };
        storage::set_market(&env, &m);
        storage::set_latest(&env, &symbol, id);
        storage::bump_instance(&env);
        events::Created {
            market_id: id,
            funder,
            symbol,
            feed_id,
            ref_price: obs.price,
            open_ts_us,
            close_ts,
            b,
            deposit,
        }
        .publish(&env);
        Ok(id)
    }

    /// Buys `shares` (11 non-negative amounts in token base units). Fails with
    /// `Slippage` if the total including the fee exceeds `max_cost`. Returns the
    /// total paid.
    pub fn buy(
        env: Env,
        user: Address,
        market_id: u32,
        shares: Vec<i128>,
        max_cost: i128,
    ) -> Result<i128, Error> {
        user.require_auth();
        let mut m = trading_market(&env, market_id)?;
        let delta = parse_delta(&shares)?;
        let (before, after) = add_shares(&m, &delta)?;
        let cost = math::buy_cost(&ln_prior(&m), &before, &after, m.b);
        let fee = fee_of(cost, m.fee_bps);
        let total = cost + fee;
        if total > max_cost {
            return Err(Error::Slippage);
        }
        token_client(&env).transfer(&user, env.current_contract_address(), &total);

        m.shares = to_vec(&env, &after);
        m.collateral += cost;
        m.fees += fee;
        check_solvent(&m, &after)?;

        let mut pos = storage::position(&env, market_id, &user);
        let old_net = pos.net_paid;
        pos.shares = to_vec(&env, &add(&to_arr(&pos.shares), &delta));
        pos.net_paid += cost;
        update_liability(&env, market_id, old_net, pos.net_paid);
        storage::set_position(&env, market_id, &user, &pos);
        storage::set_market(&env, &m);
        events::Bought {
            market_id,
            user,
            shares,
            cost,
            fee,
            total,
        }
        .publish(&env);
        Ok(total)
    }

    /// Sells `shares` back to the market maker. Fails with `Slippage` if the net
    /// proceeds after the fee are below `min_return`. Returns the net received.
    pub fn sell(
        env: Env,
        user: Address,
        market_id: u32,
        shares: Vec<i128>,
        min_return: i128,
    ) -> Result<i128, Error> {
        user.require_auth();
        let mut m = trading_market(&env, market_id)?;
        let delta = parse_delta(&shares)?;
        let mut pos = storage::position(&env, market_id, &user);
        let held = to_arr(&pos.shares);
        for i in 0..N as usize {
            if delta[i] > held[i] {
                return Err(Error::InsufficientPosition);
            }
        }
        let (before, after) = sub_shares(&m, &delta)?;
        let proceeds = math::sell_proceeds(&ln_prior(&m), &before, &after, m.b);
        let fee = fee_of(proceeds, m.fee_bps);
        let net = proceeds - fee;
        if net < min_return {
            return Err(Error::Slippage);
        }

        m.shares = to_vec(&env, &after);
        m.collateral -= proceeds;
        m.fees += fee;
        check_solvent(&m, &after)?;
        if net > 0 {
            token_client(&env).transfer(&env.current_contract_address(), &user, &net);
        }

        let old_net = pos.net_paid;
        pos.shares = to_vec(&env, &sub(&held, &delta));
        pos.net_paid -= proceeds;
        update_liability(&env, market_id, old_net, pos.net_paid);
        storage::set_position(&env, market_id, &user, &pos);
        storage::set_market(&env, &m);
        events::Sold {
            market_id,
            user,
            shares,
            proceeds,
            fee,
            net,
        }
        .publish(&env);
        Ok(net)
    }

    /// Settles the market with the signed Pyth message at exactly `open_ts_us`.
    /// Anyone can call it once ledger time is at least `close_ts`. Returns the
    /// winning bucket.
    pub fn settle(env: Env, market_id: u32, open_payload: Bytes) -> Result<u32, Error> {
        let mut m = storage::market(&env, market_id);
        if m.status != Status::Open {
            return Err(Error::AlreadySettled);
        }
        if env.ledger().timestamp() < m.close_ts {
            return Err(Error::TooEarly);
        }
        let obs = oracle::verified_price(
            &env,
            &storage::pyth(&env),
            &open_payload,
            m.feed_id,
            m.open_ts_us,
        )?;
        if obs.exponent != m.exponent {
            return Err(Error::BadPayload);
        }
        let gap = gap_bps(m.ref_price, obs.price);
        let winning = bucket_of(&m.edges_bps, gap);
        m.status = Status::Settled;
        m.open_price = obs.price;
        m.winning = winning;
        storage::set_market(&env, &m);
        events::Settled {
            market_id,
            open_price: obs.price,
            gap_bps: gap,
            winning,
        }
        .publish(&env);
        Ok(winning)
    }

    /// Pays the user's winning shares (1 base unit per share base unit, i.e. one
    /// token per whole share) and deletes the position.
    pub fn claim(env: Env, user: Address, market_id: u32) -> Result<i128, Error> {
        user.require_auth();
        let mut m = storage::market(&env, market_id);
        if m.status != Status::Settled {
            return Err(Error::NotSettled);
        }
        let pos = storage::position(&env, market_id, &user);
        let w = m.winning;
        let payout = pos.shares.get(w).unwrap_or(0);
        if payout <= 0 {
            return Err(Error::NothingToClaim);
        }
        m.shares.set(w, m.shares.get_unchecked(w) - payout);
        m.collateral -= payout;
        storage::remove_position(&env, market_id, &user);
        storage::set_market(&env, &m);
        token_client(&env).transfer(&env.current_contract_address(), &user, &payout);
        events::Claimed {
            market_id,
            user,
            payout,
        }
        .publish(&env);
        Ok(payout)
    }

    /// Voids an unsettled market. Anyone can call it from
    /// `max(open_ts_us / 1e6, close_ts) + VOID_AFTER`.
    pub fn void_market(env: Env, market_id: u32) -> Result<(), Error> {
        let mut m = storage::market(&env, market_id);
        if m.status != Status::Open {
            return Err(Error::AlreadySettled);
        }
        let start = (m.open_ts_us / 1_000_000).max(m.close_ts);
        if env.ledger().timestamp() < start + VOID_AFTER {
            return Err(Error::TooEarly);
        }
        m.status = Status::Voided;
        storage::set_market(&env, &m);
        events::Voided {
            market_id,
            collateral: m.collateral,
        }
        .publish(&env);
        Ok(())
    }

    /// After a void, returns the user's net amount paid (fees are not refunded),
    /// capped by the collateral left. Deletes the position.
    pub fn refund(env: Env, user: Address, market_id: u32) -> Result<i128, Error> {
        user.require_auth();
        let mut m = storage::market(&env, market_id);
        if m.status != Status::Voided {
            return Err(Error::NotVoided);
        }
        let pos = storage::position(&env, market_id, &user);
        if pos.net_paid <= 0 {
            return Err(Error::NothingToClaim);
        }
        let amount = pos.net_paid.min(m.collateral);
        update_liability(&env, market_id, pos.net_paid, 0);
        m.collateral -= amount;
        m.shares = to_vec(&env, &sub(&to_arr(&m.shares), &to_arr(&pos.shares)));
        storage::remove_position(&env, market_id, &user);
        storage::set_market(&env, &m);
        if amount > 0 {
            token_client(&env).transfer(&env.current_contract_address(), &user, &amount);
        }
        events::Refunded {
            market_id,
            user,
            amount,
        }
        .publish(&env);
        Ok(amount)
    }

    /// Sends the funder everything not owed to traders: after settlement,
    /// `collateral - s_winning + fees`; after a void, `fees + max(0, collateral -
    /// outstanding refunds)`. Anyone can trigger it; funds only go to the funder.
    /// Calling it again later returns 0 (or what has accrued since).
    pub fn withdraw_funder(env: Env, market_id: u32) -> Result<i128, Error> {
        let mut m = storage::market(&env, market_id);
        let free = match m.status {
            Status::Open => return Err(Error::NotSettled),
            Status::Settled => m.collateral - m.shares.get_unchecked(m.winning),
            Status::Voided => (m.collateral - storage::liability(&env, market_id)).max(0),
        };
        let amount = free + m.fees;
        m.collateral -= free;
        m.fees = 0;
        storage::set_market(&env, &m);
        if amount > 0 {
            token_client(&env).transfer(&env.current_contract_address(), &m.funder, &amount);
        }
        events::Withdrawn {
            market_id,
            funder: m.funder,
            amount,
        }
        .publish(&env);
        Ok(amount)
    }

    // ----- read-only -----

    /// The market record.
    pub fn get_market(env: Env, market_id: u32) -> Market {
        storage::market(&env, market_id)
    }

    /// Number of markets; ids run from 0 to `market_count() - 1`.
    pub fn market_count(env: Env) -> u32 {
        storage::count(&env)
    }

    /// Admin address set at deploy.
    pub fn admin(env: Env) -> Address {
        storage::admin(&env)
    }

    /// Current bucket probabilities scaled by 1e7 (rounded down, so the sum is at
    /// most 1e7 and at least 1e7 - 11).
    pub fn odds(env: Env, market_id: u32) -> Vec<i128> {
        let m = storage::market(&env, market_id);
        to_vec(&env, &odds_of(&m))
    }

    /// Total cost of buying `shares`, including the fee.
    pub fn quote_buy(env: Env, market_id: u32, shares: Vec<i128>) -> Result<i128, Error> {
        let m = storage::market(&env, market_id);
        let delta = parse_delta(&shares)?;
        let (before, after) = add_shares(&m, &delta)?;
        let cost = math::buy_cost(&ln_prior(&m), &before, &after, m.b);
        Ok(cost + fee_of(cost, m.fee_bps))
    }

    /// Net proceeds of selling `shares`, after the fee. Fails with
    /// `InsufficientPosition` if the market does not have that many outstanding.
    pub fn quote_sell(env: Env, market_id: u32, shares: Vec<i128>) -> Result<i128, Error> {
        let m = storage::market(&env, market_id);
        let delta = parse_delta(&shares)?;
        let (before, after) = sub_shares(&m, &delta)?;
        let proceeds = math::sell_proceeds(&ln_prior(&m), &before, &after, m.b);
        Ok(proceeds - fee_of(proceeds, m.fee_bps))
    }

    /// The user's shares per bucket (11 zeros if none).
    pub fn position(env: Env, market_id: u32, user: Address) -> Vec<i128> {
        storage::position(&env, market_id, &user).shares
    }

    /// Expected opening price with 7 decimals: `ref_price * (1 + sum odds_i * mid_i)`,
    /// where `mid_i` is the bucket midpoint in bps and the tails use `e0 - 100` and
    /// `e9 + 100`.
    pub fn implied_open(env: Env, market_id: u32) -> i128 {
        let m = storage::market(&env, market_id);
        implied_open_of(&m)
    }

    /// SEP-40: decimals of `lastprice` (7).
    pub fn decimals() -> u32 {
        DECIMALS
    }

    /// SEP-40 "weekend mark": for `Asset::Other(symbol)`, the implied open of the
    /// newest market for that symbol while it is still `Open`; otherwise `None`.
    pub fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        let Asset::Other(symbol) = asset else {
            return None;
        };
        let m = storage::market(&env, storage::latest(&env, &symbol)?);
        if m.status != Status::Open {
            return None;
        }
        Some(PriceData {
            price: implied_open_of(&m),
            timestamp: env.ledger().timestamp(),
        })
    }
}

// ----- helpers -----

fn token_client(env: &Env) -> token::TokenClient<'_> {
    token::TokenClient::new(env, &storage::token(env))
}

/// Loads a market that is still trading.
fn trading_market(env: &Env, id: u32) -> Result<Market, Error> {
    let m = storage::market(env, id);
    if m.status != Status::Open || env.ledger().timestamp() >= m.close_ts {
        return Err(Error::TradingClosed);
    }
    Ok(m)
}

/// 10 strictly increasing edges.
fn check_edges(edges: &Vec<i32>) -> Result<(), Error> {
    if edges.len() != N - 1 {
        return Err(Error::BadParams);
    }
    for i in 1..edges.len() {
        if edges.get_unchecked(i) <= edges.get_unchecked(i - 1) {
            return Err(Error::BadParams);
        }
    }
    Ok(())
}

/// 11 entries, each at least 1, summing to 10000. Returns the smallest.
fn check_prior(prior: &Vec<u32>) -> Result<u32, Error> {
    if prior.len() != N {
        return Err(Error::BadParams);
    }
    let mut sum: u32 = 0;
    let mut min = u32::MAX;
    for p in prior.iter() {
        if p == 0 || p > 10_000 {
            return Err(Error::BadParams);
        }
        sum += p;
        min = min.min(p);
    }
    if sum != 10_000 {
        return Err(Error::BadParams);
    }
    Ok(min)
}

/// Validates a trade vector: 11 entries in `0..=MAX_SHARES`, not all zero.
fn parse_delta(v: &Vec<i128>) -> Result<Arr, Error> {
    if v.len() != N {
        return Err(Error::BadParams);
    }
    let a = to_arr(v);
    if a.iter().any(|&d| !(0..=MAX_SHARES).contains(&d)) || a.iter().all(|&d| d == 0) {
        return Err(Error::BadParams);
    }
    Ok(a)
}

/// Outstanding shares before and after buying `delta`.
fn add_shares(m: &Market, delta: &Arr) -> Result<(Arr, Arr), Error> {
    let before = to_arr(&m.shares);
    let after = add(&before, delta);
    if after.iter().any(|&s| s > MAX_SHARES) {
        return Err(Error::BadParams);
    }
    Ok((before, after))
}

/// Outstanding shares before and after selling `delta`.
fn sub_shares(m: &Market, delta: &Arr) -> Result<(Arr, Arr), Error> {
    let before = to_arr(&m.shares);
    let after = sub(&before, delta);
    if after.iter().any(|&s| s < 0) {
        return Err(Error::InsufficientPosition);
    }
    Ok((before, after))
}

/// Pool collateral must cover the largest possible payout.
fn check_solvent(m: &Market, shares: &Arr) -> Result<(), Error> {
    if shares.iter().any(|&s| s > m.collateral) {
        return Err(Error::Insolvent);
    }
    Ok(())
}

/// Fee in base units, rounded up.
fn fee_of(amount: i128, fee_bps: u32) -> i128 {
    math::div_ceil(amount * fee_bps as i128, 10_000)
}

/// Keeps `Liability(id) = sum max(0, net_paid)` in step with one user's change.
fn update_liability(env: &Env, id: u32, old_net: i128, new_net: i128) {
    let delta = new_net.max(0) - old_net.max(0);
    if delta != 0 {
        storage::set_liability(env, id, storage::liability(env, id) + delta);
    }
}

/// `floor((open - ref) * 10000 / ref)` for `ref > 0`.
pub fn gap_bps(ref_price: i64, open_price: i64) -> i128 {
    ((open_price as i128 - ref_price as i128) * 10_000).div_euclid(ref_price as i128)
}

/// Bucket index: the number of edges `<= gap`.
pub fn bucket_of(edges: &Vec<i32>, gap: i128) -> u32 {
    edges.iter().filter(|&e| gap >= e as i128).count() as u32
}

fn ln_prior(m: &Market) -> Arr {
    let mut a = [0i128; N as usize];
    for (i, p) in m.prior_bps.iter().enumerate() {
        a[i] = math::ln_bps(p);
    }
    a
}

fn odds_of(m: &Market) -> Arr {
    let x = math::state(&ln_prior(m), &to_arr(&m.shares), m.b);
    math::prices(&x, ODDS_SCALE)
}

fn implied_open_of(m: &Market) -> i128 {
    let odds = odds_of(m);
    let e = &m.edges_bps;
    let last = (N - 2) as usize;
    let mut weighted: i128 = 0;
    for (i, p) in odds.iter().enumerate() {
        let mid = if i == 0 {
            e.get_unchecked(0) as i128 - 100
        } else if i > last {
            e.get_unchecked(last as u32) as i128 + 100
        } else {
            (e.get_unchecked(i as u32 - 1) as i128 + e.get_unchecked(i as u32) as i128) / 2
        };
        weighted += p * mid;
    }
    let p7 = to_decimals(m.ref_price, m.exponent);
    p7 + p7 * weighted / (ODDS_SCALE * 10_000)
}

/// Converts a Pyth mantissa/exponent to 7 decimals.
fn to_decimals(mantissa: i64, exponent: i32) -> i128 {
    let shift = DECIMALS as i32 + exponent;
    if shift >= 0 {
        mantissa as i128 * 10i128.pow(shift as u32)
    } else {
        mantissa as i128 / 10i128.pow((-shift) as u32)
    }
}

fn to_arr(v: &Vec<i128>) -> Arr {
    let mut a = [0i128; N as usize];
    for (i, x) in v.iter().take(N as usize).enumerate() {
        a[i] = x;
    }
    a
}

fn to_vec(env: &Env, a: &Arr) -> Vec<i128> {
    Vec::from_array(env, *a)
}

fn add(a: &Arr, b: &Arr) -> Arr {
    core::array::from_fn(|i| a[i] + b[i])
}

fn sub(a: &Arr, b: &Arr) -> Arr {
    core::array::from_fn(|i| a[i] - b[i])
}
