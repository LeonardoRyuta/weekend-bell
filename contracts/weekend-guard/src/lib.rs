//! # Weekend Guard
//!
//! A SEP-40 oracle that a lending pool (Blend) can point at for tokenized US
//! stocks. It is a **session router** plus a **guard**:
//!
//! * **Regular session (weekdays):** serves the newest Pyth Pro regular-session
//!   price while it is at most `max_age` old. Prices arrive by the pull model:
//!   anyone submits a Pyth signed message to [`WeekendGuard::refresh`], which
//!   verifies it through the Pyth Lazer verifier contract and stores it.
//! * **Weekend (Friday close to Monday open):** serves a snapshot of the Weekend
//!   Bell weekend mark, time-weighted over the last `mark_twap` seconds (v2.1, see
//!   below), taken by [`WeekendGuard::refresh_mark`].
//!
//! Guards, all admin-configurable ([`Config`]):
//!
//! 1. **Staleness:** a regular price older than `max_age`, a weekend snapshot older
//!    than `mark_max_age`, or a Friday reference older than `ref_max_age` is never
//!    served. Outside the weekend window with no fresh Pyth price (overnight, a
//!    holiday, a dead keeper) the guard returns `None`.
//! 2. **Divergence band:** a weekend mark more than `band_bps` from the Friday
//!    reference is refused (`None`) or clamped to the band edge (`policy`).
//! 3. **Per-update move cap:** each weekend snapshot may move at most
//!    `max_move_bps` from the previous one (the first from the Friday reference),
//!    and snapshots are at least `min_interval` apart. Pushing the prediction
//!    market in the same transaction as `refresh_mark` does not move the guard at
//!    all (v2.1); a push held in the open for part of the averaging period moves
//!    it by that fraction, at most one capped step per `min_interval`.
//!
//! Read paths never fail; [`WeekendGuard::quote`] says why a price was refused.
//!
//! ## v2 additions (all off by default, so a v1 configuration behaves as before)
//!
//! * [`Mode::Hold`] ([`WeekendGuard::set_mode`]): when no source passes the guards
//!   (a weeknight, a holiday, a refused or stale weekend mark), `lastprice` returns
//!   the newest price the guard ever served, with its true timestamp, instead of
//!   `None` ([`Verdict::Held`]). Blend v2's `load_price` panics on `None` but applies
//!   its own 24 h age limit, so with `Hold` the pool keeps working overnight and the
//!   consumer's own rule decides when a held price is too old.
//! * Market closures ([`WeekendGuard::set_closures`]): admin-set holidays and early
//!   closes that extend the weekend window, so the forecast covers them.
//! * Fixed prices ([`WeekendGuard::set_fixed_price`]): a constant price for a test
//!   stablecoin, so one oracle can price both sides of a pool.
//!
//! ## v2.1: a time-weighted weekend mark
//!
//! v2 read `lastprice` on the mark oracle at the time of `refresh_mark`. Weekend Bell
//! is an LMSR market, which is path-independent, so a contract could buy, call
//! `refresh_mark` and sell in one transaction, paying only fees, and the guard stored
//! the pushed (capped) mark. v2.1 reads the oracle's history (`prices`) and stores the
//! **time-weighted average over the last `mark_twap` seconds** (default 300). A trade
//! in the same transaction is stamped with the current ledger time, is in force for
//! zero seconds and has no weight; a push moves the average only by the fraction of
//! the period it was held, in the open, where anyone can trade against it.
//!
//! The point in force at the start of the period must belong to this weekend window
//! (it may predate the window start by at most `mark_max_age`), so the guard never
//! snapshots an earlier window's mark, e.g. last Monday's settled open before this
//! weekend's market is created ([`Error::MarkBeforeWindow`]).
//!
//! Storage is unchanged except one new optional instance key (`mark_twap`), so an
//! upgrade from v2 keeps every stored price, snapshot and setting.
//!
//! ## v2.2: a cost-of-corruption check (off by default)
//!
//! [`WeekendGuard::set_coc`] gives a token a [`CocConfig`]: the Weekend Bell symbol,
//! the collateral value the lender accepts (`secured`), its LTV and a safety factor.
//! Then every weekend step asks Weekend Bell's `mark_cost` what capital the cheapest
//! single trade needs to move the forecast by one full step (`max_move_bps`, the
//! cheaper of up and down), and stores the step only if that is at least `secured ×
//! ltv × step × safety`, what one step could extract from the lender. Otherwise
//! `refresh_mark` fails with [`Error::Unaffordable`] and stores nothing, so the guard
//! keeps its last good price (served as `Held`, with its true timestamp, in `Hold`
//! mode). [`WeekendGuard::capacity`] is the same number turned round: the most
//! borrowing the forecast can back right now, in the quote unit.
//!
//! `mark_cost` is capital, not a loss: since v2.1 a push has to be held in the open
//! for the whole averaging period to move the guard, exposed to anyone who trades
//! against it (see `coc.rs`). A token without a check behaves exactly as in v2.1, and
//! the only new storage is one optional persistent key per token.

#![no_std]

#[cfg(test)]
extern crate std;

use soroban_sdk::{contract, contractimpl, vec, Address, Bytes, BytesN, Env, IntoVal, Symbol, Vec};

mod coc;
mod errors;
mod events;
pub mod payload;
pub mod rules;
mod storage;
mod types;

#[cfg(test)]
mod test;

pub use coc::{BELL_MIN_B, MARKET_SCAN};
pub use errors::Error;
pub use types::{
    Asset, AssetConfig, BandPolicy, Closure, CocConfig, CocQuote, Config, Mode, Observation,
    PriceData, Snapshot, Verdict,
};

/// A Pyth message may be at most this far ahead of the ledger clock (seconds).
pub const MAX_CLOCK_SKEW: u64 = 60;
/// Default `mark_twap`: the weekend mark is averaged over the last 5 minutes.
pub const DEFAULT_MARK_TWAP: u64 = 300;
/// Mark-oracle history points the guard reads per `refresh_mark` (Weekend Bell
/// keeps 32).
pub const MARK_POINTS: u32 = 32;
/// Exponents outside this range are rejected.
pub const EXPONENT_RANGE: core::ops::RangeInclusive<i32> = -18..=0;

/// The default configuration: 5 min regular freshness, 1 h weekend snapshot
/// freshness, 4 day Friday reference, ±10% band with `Refuse`, 3% per snapshot at
/// most every 5 min, window Friday 20:00 UTC to Monday 14:30 UTC, 3 publishers.
pub fn default_config() -> Config {
    Config {
        max_age: 300,
        mark_max_age: 3_600,
        ref_max_age: 4 * rules::DAY,
        band_bps: 1_000,
        policy: BandPolicy::Refuse,
        max_move_bps: 300,
        min_interval: 300,
        fri_close: 20 * 3_600,
        mon_open: 14 * 3_600 + 1_800,
        min_publishers: 3,
        resolution: 300,
    }
}

#[contract]
pub struct WeekendGuard;

#[contractimpl]
impl WeekendGuard {
    /// `verifier`: Pyth Lazer verifier (`verify_update(Bytes) -> Bytes`).
    /// `mark_oracle`: SEP-40 weekend-mark oracle (Weekend Bell). `config`: `None` for
    /// [`default_config`].
    pub fn __constructor(
        env: Env,
        admin: Address,
        verifier: Address,
        mark_oracle: Address,
        config: Option<Config>,
    ) -> Result<(), Error> {
        let c = config.unwrap_or_else(default_config);
        validate(&c)?;
        storage::init(&env, &admin, &verifier, &mark_oracle, &c);
        storage::bump_instance(&env);
        Ok(())
    }

    // ----- admin -----

    /// Admin only: replaces the configuration.
    pub fn set_config(env: Env, config: Config) -> Result<(), Error> {
        storage::admin(&env).require_auth();
        validate(&config)?;
        storage::set_config(&env, &config);
        storage::bump_instance(&env);
        events::ConfigSet { config }.publish(&env);
        Ok(())
    }

    /// Admin only: registers (or updates) `token` with its Pyth feed and the asset id
    /// to ask the weekend-mark oracle for.
    pub fn set_asset(env: Env, token: Address, config: AssetConfig) {
        storage::admin(&env).require_auth();
        if storage::fixed(&env, &token).is_some() {
            soroban_sdk::panic_with_error!(&env, Error::BadConfig);
        }
        let mut list = storage::assets(&env);
        if !list.contains(&token) {
            list.push_back(token.clone());
            storage::set_assets(&env, &list);
        }
        storage::set_asset(&env, &token, &config);
        storage::bump_instance(&env);
        events::AssetSet { token, config }.publish(&env);
    }

    /// Admin only: removes `token` and its stored prices.
    pub fn remove_asset(env: Env, token: Address) -> Result<(), Error> {
        storage::admin(&env).require_auth();
        let list = storage::assets(&env);
        let i = list.first_index_of(&token).ok_or(Error::UnknownAsset)?;
        let mut list = list;
        list.remove(i);
        storage::set_assets(&env, &list);
        storage::remove_asset(&env, &token);
        events::AssetRemoved { token }.publish(&env);
        Ok(())
    }

    /// Admin only: hands the admin role to `new_admin` (who must also sign).
    pub fn set_admin(env: Env, new_admin: Address) {
        storage::admin(&env).require_auth();
        new_admin.require_auth();
        storage::set_admin(&env, &new_admin);
        events::AdminSet { admin: new_admin }.publish(&env);
    }

    /// Admin only: points at another Pyth verifier.
    pub fn set_verifier(env: Env, verifier: Address) {
        storage::admin(&env).require_auth();
        storage::set_verifier(&env, &verifier);
        events::VerifierSet { verifier }.publish(&env);
    }

    /// Admin only: points at another weekend-mark oracle.
    pub fn set_mark_oracle(env: Env, mark_oracle: Address) {
        storage::admin(&env).require_auth();
        storage::set_mark_oracle(&env, &mark_oracle);
        events::MarkOracleSet { mark_oracle }.publish(&env);
    }

    /// Admin only: the period, in seconds, `refresh_mark` averages the weekend mark
    /// over (60 to 3,600; the default, also after an upgrade from v2, is 300).
    pub fn set_mark_twap(env: Env, secs: u64) -> Result<(), Error> {
        storage::admin(&env).require_auth();
        if !rules::MARK_TWAP_RANGE.contains(&secs) {
            return Err(Error::BadConfig);
        }
        storage::set_mark_twap(&env, secs);
        storage::bump_instance(&env);
        events::MarkTwapSet { secs }.publish(&env);
        Ok(())
    }

    /// Admin only: chooses what `lastprice` does when no source passes the guards
    /// (`Strict`: `None`, the v1 default; `Hold`: the newest served price).
    pub fn set_mode(env: Env, mode: Mode) {
        storage::admin(&env).require_auth();
        storage::set_mode(&env, &mode);
        storage::bump_instance(&env);
        events::ModeSet { mode }.publish(&env);
    }

    /// Admin only: replaces the list of market closures (holidays, early closes).
    /// Each must have `start < end`, last at most 7 days, and there may be at most
    /// 16. An empty list removes them all.
    pub fn set_closures(env: Env, closures: Vec<Closure>) -> Result<(), Error> {
        storage::admin(&env).require_auth();
        if closures.len() as usize > rules::MAX_CLOSURES {
            return Err(Error::BadConfig);
        }
        for c in closures.iter() {
            if c.start >= c.end || c.end - c.start > rules::MAX_CLOSURE_LEN {
                return Err(Error::BadConfig);
            }
        }
        storage::set_closures(&env, &closures);
        storage::bump_instance(&env);
        events::ClosuresSet { closures }.publish(&env);
        Ok(())
    }

    /// Admin only: serves `token` at a constant `price` (7 decimals, > 0), stamped
    /// with the ledger time. For a test stablecoin (`10_000_000` = $1.0000000), so a
    /// pool can price its borrow side from the same oracle. Fails with `BadConfig`
    /// for a token registered with a Pyth feed (`remove_asset` it first).
    pub fn set_fixed_price(env: Env, token: Address, price: i128) -> Result<(), Error> {
        storage::admin(&env).require_auth();
        if price <= 0 || storage::asset(&env, &token).is_some() {
            return Err(Error::BadConfig);
        }
        let mut list = storage::assets(&env);
        if !list.contains(&token) {
            list.push_back(token.clone());
            storage::set_assets(&env, &list);
        }
        storage::set_fixed(&env, &token, price);
        storage::bump_instance(&env);
        events::FixedSet { token, price }.publish(&env);
        Ok(())
    }

    /// v2.2, admin only: sets (`Some`) or removes (`None`) the cost-of-corruption
    /// check of `token`, a token registered with `set_asset`. With a check, a weekend
    /// step is stored only while moving the forecast by one step costs at least what
    /// that step could extract (`coc_quote`). `BadConfig` for `secured` outside 1 to
    /// `MAX_SECURED`, `ltv_bps` outside 1 to 10,000 or `safety_bps` outside 10,000 to
    /// 1,000,000.
    pub fn set_coc(env: Env, token: Address, config: Option<CocConfig>) -> Result<(), Error> {
        storage::admin(&env).require_auth();
        if storage::asset(&env, &token).is_none() {
            return Err(Error::UnknownAsset);
        }
        if config.as_ref().is_some_and(|c| !coc::valid(c)) {
            return Err(Error::BadConfig);
        }
        storage::set_coc(&env, &token, &config);
        storage::bump_instance(&env);
        events::CocSet { token, config }.publish(&env);
        Ok(())
    }

    /// Admin only: upgrades the contract code.
    pub fn upgrade(env: Env, wasm_hash: BytesN<32>) {
        storage::admin(&env).require_auth();
        env.deployer()
            .update_current_contract(soroban_sdk::ContractExecutable::Wasm(wasm_hash.clone()));
        events::Upgraded { wasm_hash }.publish(&env);
    }

    // ----- permissionless writes (pull model) -----

    /// Verifies a Pyth Pro signed message (`leEcdsa`) and stores the price of every
    /// registered asset whose feed it carries. Returns how many were stored.
    ///
    /// Per feed: the session must be regular, `publisherCount >= min_publishers`, the
    /// price positive, the message newer than the stored one and not more than
    /// `MAX_CLOCK_SKEW` in the future. Fails with the first rule broken when no feed
    /// was stored (`WrongFeed` if the message carries none of the registered feeds).
    pub fn refresh(env: Env, update: Bytes) -> Result<u32, Error> {
        let inner = verify(&env, &update)?;
        let len = inner.len() as usize;
        if len > payload::MAX_PAYLOAD_LEN {
            return Err(Error::BadPayload);
        }
        let mut buf = [0u8; payload::MAX_PAYLOAD_LEN];
        inner.copy_into_slice(&mut buf[..len]);
        let cfg = storage::config(&env);
        let now = env.ledger().timestamp();

        let mut stored = 0u32;
        let mut first_err: Option<Error> = None;
        for token in storage::assets(&env).iter() {
            let Some(ac) = storage::asset(&env, &token) else {
                continue;
            };
            let u = payload::parse(&buf[..len], ac.feed_id).map_err(|_| Error::BadPayload)?;
            let Some(feed) = u.feed else {
                continue;
            };
            match check_feed(
                &cfg,
                now,
                u.timestamp_us,
                &feed,
                storage::pyth(&env, &token),
            ) {
                Ok(obs) => {
                    storage::set_pyth(&env, &token, &obs);
                    storage::push_history(
                        &env,
                        &token,
                        PriceData {
                            price: obs.price,
                            timestamp: obs.timestamp,
                        },
                    );
                    events::PythStored {
                        token: token.clone(),
                        feed_id: ac.feed_id,
                        price: obs.price,
                        timestamp: obs.timestamp,
                        publishers: obs.publishers,
                    }
                    .publish(&env);
                    stored += 1;
                }
                Err(e) => {
                    first_err.get_or_insert(e);
                }
            }
        }
        if stored == 0 {
            return Err(first_err.unwrap_or(Error::WrongFeed));
        }
        storage::bump_instance(&env);
        Ok(stored)
    }

    /// Takes a weekend-mark snapshot for `token`: reads the weekend-mark oracle's
    /// history (`prices(mark_asset, 32)`), averages the mark over the last
    /// `mark_twap` seconds (a trade in the same transaction has no weight), caps the
    /// move, stores it. Only inside the weekend window (or a market closure), with a
    /// fresh Friday reference, at most every `min_interval`.
    ///
    /// Fails with `MarkUnavailable` when the history does not cover the whole
    /// period (no market yet, one created less than `mark_twap` ago with no older
    /// point, or more than 31 trades within the period), and with
    /// `MarkBeforeWindow` when the point in force at the period start belongs to an
    /// earlier window.
    pub fn refresh_mark(env: Env, token: Address) -> Result<PriceData, Error> {
        let ac = storage::asset(&env, &token).ok_or(Error::UnknownAsset)?;
        let cfg = storage::config(&env);
        let now = env.ledger().timestamp();
        let window = closed_window(&env, &cfg, now).ok_or(Error::NotWeekend)?;
        let reference = fresh_reference(&env, &cfg, &token, now).ok_or(Error::NoReference)?;

        let prev = match storage::mark(&env, &token) {
            Some(s) if s.window == window => {
                if rules::age(now, s.timestamp) < cfg.min_interval {
                    return Err(Error::TooSoon);
                }
                s.price
            }
            _ => reference.price,
        };

        let period = storage::mark_twap(&env);
        let raw = read_mark(&env, &ac.mark_asset, now, period).ok_or(Error::MarkUnavailable)?;
        if !rules::mark_in_window(raw.anchor_ts, window, cfg.mark_max_age) {
            return Err(Error::MarkBeforeWindow);
        }
        let (price, capped) = rules::clamp_bps(raw.price, prev, cfg.max_move_bps);
        // v2.2: with a cost-of-corruption check, the step must cost more to fake than
        // it could extract.
        let coc = match storage::coc(&env, &token) {
            Some(c) => {
                let q = coc::quote(&env, &storage::mark_oracle(&env), &c, cfg.max_move_bps)
                    .ok_or(Error::NoMarketCost)?;
                if !q.ok {
                    return Err(Error::Unaffordable);
                }
                Some(q)
            }
            None => None,
        };
        let snap = Snapshot {
            price,
            raw: raw.price,
            timestamp: now,
            source_ts: raw.anchor_ts,
            window,
        };
        storage::set_mark(&env, &token, &snap);
        let diverged = rules::diverges(price, reference.price, cfg.band_bps);
        if let Some(served) = banded(&cfg, price, reference.price).1 {
            storage::push_history(
                &env,
                &token,
                PriceData {
                    price: served,
                    timestamp: now,
                },
            );
        }
        storage::bump_instance(&env);
        events::MarkAveraged {
            token: token.clone(),
            twap: raw.price,
            spot: raw.spot,
            period,
            anchor_ts: raw.anchor_ts,
            points: raw.points,
            window,
        }
        .publish(&env);
        if let Some(q) = coc {
            events::CocChecked {
                token: token.clone(),
                market_id: q.market_id,
                step_bps: q.step_bps,
                cost: q.cost,
                required: q.required,
                capacity: q.capacity,
            }
            .publish(&env);
        }
        events::MarkStored {
            token,
            raw: raw.price,
            price,
            capped,
            reference: reference.price,
            diverged,
        }
        .publish(&env);
        Ok(PriceData {
            price,
            timestamp: now,
        })
    }

    /// Extends the TTL of the contract and of every registered asset's entries.
    pub fn extend_ttl(env: Env) {
        storage::bump_instance(&env);
        for t in storage::assets(&env).iter() {
            storage::bump_asset(&env, &t);
        }
    }

    // ----- SEP-40 -----

    /// SEP-40: prices are quoted in US dollars.
    pub fn base(env: Env) -> Asset {
        Asset::Other(Symbol::new(&env, "USD"))
    }

    /// SEP-40: `Stellar(token)` for every registered token.
    pub fn assets(env: Env) -> Vec<Asset> {
        let mut out = Vec::new(&env);
        for t in storage::assets(&env).iter() {
            out.push_back(Asset::Stellar(t));
        }
        out
    }

    /// SEP-40: 7.
    pub fn decimals(_env: Env) -> u32 {
        rules::DECIMALS
    }

    /// SEP-40: the intended update interval in seconds (`Config::resolution`).
    pub fn resolution(env: Env) -> u32 {
        storage::config(&env).resolution
    }

    /// SEP-40: the newest served record at or before `timestamp` (from the last
    /// `HISTORY_LEN` records of accepted prices).
    pub fn price(env: Env, asset: Asset, timestamp: u64) -> Option<PriceData> {
        let token = registered(&env, &asset)?;
        if let Some(price) = storage::fixed(&env, &token) {
            return Some(PriceData { price, timestamp });
        }
        let h = storage::history(&env, &token);
        let mut i = h.len();
        while i > 0 {
            i -= 1;
            let d = h.get_unchecked(i);
            if d.timestamp <= timestamp {
                return Some(d);
            }
        }
        None
    }

    /// SEP-40: the newest `records` served records, newest first.
    pub fn prices(env: Env, asset: Asset, records: u32) -> Option<Vec<PriceData>> {
        let token = registered(&env, &asset)?;
        if let Some(price) = storage::fixed(&env, &token) {
            if records == 0 {
                return None;
            }
            let timestamp = env.ledger().timestamp();
            return Some(vec![&env, PriceData { price, timestamp }]);
        }
        let h = storage::history(&env, &token);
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

    /// SEP-40: the guarded price now. `None` when no source passes the guards, unless
    /// the mode is `Hold` and the asset has a served price (see [`Verdict::Held`]).
    pub fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        evaluate(&env, &asset).1
    }

    // ----- views -----

    /// `lastprice` plus the reason for it.
    pub fn quote(env: Env, asset: Asset) -> (Verdict, Option<PriceData>) {
        evaluate(&env, &asset)
    }

    pub fn config(env: Env) -> Config {
        storage::config(&env)
    }

    pub fn asset_config(env: Env, token: Address) -> Option<AssetConfig> {
        storage::asset(&env, &token)
    }

    /// Newest stored regular-session Pyth price (also the Friday reference on
    /// weekends).
    pub fn pyth_price(env: Env, token: Address) -> Option<Observation> {
        storage::pyth(&env, &token)
    }

    /// Newest stored weekend snapshot.
    pub fn mark_snapshot(env: Env, token: Address) -> Option<Snapshot> {
        storage::mark(&env, &token)
    }

    /// `Some(window_start)` when the ledger time is inside the weekend window or a
    /// market closure (joined with any window it touches).
    pub fn weekend_window(env: Env) -> Option<u64> {
        let c = storage::config(&env);
        closed_window(&env, &c, env.ledger().timestamp())
    }

    pub fn mode(env: Env) -> Mode {
        storage::mode(&env)
    }

    pub fn closures(env: Env) -> Vec<Closure> {
        storage::closures(&env)
    }

    /// The fixed price of `token`, if it has one.
    pub fn fixed_price(env: Env, token: Address) -> Option<i128> {
        storage::fixed(&env, &token)
    }

    pub fn admin(env: Env) -> Address {
        storage::admin(&env)
    }

    pub fn verifier(env: Env) -> Address {
        storage::verifier(&env)
    }

    pub fn mark_oracle(env: Env) -> Address {
        storage::mark_oracle(&env)
    }

    /// Seconds `refresh_mark` averages the weekend mark over.
    pub fn mark_twap(env: Env) -> u64 {
        storage::mark_twap(&env)
    }

    /// v2.2: the token's cost-of-corruption check, if set.
    pub fn coc_config(env: Env, token: Address) -> Option<CocConfig> {
        storage::coc(&env, &token)
    }

    /// v2.2: the cost-of-corruption check as it stands now: the forecast's market,
    /// the capital to move it one step, what one step could extract and whether
    /// `refresh_mark` would accept a step. `None` without a check, without an open
    /// live market for the symbol, or if `mark_cost` fails both ways.
    pub fn coc_quote(env: Env, token: Address) -> Option<CocQuote> {
        let c = storage::coc(&env, &token)?;
        coc::quote(
            &env,
            &storage::mark_oracle(&env),
            &c,
            storage::config(&env).max_move_bps,
        )
    }

    /// v2.2: the most borrowing the weekend forecast for `asset` can safely back right
    /// now, in the quote unit (7 decimals): capital to move it one step, divided by
    /// the step and the safety factor. It does not depend on `secured` or `ltv_bps`;
    /// a step is accepted while `secured × ltv ≤ capacity`. `None` for an asset
    /// without a cost-of-corruption check or without an open live market. On weekdays
    /// the served price is Pyth's and is not limited by it.
    pub fn capacity(env: Env, asset: Asset) -> Option<i128> {
        let token = registered(&env, &asset)?;
        Self::coc_quote(env, token).map(|q| q.capacity)
    }
}

// ----- helpers -----

fn validate(c: &Config) -> Result<(), Error> {
    let ok = c.max_age > 0
        && c.mark_max_age > 0
        && c.ref_max_age > 0
        && (1..=5_000).contains(&c.band_bps)
        && (1..=5_000).contains(&c.max_move_bps)
        && c.fri_close < rules::DAY
        && c.mon_open < rules::DAY
        && c.min_publishers > 0
        && c.resolution > 0;
    if ok {
        Ok(())
    } else {
        Err(Error::BadConfig)
    }
}

/// Calls the verifier; any failure becomes `BadPayload`.
fn verify(env: &Env, update: &Bytes) -> Result<Bytes, Error> {
    match env.try_invoke_contract::<Bytes, soroban_sdk::Error>(
        &storage::verifier(env),
        &Symbol::new(env, "verify_update"),
        vec![env, update.into_val(env)],
    ) {
        Ok(Ok(inner)) => Ok(inner),
        _ => Err(Error::BadPayload),
    }
}

/// Applies the per-feed refresh rules.
fn check_feed(
    cfg: &Config,
    now: u64,
    ts_us: u64,
    feed: &payload::FeedData,
    prev: Option<Observation>,
) -> Result<Observation, Error> {
    if feed.market_session != Some(payload::SESSION_REGULAR) {
        return Err(Error::WrongSession);
    }
    let publishers = feed.publisher_count.unwrap_or(0) as u32;
    if publishers < cfg.min_publishers {
        return Err(Error::TooFewPublishers);
    }
    let (price, exponent) = match (feed.price, feed.exponent) {
        (Some(p), Some(e)) if p > 0 && EXPONENT_RANGE.contains(&(e as i32)) => (p, e as i32),
        _ => return Err(Error::NoPrice),
    };
    let timestamp = ts_us / 1_000_000;
    if timestamp > now + MAX_CLOCK_SKEW {
        return Err(Error::FutureTimestamp);
    }
    if let Some(p) = prev {
        if ts_us <= p.ts_us {
            return Err(Error::NotNewer);
        }
    }
    let price = rules::to_decimals(price, exponent);
    if price <= 0 {
        return Err(Error::NoPrice);
    }
    Ok(Observation {
        price,
        timestamp,
        ts_us,
        publishers,
    })
}

/// Reads the weekend-mark oracle's newest `MARK_POINTS` history points (SEP-40
/// `prices`, newest first) and averages them over `[now - period, now]`; `None` on
/// any failure, a non-positive point or a history that does not cover the period.
fn read_mark(env: &Env, asset: &Asset, now: u64, period: u64) -> Option<rules::Twap> {
    match env.try_invoke_contract::<Option<Vec<PriceData>>, soroban_sdk::Error>(
        &storage::mark_oracle(env),
        &Symbol::new(env, "prices"),
        vec![env, asset.into_val(env), MARK_POINTS.into_val(env)],
    ) {
        Ok(Ok(Some(points))) => {
            rules::twap(now, period, points.iter().map(|p| (p.price, p.timestamp)))
        }
        _ => None,
    }
}

/// The stored Pyth price if it is young enough to serve as the Friday reference.
fn fresh_reference(env: &Env, cfg: &Config, token: &Address, now: u64) -> Option<Observation> {
    storage::pyth(env, token).filter(|o| rules::age(now, o.timestamp) <= cfg.ref_max_age)
}

/// Applies the band policy to a weekend price.
fn banded(cfg: &Config, price: i128, reference: i128) -> (Verdict, Option<i128>) {
    if !rules::diverges(price, reference, cfg.band_bps) {
        return (Verdict::Weekend, Some(price));
    }
    match cfg.policy {
        BandPolicy::Refuse => (Verdict::Diverged, None),
        BandPolicy::Clamp => (
            Verdict::WeekendClamped,
            Some(rules::clamp_bps(price, reference, cfg.band_bps).0),
        ),
    }
}

fn registered(env: &Env, asset: &Asset) -> Option<Address> {
    let Asset::Stellar(token) = asset else {
        return None;
    };
    if storage::asset(env, token).is_some() || storage::fixed(env, token).is_some() {
        Some(token.clone())
    } else {
        None
    }
}

/// The weekend window joined with the admin-set closures (see
/// [`rules::closed_start`]).
fn closed_window(env: &Env, cfg: &Config, now: u64) -> Option<u64> {
    let list = storage::closures(env);
    let mut buf = [(0u64, 0u64); rules::MAX_CLOSURES];
    let mut n = 0;
    for c in list.iter().take(rules::MAX_CLOSURES) {
        buf[n] = (c.start, c.end);
        n += 1;
    }
    rules::closed_start(now, cfg.fri_close, cfg.mon_open, &buf[..n])
}

/// The router and guard behind `lastprice` and `quote`: a fixed price, else the
/// session router, else (in `Hold` mode) the newest served price.
fn evaluate(env: &Env, asset: &Asset) -> (Verdict, Option<PriceData>) {
    let Some(token) = registered(env, asset) else {
        return (Verdict::UnknownAsset, None);
    };
    if let Some(price) = storage::fixed(env, &token) {
        let timestamp = env.ledger().timestamp();
        return (Verdict::Fixed, Some(PriceData { price, timestamp }));
    }
    let routed = route(env, &token);
    if routed.1.is_some() || storage::mode(env) != Mode::Hold {
        return routed;
    }
    // Hold: the newest record the guard served (a regular Pyth price or an in-band
    // weekend snapshot), with its own timestamp. Refused marks are never recorded,
    // so a held price is always one that passed the guards when it was served.
    match storage::history(env, &token).last() {
        Some(p) => (Verdict::Held, Some(p)),
        None => routed,
    }
}

/// The v1 session router and guard for a feed-backed token.
fn route(env: &Env, token: &Address) -> (Verdict, Option<PriceData>) {
    let cfg = storage::config(env);
    let now = env.ledger().timestamp();
    let pyth = storage::pyth(env, token);

    // 1. A fresh regular-session price always wins (market open, including the
    //    DST hours that overlap the weekend window).
    if let Some(o) = &pyth {
        if rules::age(now, o.timestamp) <= cfg.max_age {
            return (
                Verdict::Regular,
                Some(PriceData {
                    price: o.price,
                    timestamp: o.timestamp,
                }),
            );
        }
    }
    // 2. Outside the weekend window there is no fallback.
    let Some(window) = closed_window(env, &cfg, now) else {
        return (Verdict::StalePrice, None);
    };
    // 3. Weekend: needs a fresh Friday reference and a fresh snapshot of this
    //    weekend's mark, within the band.
    let Some(reference) = pyth.filter(|o| rules::age(now, o.timestamp) <= cfg.ref_max_age) else {
        return (Verdict::NoReference, None);
    };
    let Some(snap) = storage::mark(env, token)
        .filter(|s| s.window == window && rules::age(now, s.timestamp) <= cfg.mark_max_age)
    else {
        return (Verdict::StaleMark, None);
    };
    let (verdict, price) = banded(&cfg, snap.price, reference.price);
    (
        verdict,
        price.map(|price| PriceData {
            price,
            timestamp: snap.timestamp,
        }),
    )
}
