//! # Weekend Bell
//!
//! Fully paid prediction markets on where a US stock or ETF opens on Monday.
//!
//! Each market has 2 to 16 outcome buckets (11 by default) over the gap (in basis
//! points) between the Monday 09:30:00.000 ET open and a Friday reference price. The contract is the
//! market maker: a logarithmic market scoring rule (LMSR) with liquidity `b` quotes
//! every trade, and the funder deposits the LMSR's maximum loss up front, so every
//! winning share is always fully backed. Settlement takes a Pyth Pro signed message,
//! checks it with Pyth's on-chain verifier, and requires the exact timestamp,
//! channel, feed and regular session, and (v3) a fresh `feedUpdateTimestamp`, so
//! exactly one message can settle a market. If that message is provably stale, the
//! one fixed fallback message five minutes later settles it instead (`settle_late`).
//! If no valid message ever arrives, the market is voided and every position is
//! refunded at the odds frozen at void time.
//!
//! The contract is also a SEP-40 price feed (`base`, `assets`, `decimals`,
//! `resolution`, `price`, `prices`, `lastprice`) for each symbol's weekend mark.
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

use soroban_sdk::{contract, contractimpl, contracttype, token, Address, Bytes, Env, Symbol, Vec};

pub use errors::Error;
use math::{Arr, MAX_N, MIN_N, SCALE};
pub use oracle::{FALLBACK_DELAY_US, FRESH_TOL_US};
pub use storage::{Asset, Market, PriceData, Status, MARK_HISTORY};

/// Seconds after the later of the planned open and `close_ts` before an unsettled
/// market can be voided (72 h).
pub const VOID_AFTER: u64 = 259_200;
/// Highest allowed fee.
pub const MAX_FEE_BPS: u32 = 1_000;
/// Smallest allowed `b` (1 token).
pub const MIN_B: i128 = 10_000_000;
/// Smallest `b` for a market to feed `lastprice` (10 tokens).
pub const LASTPRICE_MIN_B: i128 = 100_000_000;
/// Largest allowed `b` (1e8 tokens). Keeps fixed-point error far below one base unit.
pub const MAX_B: i128 = 1_000_000_000_000_000;
/// Largest outstanding share count per bucket (1e11 tokens). Rules out overflow.
pub const MAX_SHARES: i128 = 1_000_000_000_000_000_000;
/// Bucket edges must lie within ±this many bps.
pub const MAX_EDGE_BPS: i32 = 10_000;
/// `close_ts` may be at most this far in the future (30 days).
pub const MAX_CLOSE_AHEAD: u64 = 30 * 86_400;
/// `open_ts_us` may be at most this long after `close_ts` (7 days).
pub const MAX_OPEN_AFTER_CLOSE: u64 = 7 * 86_400;
/// `open_ts_us - ref_ts_us` may be at most this (4 days, in µs).
pub const MAX_REF_TO_OPEN_US: u64 = 4 * 86_400 * 1_000_000;
/// Pyth `fixed_rate@200ms` grid; both timestamps must lie on it.
pub const GRID_US: u64 = 200_000;
/// Default `min_publishers` when `None` is passed.
pub const DEFAULT_MIN_PUBLISHERS: u32 = 3;
/// `winning` before settlement.
pub const UNSETTLED: u32 = 99;
/// Decimals of the collateral token and of `implied_open` / `lastprice`.
pub const DECIMALS: u32 = 7;
/// Scale of `odds`.
pub const ODDS_SCALE: i128 = 10_000_000;
/// v3: SEP-40 `resolution()`: marks are event-driven, timestamps exact seconds.
pub const RESOLUTION: u32 = 1;

/// v3: result of `mark_cost`: the cheapest single trade that moves the weekend
/// mark by the requested number of bps.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MarkCost {
    /// Bucket bought: the top bucket for an upward move, bucket 0 for a downward one.
    pub bucket: u32,
    /// Shares of `bucket` to buy, in token base units.
    pub shares: i128,
    /// Total price of the trade including the fee, in token base units.
    pub cost: i128,
    /// `implied_open` now (7 decimals).
    pub mark_before: i128,
    /// `implied_open` after the trade (7 decimals).
    pub mark_after: i128,
}

#[contract]
pub struct WeekendBell;

#[contractimpl]
impl WeekendBell {
    /// Sets the admin, the collateral token (SAC) and the Pyth Lazer verifier.
    pub fn __constructor(env: Env, admin: Address, token: Address, pyth: Address) {
        storage::init(&env, &admin, &token, &pyth);
        storage::bump_instance(&env);
    }

    // ----- admin -----

    /// Admin only: registers `symbol -> feed_id`. `create_market` requires it.
    pub fn set_feed(env: Env, symbol: Symbol, feed_id: u32) {
        storage::admin(&env).require_auth();
        storage::set_feed(&env, &symbol, feed_id);
        storage::bump_instance(&env);
        events::FeedSet { symbol, feed_id }.publish(&env);
    }

    /// Admin only: replaces the Pyth Lazer verifier (e.g. after a Pyth upgrade).
    pub fn set_verifier(env: Env, pyth: Address) {
        storage::admin(&env).require_auth();
        let old = storage::pyth(&env);
        storage::set_pyth(&env, &pyth);
        storage::bump_instance(&env);
        events::VerifierSet { old, new: pyth }.publish(&env);
    }

    /// v3, admin only: maps a token (e.g. a tokenized-stock SAC) to a registered
    /// symbol, so SEP-40 calls with `Asset::Stellar(token)` read that symbol's
    /// weekend mark (as Blend does). Remapping overwrites. `UnknownSymbol` if the
    /// symbol has no feed.
    pub fn map_asset(env: Env, token: Address, symbol: Symbol) -> Result<(), Error> {
        storage::admin(&env).require_auth();
        if storage::feed(&env, &symbol).is_none() {
            return Err(Error::UnknownSymbol);
        }
        storage::set_asset(&env, &token, &symbol);
        storage::bump_instance(&env);
        events::AssetMapped { token, symbol }.publish(&env);
        Ok(())
    }

    // ----- lifecycle -----

    /// Creates a market and pulls the funder's deposit, `ceil(b * ln(1 / min p)) + 1`.
    /// Needs the admin's and the funder's auth (they may be the same address).
    ///
    /// `ref_payload` is a signed Pyth message; it must verify and be the
    /// `fixed_rate@200ms`, regular-session message for `feed_id` at exactly
    /// `ref_ts_us`, and `feed_id` must be registered for `symbol`.
    ///
    /// Time rules (all violations give `BadParams`): both timestamps on the 200 ms
    /// grid; `ref_ts_us < open_ts_us <= ref_ts_us + 4 days`; `now < close_ts <= now +
    /// 30 days`; `open_ts_us <= close_ts + 7 days`. Unless `replay`, also `close_ts *
    /// 1e6 <= open_ts_us`, so trading stops before the outcome exists. A `replay`
    /// market (a demo of a past weekend) never feeds `lastprice`.
    ///
    /// `min_publishers` (default 3) is the `publisherCount` the open message needs.
    ///
    /// v3: `edges_bps` may hold 1 to 15 edges (2 to 16 buckets) and `prior_bps`
    /// one entry per bucket; trade vectors then have that many entries.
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
        replay: bool,
        min_publishers: Option<u32>,
    ) -> Result<u32, Error> {
        let admin = storage::admin(&env);
        admin.require_auth();
        if funder != admin {
            funder.require_auth();
        }
        let now = env.ledger().timestamp();
        check_times(now, ref_ts_us, open_ts_us, close_ts, replay)?;
        if !(MIN_B..=MAX_B).contains(&b) || fee_bps > MAX_FEE_BPS {
            return Err(Error::BadParams);
        }
        check_edges(&edges_bps)?;
        let min_prior = check_prior(&prior_bps, edges_bps.len() + 1)?;
        if storage::feed(&env, &symbol) != Some(feed_id) {
            return Err(Error::UnknownSymbol);
        }

        let obs = oracle::verified_price(
            &env,
            &storage::pyth(&env),
            &ref_payload,
            feed_id,
            ref_ts_us,
            0,
        )?;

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
            shares: storage::zeros(&env, edges_bps.len() + 1),
            edges_bps,
            prior_bps,
            collateral: deposit,
            fees: 0,
            deposit,
            status: Status::Open,
            open_price: 0,
            winning: UNSETTLED,
            replay,
            min_publishers: min_publishers.unwrap_or(DEFAULT_MIN_PUBLISHERS),
            created_at: now,
            last_trade_ts: now,
            settle_ts_us: 0,
        };
        storage::set_market(&env, &m);
        if !replay && b >= LASTPRICE_MIN_B {
            storage::set_latest(&env, &symbol, id);
            record_mark(&env, &m, implied_open_of(&m), now);
        }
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
            replay,
        }
        .publish(&env);
        Ok(id)
    }

    /// Buys `shares` (one non-negative amount per bucket, in token base units). Any
    /// mix of buckets is allowed, so a "span" (e.g. every bucket above 0 bps) is a
    /// single call. Fails with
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
        let n = n_of(&m) as usize;
        let delta = parse_delta(&shares, n)?;
        let (before, after) = add_shares(&m, &delta)?;
        let cost = math::buy_cost(&ln_prior(&m)[..n], &before[..n], &after[..n], m.b);
        let fee = fee_of(cost, m.fee_bps);
        let total = cost + fee;
        if total > max_cost {
            return Err(Error::Slippage);
        }
        token_client(&env).transfer(&user, env.current_contract_address(), &total);

        m.shares = to_vec(&env, &after, n as u32);
        m.collateral += cost;
        m.fees += fee;
        m.last_trade_ts = env.ledger().timestamp();
        check_solvent(&m, &after)?;

        let n = n_of(&m);
        let pos = storage::position(&env, market_id, &user, n);
        storage::set_position(
            &env,
            market_id,
            &user,
            &to_vec(&env, &add(&to_arr(&pos), &delta), n),
        );
        storage::set_market(&env, &m);
        if feeds_mark(&env, &m) {
            record_mark(&env, &m, implied_open_of(&m), m.last_trade_ts);
        }
        storage::bump_instance(&env);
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
        let n = n_of(&m) as usize;
        let delta = parse_delta(&shares, n)?;
        let held = to_arr(&storage::position(&env, market_id, &user, n as u32));
        if (0..n).any(|i| delta[i] > held[i]) {
            return Err(Error::InsufficientPosition);
        }
        let (before, after) = sub_shares(&m, &delta)?;
        let proceeds = math::sell_proceeds(&ln_prior(&m)[..n], &before[..n], &after[..n], m.b);
        let fee = fee_of(proceeds, m.fee_bps);
        let net = proceeds - fee;
        if net < min_return {
            return Err(Error::Slippage);
        }

        m.shares = to_vec(&env, &after, n as u32);
        m.collateral -= proceeds;
        m.fees += fee;
        m.last_trade_ts = env.ledger().timestamp();
        check_solvent(&m, &after)?;
        if net > 0 {
            token_client(&env).transfer(&env.current_contract_address(), &user, &net);
        }

        storage::set_position(
            &env,
            market_id,
            &user,
            &to_vec(&env, &sub(&held, &delta), n as u32),
        );
        storage::set_market(&env, &m);
        if feeds_mark(&env, &m) {
            record_mark(&env, &m, implied_open_of(&m), m.last_trade_ts);
        }
        storage::bump_instance(&env);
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
    /// Anyone can call it once ledger time is at least `close_ts`. v3: the message's
    /// `feedUpdateTimestamp` must be present and at most `FRESH_TOL_US` (1 s) before
    /// the open, else `StaleOpen` (use `settle_late`). If the open's exponent differs
    /// from the reference's, both prices are compared in a common scale and
    /// `open_price` is stored in the reference's exponent. Returns the winning bucket.
    pub fn settle(env: Env, market_id: u32, open_payload: Bytes) -> Result<u32, Error> {
        let m = settleable_market(&env, market_id)?;
        let obs = oracle::verified_price(
            &env,
            &storage::pyth(&env),
            &open_payload,
            m.feed_id,
            m.open_ts_us,
            m.min_publishers,
        )?;
        if !oracle::is_fresh(obs.feed_update_us, m.open_ts_us) {
            return Err(Error::StaleOpen);
        }
        let ts = m.open_ts_us;
        finish_settle(&env, m, obs, ts, false)
    }

    /// v3: settles a market whose open message is provably stale, with the one
    /// message at exactly `open_ts_us + FALLBACK_DELAY_US` (5 minutes later).
    ///
    /// `stale_open_payload` must be the signed message at exactly `open_ts_us`
    /// (channel, feed and regular session as for `settle`) whose
    /// `feedUpdateTimestamp` is present and more than `FRESH_TOL_US` before the
    /// open, else `NotStale`. A message without `feedUpdateTimestamp` does not prove
    /// staleness: the settler chooses which properties to request, so accepting it
    /// would let them pick between two prices. `fallback_payload` must pass every
    /// `settle` check at `open_ts_us + FALLBACK_DELAY_US` and be fresh, else
    /// `StaleFallback`. If neither path works the market voids after 72 h.
    pub fn settle_late(
        env: Env,
        market_id: u32,
        stale_open_payload: Bytes,
        fallback_payload: Bytes,
    ) -> Result<u32, Error> {
        let m = settleable_market(&env, market_id)?;
        let pyth = storage::pyth(&env);
        let proof =
            oracle::verified_feed(&env, &pyth, &stale_open_payload, m.feed_id, m.open_ts_us)?;
        match proof.feed_update_us {
            Some(t) if !oracle::is_fresh(Some(t), m.open_ts_us) => {}
            _ => return Err(Error::NotStale),
        }
        let ts = m.open_ts_us.saturating_add(FALLBACK_DELAY_US);
        let obs = oracle::verified_price(
            &env,
            &pyth,
            &fallback_payload,
            m.feed_id,
            ts,
            m.min_publishers,
        )?;
        if !oracle::is_fresh(obs.feed_update_us, ts) {
            return Err(Error::StaleFallback);
        }
        finish_settle(&env, m, obs, ts, true)
    }

    /// Pays the user's winning shares (1 base unit per share base unit, i.e. one
    /// token per whole share) and deletes the position.
    pub fn claim(env: Env, user: Address, market_id: u32) -> Result<i128, Error> {
        user.require_auth();
        let mut m = storage::market(&env, market_id);
        if m.status != Status::Settled {
            return Err(Error::NotSettled);
        }
        let pos = storage::position(&env, market_id, &user, n_of(&m));
        let w = m.winning;
        let payout = pos.get(w).unwrap_or(0);
        if payout <= 0 {
            return Err(Error::NothingToClaim);
        }
        m.shares.set(w, m.shares.get_unchecked(w) - payout);
        m.collateral -= payout;
        storage::remove_position(&env, market_id, &user);
        storage::set_market(&env, &m);
        storage::bump_instance(&env);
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
    /// `max(open_ts_us / 1e6, close_ts) + VOID_AFTER`. Freezes the current prices
    /// `p_i` and reserves `ceil(sum_i s_i * p_i)` for refunds.
    pub fn void_market(env: Env, market_id: u32) -> Result<(), Error> {
        let mut m = storage::market(&env, market_id);
        if m.status != Status::Open {
            return Err(Error::AlreadySettled);
        }
        let start = (m.open_ts_us / 1_000_000).max(m.close_ts);
        if env.ledger().timestamp() < start.saturating_add(VOID_AFTER) {
            return Err(Error::TooEarly);
        }
        let n = n_of(&m) as usize;
        let shares = to_arr(&m.shares);
        let p = math::prices(
            &math::state(&ln_prior(&m)[..n], &shares[..n], m.b)[..n],
            SCALE,
        );
        let mut value: i128 = 0;
        for i in 0..n {
            value += shares[i] * p[i];
        }
        // sum_i s_i p_i <= max_i s_i <= collateral up to rounding; clamp to be safe.
        let reserved = math::div_ceil(value, SCALE).min(m.collateral);
        let prices = to_vec(&env, &p, n as u32);
        storage::set_void_prices(&env, market_id, &prices);
        storage::set_reserved(&env, market_id, reserved);
        m.status = Status::Voided;
        storage::set_market(&env, &m);
        storage::bump_instance(&env);
        events::Voided {
            market_id,
            collateral: m.collateral,
            reserved,
            prices,
        }
        .publish(&env);
        Ok(())
    }

    /// After a void, pays `floor(sum_i pos_i * p_i)` at the frozen prices and
    /// deletes the position. Linear in shares, so splitting a strategy across
    /// addresses gains nothing, and the order of refunds does not matter.
    pub fn refund(env: Env, user: Address, market_id: u32) -> Result<i128, Error> {
        user.require_auth();
        let mut m = storage::market(&env, market_id);
        if m.status != Status::Voided {
            return Err(Error::NotVoided);
        }
        let n = n_of(&m);
        let pos = to_arr(&storage::position(&env, market_id, &user, n));
        if pos.iter().all(|&s| s == 0) {
            return Err(Error::NothingToClaim);
        }
        let p = to_arr(&storage::void_prices(&env, market_id));
        let mut value: i128 = 0;
        for i in 0..n as usize {
            value += pos[i] * p[i];
        }
        let reserved = storage::reserved(&env, market_id);
        let amount = (value / SCALE).min(reserved);
        m.collateral -= amount;
        let left = sub(&to_arr(&m.shares), &pos);
        m.shares = to_vec(&env, &left, n);
        // Once every position is refunded, release the rounding dust to the funder.
        let still_reserved = if left.iter().all(|&s| s == 0) {
            0
        } else {
            reserved - amount
        };
        storage::set_reserved(&env, market_id, still_reserved);
        storage::remove_position(&env, market_id, &user);
        storage::set_market(&env, &m);
        storage::bump_instance(&env);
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
    /// `collateral - s_winning + fees`; after a void, `collateral - reserved + fees`.
    /// Anyone can trigger it; funds only go to the funder. Calling it again later
    /// returns 0 (or what has accrued since).
    pub fn withdraw_funder(env: Env, market_id: u32) -> Result<i128, Error> {
        let mut m = storage::market(&env, market_id);
        let free = match m.status {
            Status::Open => return Err(Error::NotSettled),
            Status::Settled => m.collateral - m.shares.get_unchecked(m.winning),
            Status::Voided => (m.collateral - storage::reserved(&env, market_id)).max(0),
        };
        let amount = free + m.fees;
        m.collateral -= free;
        m.fees = 0;
        storage::set_market(&env, &m);
        storage::bump_instance(&env);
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

    /// Current Pyth verifier contract.
    pub fn verifier(env: Env) -> Address {
        storage::pyth(&env)
    }

    /// Registered feed id for `symbol`, if any.
    pub fn feed_of(env: Env, symbol: Symbol) -> Option<u32> {
        storage::feed(&env, &symbol)
    }

    /// Current bucket probabilities scaled by 1e7 (rounded down, so the sum is at
    /// most 1e7 and at least 1e7 - n).
    pub fn odds(env: Env, market_id: u32) -> Vec<i128> {
        let m = storage::market(&env, market_id);
        to_vec(&env, &odds_of(&m), n_of(&m))
    }

    /// Total cost of buying `shares`, including the fee.
    pub fn quote_buy(env: Env, market_id: u32, shares: Vec<i128>) -> Result<i128, Error> {
        let m = storage::market(&env, market_id);
        let n = n_of(&m) as usize;
        let delta = parse_delta(&shares, n)?;
        let (before, after) = add_shares(&m, &delta)?;
        let cost = math::buy_cost(&ln_prior(&m)[..n], &before[..n], &after[..n], m.b);
        Ok(cost + fee_of(cost, m.fee_bps))
    }

    /// Net proceeds of selling `shares`, after the fee. Fails with
    /// `InsufficientPosition` if the market does not have that many outstanding.
    pub fn quote_sell(env: Env, market_id: u32, shares: Vec<i128>) -> Result<i128, Error> {
        let m = storage::market(&env, market_id);
        let n = n_of(&m) as usize;
        let delta = parse_delta(&shares, n)?;
        let (before, after) = sub_shares(&m, &delta)?;
        let proceeds = math::sell_proceeds(&ln_prior(&m)[..n], &before[..n], &after[..n], m.b);
        Ok(proceeds - fee_of(proceeds, m.fee_bps))
    }

    /// The user's shares per bucket (zeros if none). `NotFound` for unknown markets.
    pub fn position(env: Env, market_id: u32, user: Address) -> Vec<i128> {
        let m = storage::market(&env, market_id);
        storage::position(&env, market_id, &user, n_of(&m))
    }

    /// Expected opening price with 7 decimals: `ref_price * (1 + sum odds_i * mid_i)`,
    /// where `mid_i` is the bucket midpoint in bps and the tails use `e0 - 100` and
    /// `e9 + 100`. Never negative.
    pub fn implied_open(env: Env, market_id: u32) -> i128 {
        let m = storage::market(&env, market_id);
        implied_open_of(&m)
    }

    /// v3: the cheapest single trade that moves `implied_open` by `target_bps`
    /// (relative to the current mark; positive = up). Buying only the outer bucket
    /// in the direction of the move is the minimum-capital way to shift the LMSR
    /// mean, so `cost` is a lower bound on what any one trade needs to push the mark
    /// that far. `Unreachable` if the move goes past the outer bucket's midpoint or
    /// needs more than the share cap; `BadParams` for 0 or `|target_bps| > 10000`.
    pub fn mark_cost(env: Env, market_id: u32, target_bps: i32) -> Result<MarkCost, Error> {
        let m = storage::market(&env, market_id);
        mark_cost_of(&m, target_bps)
    }

    // ----- SEP-40 price feed (sep-40-oracle 1.4.0 surface) -----

    /// SEP-40: the quote asset, `Other("USD")` (marks are in US dollars).
    pub fn base(env: Env) -> Asset {
        Asset::Other(Symbol::new(&env, "USD"))
    }

    /// SEP-40: every registered symbol as `Other(symbol)`, then every mapped token
    /// as `Stellar(token)`.
    pub fn assets(env: Env) -> Vec<Asset> {
        let mut out = Vec::new(&env);
        for s in storage::symbols(&env).iter() {
            out.push_back(Asset::Other(s));
        }
        for t in storage::tokens(&env).iter() {
            out.push_back(Asset::Stellar(t));
        }
        out
    }

    /// SEP-40: decimals of every price (7).
    pub fn decimals() -> u32 {
        DECIMALS
    }

    /// SEP-40: 1 second. Marks are event-driven (one point per trade), not on a
    /// fixed tick, so `price(asset, ts)` is an as-of lookup at any second.
    pub fn resolution() -> u32 {
        RESOLUTION
    }

    /// SEP-40: the mark in force at `timestamp`: the newest history point with
    /// `point.timestamp <= timestamp`. `None` if `timestamp` is before the oldest
    /// point kept (the last `MARK_HISTORY` = 32), or the asset is unknown.
    pub fn price(env: Env, asset: Asset, timestamp: u64) -> Option<PriceData> {
        let h = storage::history(&env, &symbol_of(&env, &asset)?);
        let mut i = h.len();
        while i > 0 {
            i -= 1;
            let p = h.get_unchecked(i);
            if p.timestamp <= timestamp {
                return Some(p);
            }
        }
        None
    }

    /// SEP-40: the last `records` points, newest first (fewer if the history is
    /// shorter). `None` for an unknown asset, an empty history or `records == 0`.
    pub fn prices(env: Env, asset: Asset, records: u32) -> Option<Vec<PriceData>> {
        let h = storage::history(&env, &symbol_of(&env, &asset)?);
        if h.is_empty() || records == 0 {
            return None;
        }
        let mut out = Vec::new(&env);
        let mut i = h.len();
        while i > 0 && out.len() < records {
            i -= 1;
            out.push_back(h.get_unchecked(i));
        }
        Some(out)
    }

    /// SEP-40 "weekend mark": the newest history point of the asset's symbol
    /// (`Other(symbol)`, or `Stellar(token)` after `map_asset`).
    ///
    /// Points are written only by the symbol's current live market (non-replay,
    /// `b >= 10 tokens`): at creation and after every trade (its `implied_open`,
    /// stamped with the ledger time), and at settlement (the verified open price,
    /// stamped with the settling message's time). So while the market trades,
    /// `lastprice` is exactly `implied_open`; once it settles, it is the last
    /// settled open price until the next market for the symbol is created; after a
    /// void it stays at the last traded mark, with that trade's timestamp. `None`
    /// only before the first live market or for an unknown asset.
    pub fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        storage::history(&env, &symbol_of(&env, &asset)?).last()
    }
}

// ----- helpers -----

fn token_client(env: &Env) -> token::TokenClient<'_> {
    token::TokenClient::new(env, &storage::token(env))
}

/// Number of buckets of a market.
fn n_of(m: &Market) -> u32 {
    m.edges_bps.len() + 1
}

/// Loads a market that may be settled now (`Open`, ledger time `>= close_ts`).
fn settleable_market(env: &Env, id: u32) -> Result<Market, Error> {
    let m = storage::market(env, id);
    if m.status != Status::Open {
        return Err(Error::AlreadySettled);
    }
    if env.ledger().timestamp() < m.close_ts {
        return Err(Error::TooEarly);
    }
    Ok(m)
}

/// Records the verified price, the winning bucket and (for the symbol's live
/// market) the settled open as the newest mark.
fn finish_settle(
    env: &Env,
    mut m: Market,
    obs: oracle::Observation,
    ts_us: u64,
    late: bool,
) -> Result<u32, Error> {
    let (gap, open_price) =
        gap_and_open(m.ref_price, m.exponent, obs.price, obs.exponent).ok_or(Error::BadPayload)?;
    let winning = bucket_of(&m.edges_bps, gap);
    m.status = Status::Settled;
    m.open_price = open_price;
    m.winning = winning;
    m.settle_ts_us = ts_us;
    storage::set_market(env, &m);
    if feeds_mark(env, &m) {
        record_mark(
            env,
            &m,
            to_decimals(open_price, m.exponent),
            ts_us / 1_000_000,
        );
    }
    storage::bump_instance(env);
    events::Settled {
        market_id: m.id,
        open_price,
        gap_bps: gap,
        winning,
        settle_ts_us: ts_us,
        late,
    }
    .publish(env);
    Ok(winning)
}

/// True if `m` is the symbol's current live market, i.e. it writes the mark history.
fn feeds_mark(env: &Env, m: &Market) -> bool {
    !m.replay && m.b >= LASTPRICE_MIN_B && storage::latest(env, &m.symbol) == Some(m.id)
}

fn record_mark(env: &Env, m: &Market, price: i128, timestamp: u64) {
    storage::push_mark(env, &m.symbol, PriceData { price, timestamp });
}

/// Symbol a SEP-40 asset refers to.
fn symbol_of(env: &Env, asset: &Asset) -> Option<Symbol> {
    match asset {
        Asset::Other(s) => Some(s.clone()),
        Asset::Stellar(a) => storage::asset_symbol(env, a),
    }
}

/// Loads a market that is still trading.
fn trading_market(env: &Env, id: u32) -> Result<Market, Error> {
    let m = storage::market(env, id);
    if m.status != Status::Open || env.ledger().timestamp() >= m.close_ts {
        return Err(Error::TradingClosed);
    }
    Ok(m)
}

/// Time rules for `create_market` (see its doc comment).
fn check_times(
    now: u64,
    ref_ts_us: u64,
    open_ts_us: u64,
    close_ts: u64,
    replay: bool,
) -> Result<(), Error> {
    let on_grid = ref_ts_us.is_multiple_of(GRID_US) && open_ts_us.is_multiple_of(GRID_US);
    let ok = on_grid
        && ref_ts_us < open_ts_us
        && open_ts_us - ref_ts_us <= MAX_REF_TO_OPEN_US
        && close_ts > now
        && close_ts <= now.saturating_add(MAX_CLOSE_AHEAD)
        && open_ts_us
            <= close_ts
                .saturating_add(MAX_OPEN_AFTER_CLOSE)
                .saturating_mul(1_000_000)
        && (replay || close_ts.saturating_mul(1_000_000) <= open_ts_us);
    if ok {
        Ok(())
    } else {
        Err(Error::BadParams)
    }
}

/// `MIN_N - 1 ..= MAX_N - 1` strictly increasing edges within ±`MAX_EDGE_BPS`.
fn check_edges(edges: &Vec<i32>) -> Result<(), Error> {
    let len = edges.len() as usize;
    if !(MIN_N - 1..=MAX_N - 1).contains(&len) {
        return Err(Error::BadParams);
    }
    let mut prev = i32::MIN;
    for e in edges.iter() {
        if e <= prev || !(-MAX_EDGE_BPS..=MAX_EDGE_BPS).contains(&e) {
            return Err(Error::BadParams);
        }
        prev = e;
    }
    Ok(())
}

/// `n` entries, each at least 1, summing to 10000. Returns the smallest.
fn check_prior(prior: &Vec<u32>, n: u32) -> Result<u32, Error> {
    if prior.len() != n {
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

/// Validates a trade vector: `n` entries in `0..=MAX_SHARES`, not all zero.
fn parse_delta(v: &Vec<i128>, n: usize) -> Result<Arr, Error> {
    if v.len() as usize != n {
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

/// `floor((open - ref) * 10000 / ref)` for `ref > 0`, with both prices in the
/// same exponent.
pub fn gap_bps(ref_price: i64, open_price: i64) -> i128 {
    ((open_price as i128 - ref_price as i128) * 10_000).div_euclid(ref_price as i128)
}

/// Gap in bps between a reference and an open given with possibly different
/// exponents (both within `[-18, 0]`), plus the open re-expressed in the
/// reference's exponent (rounded down, saturating). `None` on overflow.
pub fn gap_and_open(
    ref_price: i64,
    ref_exp: i32,
    open_price: i64,
    open_exp: i32,
) -> Option<(i128, i64)> {
    let e = ref_exp.min(open_exp);
    let r = (ref_price as i128).checked_mul(10i128.checked_pow((ref_exp - e) as u32)?)?;
    let o = (open_price as i128).checked_mul(10i128.checked_pow((open_exp - e) as u32)?)?;
    let gap = o.checked_sub(r)?.checked_mul(10_000)?.div_euclid(r);
    let open_in_ref = o / 10i128.pow((ref_exp - e) as u32);
    Some((gap, i64::try_from(open_in_ref).unwrap_or(i64::MAX)))
}

/// Bucket index: the number of edges `<= gap`.
pub fn bucket_of(edges: &Vec<i32>, gap: i128) -> u32 {
    edges.iter().filter(|&e| gap >= e as i128).count() as u32
}

fn ln_prior(m: &Market) -> Arr {
    let mut a = [0i128; MAX_N];
    for (i, p) in m.prior_bps.iter().enumerate() {
        a[i] = math::ln_bps(p);
    }
    a
}

/// Bucket probabilities at `out_scale` for outstanding `shares`.
fn probs(m: &Market, shares: &Arr, out_scale: i128) -> Arr {
    let n = n_of(m) as usize;
    let x = math::state(&ln_prior(m)[..n], &shares[..n], m.b);
    math::prices(&x[..n], out_scale)
}

fn odds_of(m: &Market) -> Arr {
    probs(m, &to_arr(&m.shares), ODDS_SCALE)
}

/// Bucket midpoints in bps; the tails use `e_0 - 100` and `e_last + 100`.
fn mids(m: &Market) -> Arr {
    let e = &m.edges_bps;
    let n = n_of(m) as usize;
    let last = n - 2;
    let mut out = [0i128; MAX_N];
    for (i, mid) in out.iter_mut().enumerate().take(n) {
        *mid = if i == 0 {
            e.get_unchecked(0) as i128 - 100
        } else if i > last {
            e.get_unchecked(last as u32) as i128 + 100
        } else {
            (e.get_unchecked(i as u32 - 1) as i128 + e.get_unchecked(i as u32) as i128) / 2
        };
    }
    out
}

fn implied_open_of(m: &Market) -> i128 {
    implied_open_at(m, &to_arr(&m.shares))
}

/// `implied_open` for outstanding `shares`.
fn implied_open_at(m: &Market, shares: &Arr) -> i128 {
    let odds = probs(m, shares, ODDS_SCALE);
    let mid = mids(m);
    let mut weighted: i128 = 0;
    for i in 0..n_of(m) as usize {
        weighted += odds[i] * mid[i];
    }
    let p7 = to_decimals(m.ref_price, m.exponent);
    (p7 + p7 * weighted / (ODDS_SCALE * 10_000)).max(0)
}

/// See [`WeekendBell::mark_cost`]. With `E` the market's expected gap (bps) and
/// `p` the outer bucket's probability, buying that bucket alone leaves the other
/// buckets' conditional mean `E_r` unchanged, so the new mean is
/// `(1 - p') E_r + p' mid` and `p'` follows in closed form; the shares are then
/// `b * (logit p' - logit p)`.
fn mark_cost_of(m: &Market, target_bps: i32) -> Result<MarkCost, Error> {
    if target_bps == 0 || !(-MAX_EDGE_BPS..=MAX_EDGE_BPS).contains(&target_bps) {
        return Err(Error::BadParams);
    }
    let n = n_of(m) as usize;
    let shares = to_arr(&m.shares);
    // Probabilities at 1e12 keep every product below i128::MAX.
    const P: i128 = 1_000_000_000_000;
    let p = probs(m, &shares, P);
    let mid = mids(m);
    let k = if target_bps > 0 { n - 1 } else { 0 };
    // Expected gap E in bps, scaled by P.
    let mut e: i128 = 0;
    for i in 0..n {
        e += p[i] * mid[i];
    }
    // mark = ref * (1 + E / 1e4), so moving it by X bps needs E' = E + X (1e4 + E) / 1e4.
    let x = target_bps as i128;
    let target = e + x * (10_000 * P + e) / 10_000;
    let pk = p[k];
    if pk <= 0 || pk >= P {
        return Err(Error::Unreachable);
    }
    let e_rest = (e - pk * mid[k]) * P / (P - pk);
    let denom = mid[k] * P - e_rest;
    if denom == 0 {
        return Err(Error::Unreachable);
    }
    let p_new = (target - e_rest) * P / denom;
    if p_new <= pk || p_new >= P {
        return Err(Error::Unreachable);
    }
    let up = SCALE / P;
    let (pk, p_new) = (pk * up, p_new * up);
    let logit = |q: i128| math::ln(q) - math::ln(SCALE - q);
    let s = math::div_ceil(m.b * (logit(p_new) - logit(pk)), SCALE);
    if s <= 0 || shares[k] + s > MAX_SHARES {
        return Err(Error::Unreachable);
    }
    let mut after = shares;
    after[k] += s;
    let cost = math::buy_cost(&ln_prior(m)[..n], &shares[..n], &after[..n], m.b);
    Ok(MarkCost {
        bucket: k as u32,
        shares: s,
        cost: cost + fee_of(cost, m.fee_bps),
        mark_before: implied_open_at(m, &shares),
        mark_after: implied_open_at(m, &after),
    })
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
    let mut a = [0i128; MAX_N];
    for (i, x) in v.iter().take(MAX_N).enumerate() {
        a[i] = x;
    }
    a
}

/// The first `n` entries of `a`.
fn to_vec(env: &Env, a: &Arr, n: u32) -> Vec<i128> {
    Vec::from_slice(env, &a[..n as usize])
}

fn add(a: &Arr, b: &Arr) -> Arr {
    core::array::from_fn(|i| a[i] + b[i])
}

fn sub(a: &Arr, b: &Arr) -> Arr {
    core::array::from_fn(|i| a[i] - b[i])
}
