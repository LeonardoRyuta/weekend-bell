//! # wb_grader: an on-chain report card for Weekend Bell
//!
//! Anyone can call [`WbGrader::grade`] on a **settled** Weekend Bell market. The
//! grader reads the market from the bell itself and stores, once and immutably:
//!
//! - the Friday reference (Friday's close), the closing forecast and Monday's
//!   verified open, all as 7-decimal prices;
//! - `|forecast − open|` and `|Friday close − open|` in bps of the Friday close;
//! - whether the forecast was strictly closer to the open than Friday's close;
//! - whether the market traded at all. A market with no trades is graded but
//!   **not scored**: its forecast is only the prior the market was opened with.
//!
//! [`WbGrader::record`] returns a symbol's running tally and
//! [`WbGrader::scorecard`] the tally over every symbol.
//!
//! **The closing forecast** is the market's last mark before trading closed:
//! - a market that traded: the point of the bell's SEP-40 mark history at the
//!   market's `last_trade_ts` (`price(Other(symbol), last_trade_ts)`, which must
//!   carry exactly that timestamp). Trading stops at `close_ts`, so this is the
//!   mark the market closed on. Needs Weekend Bell v3 (v2 kept no history);
//! - a market that never traded: `implied_open(market_id)`, the mark of its
//!   untouched prior (no positions exist, so claims cannot have changed it).
//!
//! `implied_open` is **not** used for traded markets: claims reduce the market's
//! outstanding shares after settlement, which moves it.
//!
//! **No admin.** The bells it accepts are fixed at deploy, so a fake "bell"
//! cannot write grades. Nothing can be changed or deleted after deploy.

#![no_std]

#[cfg(test)]
extern crate std;

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error, vec,
    Address, Env, IntoVal, InvokeError, Map, Symbol, TryFromVal, Val, Vec,
};

#[cfg(test)]
mod test;

/// Prices are compared with 7 decimals (Weekend Bell's `decimals()`), or more if
/// the feed's exponent is finer.
pub const DECIMALS: u32 = 7;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// The bell is not one of the bells fixed at deploy.
    UnknownBell = 1,
    /// The bell has no such market.
    NotFound = 2,
    /// The market is not settled (still open, or voided).
    NotSettled = 3,
    /// A demo replay market (its outcome was public while it traded).
    Replay = 4,
    /// The market traded, but its closing mark is not readable from the bell's
    /// mark history (a v2 bell, a market too small to feed marks, or the history
    /// has rolled past it).
    ForecastUnavailable = 5,
    /// The bell returned a market this grader cannot read.
    BadMarket = 6,
    /// Constructor: the bell list is empty or has duplicates.
    BadParams = 7,
}

/// Weekend Bell's market status (same XDR shape).
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum BellStatus {
    Open,
    Settled,
    Voided,
}

/// SEP-40 asset (same XDR shape as Weekend Bell's).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

/// SEP-40 price record (same XDR shape as Weekend Bell's).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

/// One graded market. Prices have 7 decimals.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Grade {
    pub bell: Address,
    pub market_id: u32,
    pub symbol: Symbol,
    /// 2 or 3: the bell's interface version (v3 markets carry `settle_ts_us`).
    pub bell_version: u32,
    /// Friday reference message time (µs).
    pub ref_ts_us: u64,
    /// Monday open message time (µs).
    pub open_ts_us: u64,
    /// Trading cutoff (unix s).
    pub close_ts: u64,
    /// Time of the price the market settled on (µs). Differs from `open_ts_us`
    /// only for a v3 `settle_late` (`open_ts_us + 300 s`).
    pub settle_ts_us: u64,
    /// Friday close (the market's verified reference).
    pub ref_price: i128,
    /// The closing forecast (see the crate docs).
    pub forecast: i128,
    /// Timestamp of the forecast mark (unix s).
    pub forecast_ts: u64,
    /// Monday's verified open.
    pub open_price: i128,
    /// Forecast move vs Friday close, bps (floor).
    pub forecast_bps: i128,
    /// Actual move vs Friday close, bps (floor; Weekend Bell's `gap_bps`).
    pub gap_bps: i128,
    /// `floor(|forecast − open| · 1e4 / ref)`.
    pub forecast_err_bps: i128,
    /// `floor(|ref − open| · 1e4 / ref)`.
    pub close_err_bps: i128,
    /// `|forecast − open| < |ref − open|` (strict, exact prices).
    pub beat_close: bool,
    /// The market traded at least once.
    pub traded: bool,
    /// Counted in the tally (= `traded`).
    pub scored: bool,
    /// Ledger time of grading (unix s).
    pub graded_at: u64,
}

/// Running tally for a symbol (or all symbols).
#[contracttype]
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct Record {
    /// Markets graded (scored or not).
    pub graded: u32,
    /// Markets scored (they traded).
    pub scored: u32,
    /// Scored markets where the forecast beat Friday's close.
    pub wins: u32,
    pub sum_forecast_err_bps: i128,
    pub sum_close_err_bps: i128,
    /// `sum / scored` (floor); 0 when nothing is scored.
    pub mean_forecast_err_bps: i128,
    pub mean_close_err_bps: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct GradeKey {
    pub bell: Address,
    pub market_id: u32,
}

#[contracttype]
enum Key {
    Bells,
    Grade(GradeKey),
    Record(Symbol),
    Total,
    Index(Symbol),
    Symbols,
}

/// One per new grade. Topics `("wbg", "grade", bell, market_id)`.
#[contractevent(topics = ["wbg", "grade"])]
pub struct Graded {
    #[topic]
    pub bell: Address,
    #[topic]
    pub market_id: u32,
    pub symbol: Symbol,
    pub open_ts_us: u64,
    pub ref_price: i128,
    pub forecast: i128,
    pub open_price: i128,
    pub forecast_err_bps: i128,
    pub close_err_bps: i128,
    pub beat_close: bool,
    pub scored: bool,
}

#[contract]
pub struct WbGrader;

#[contractimpl]
impl WbGrader {
    /// Fixes the bells whose markets can be graded. No admin; nothing to change later.
    pub fn __constructor(env: Env, bells: Vec<Address>) {
        if bells.is_empty() {
            panic_with_error!(&env, Error::BadParams);
        }
        for (i, a) in bells.iter().enumerate() {
            if bells.first_index_of(&a) != Some(i as u32) {
                panic_with_error!(&env, Error::BadParams);
            }
        }
        env.storage().instance().set(&Key::Bells, &bells);
        bump_instance(&env);
    }

    /// Grades a settled market of an accepted bell. Permissionless and idempotent:
    /// a market already graded returns its stored grade and changes nothing.
    pub fn grade(env: Env, bell: Address, market_id: u32) -> Result<Grade, Error> {
        if !Self::bells(env.clone()).contains(&bell) {
            return Err(Error::UnknownBell);
        }
        let key = Key::Grade(GradeKey {
            bell: bell.clone(),
            market_id,
        });
        if let Some(g) = env.storage().persistent().get::<_, Grade>(&key) {
            return Ok(g);
        }
        let g = compute(&env, &bell, market_id)?;
        env.storage().persistent().set(&key, &g);
        bump(&env, &key);

        let rkey = Key::Record(g.symbol.clone());
        let mut rec: Record = env.storage().persistent().get(&rkey).unwrap_or_default();
        let mut total: Record = env
            .storage()
            .persistent()
            .get(&Key::Total)
            .unwrap_or_default();
        add(&mut rec, &g);
        add(&mut total, &g);
        env.storage().persistent().set(&rkey, &rec);
        env.storage().persistent().set(&Key::Total, &total);
        bump(&env, &rkey);
        bump(&env, &Key::Total);

        let ikey = Key::Index(g.symbol.clone());
        let mut idx: Vec<GradeKey> = env
            .storage()
            .persistent()
            .get(&ikey)
            .unwrap_or(Vec::new(&env));
        idx.push_back(GradeKey {
            bell: bell.clone(),
            market_id,
        });
        env.storage().persistent().set(&ikey, &idx);
        bump(&env, &ikey);
        let mut syms: Vec<Symbol> = env
            .storage()
            .persistent()
            .get(&Key::Symbols)
            .unwrap_or(Vec::new(&env));
        if !syms.contains(&g.symbol) {
            syms.push_back(g.symbol.clone());
            env.storage().persistent().set(&Key::Symbols, &syms);
        }
        bump(&env, &Key::Symbols);
        bump_instance(&env);

        Graded {
            bell,
            market_id,
            symbol: g.symbol.clone(),
            open_ts_us: g.open_ts_us,
            ref_price: g.ref_price,
            forecast: g.forecast,
            open_price: g.open_price,
            forecast_err_bps: g.forecast_err_bps,
            close_err_bps: g.close_err_bps,
            beat_close: g.beat_close,
            scored: g.scored,
        }
        .publish(&env);
        Ok(g)
    }

    /// The stored grade of a market, if graded.
    pub fn grade_of(env: Env, bell: Address, market_id: u32) -> Option<Grade> {
        env.storage()
            .persistent()
            .get(&Key::Grade(GradeKey { bell, market_id }))
    }

    /// A symbol's running tally (all zeros if none graded).
    pub fn record(env: Env, symbol: Symbol) -> Record {
        with_means(
            env.storage()
                .persistent()
                .get(&Key::Record(symbol))
                .unwrap_or_default(),
        )
    }

    /// The tally over every symbol.
    pub fn scorecard(env: Env) -> Record {
        with_means(
            env.storage()
                .persistent()
                .get(&Key::Total)
                .unwrap_or_default(),
        )
    }

    /// A symbol's grades, oldest first.
    pub fn grades(env: Env, symbol: Symbol) -> Vec<Grade> {
        let idx: Vec<GradeKey> = env
            .storage()
            .persistent()
            .get(&Key::Index(symbol))
            .unwrap_or(Vec::new(&env));
        let mut out = Vec::new(&env);
        for k in idx.iter() {
            if let Some(g) = env.storage().persistent().get(&Key::Grade(k)) {
                out.push_back(g);
            }
        }
        out
    }

    /// Symbols graded so far, in first-graded order.
    pub fn symbols(env: Env) -> Vec<Symbol> {
        env.storage()
            .persistent()
            .get(&Key::Symbols)
            .unwrap_or(Vec::new(&env))
    }

    /// The bells fixed at deploy.
    pub fn bells(env: Env) -> Vec<Address> {
        env.storage()
            .instance()
            .get(&Key::Bells)
            .unwrap_or(Vec::new(&env))
    }
}

// ----- grading -----

fn compute(env: &Env, bell: &Address, market_id: u32) -> Result<Grade, Error> {
    let m: Map<Symbol, Val> = call(env, bell, "get_market", vec![env, market_id.into_val(env)])
        .map_err(|_| Error::NotFound)?;
    let status: BellStatus = field(env, &m, "status")?;
    if status != BellStatus::Settled {
        return Err(Error::NotSettled);
    }
    if field::<bool>(env, &m, "replay")? {
        return Err(Error::Replay);
    }
    let symbol: Symbol = field(env, &m, "symbol")?;
    let exponent: i32 = field(env, &m, "exponent")?;
    let ref_mantissa: i64 = field(env, &m, "ref_price")?;
    let open_mantissa: i64 = field(env, &m, "open_price")?;
    let ref_ts_us: u64 = field(env, &m, "ref_ts_us")?;
    let open_ts_us: u64 = field(env, &m, "open_ts_us")?;
    let close_ts: u64 = field(env, &m, "close_ts")?;
    let created_at: u64 = field(env, &m, "created_at")?;
    let last_trade_ts: u64 = field(env, &m, "last_trade_ts")?;
    let shares: Vec<i128> = field(env, &m, "shares")?;
    let (bell_version, settle_ts_us) = match m.get(Symbol::new(env, "settle_ts_us")) {
        Some(v) => (3, u64::try_from_val(env, &v).map_err(|_| Error::BadMarket)?),
        None => (2, open_ts_us),
    };
    if ref_mantissa <= 0 || open_mantissa <= 0 || !(-18..=0).contains(&exponent) {
        return Err(Error::BadMarket);
    }

    // A trade moves `last_trade_ts` off `created_at`; shares left over also prove
    // one (a trade in the creation second itself).
    let traded = last_trade_ts != created_at || shares.iter().any(|s| s != 0);
    let (forecast, forecast_ts) = if traded {
        if bell_version < 3 {
            return Err(Error::ForecastUnavailable);
        }
        let p: Option<PriceData> = call(
            env,
            bell,
            "price",
            vec![
                env,
                Asset::Other(symbol.clone()).into_val(env),
                last_trade_ts.into_val(env),
            ],
        )
        .map_err(|_| Error::ForecastUnavailable)?;
        match p {
            Some(p) if p.timestamp == last_trade_ts && p.price > 0 => (p.price, p.timestamp),
            _ => return Err(Error::ForecastUnavailable),
        }
    } else {
        let p: i128 = call(
            env,
            bell,
            "implied_open",
            vec![env, market_id.into_val(env)],
        )
        .map_err(|_| Error::BadMarket)?;
        (p, created_at)
    };

    let s = Scores::of(ref_mantissa, open_mantissa, exponent, forecast);
    Ok(Grade {
        bell: bell.clone(),
        market_id,
        symbol,
        bell_version,
        ref_ts_us,
        open_ts_us,
        close_ts,
        settle_ts_us,
        ref_price: to_decimals(ref_mantissa as i128, exponent),
        forecast,
        forecast_ts,
        open_price: to_decimals(open_mantissa as i128, exponent),
        forecast_bps: s.forecast_bps,
        gap_bps: s.gap_bps,
        forecast_err_bps: s.forecast_err_bps,
        close_err_bps: s.close_err_bps,
        beat_close: s.beat_close,
        traded,
        scored: traded,
        graded_at: env.ledger().timestamp(),
    })
}

/// The error math, in a common exact scale: `max(7, −exponent)` decimals.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Scores {
    pub forecast_bps: i128,
    pub gap_bps: i128,
    pub forecast_err_bps: i128,
    pub close_err_bps: i128,
    pub beat_close: bool,
}

impl Scores {
    /// `ref_mantissa` and `open_mantissa` in `exponent` (both > 0); `forecast`
    /// with 7 decimals.
    pub fn of(ref_mantissa: i64, open_mantissa: i64, exponent: i32, forecast: i128) -> Self {
        let scale = (DECIMALS as i32).max(-exponent);
        let up = |mantissa: i64| mantissa as i128 * 10i128.pow((scale + exponent) as u32);
        let r = up(ref_mantissa);
        let o = up(open_mantissa);
        let f = forecast * 10i128.pow((scale - DECIMALS as i32) as u32);
        let fe = (f - o).abs();
        let ce = (r - o).abs();
        Scores {
            forecast_bps: ((f - r) * 10_000).div_euclid(r),
            gap_bps: ((o - r) * 10_000).div_euclid(r),
            forecast_err_bps: fe * 10_000 / r,
            close_err_bps: ce * 10_000 / r,
            beat_close: fe < ce,
        }
    }
}

/// Weekend Bell's `to_decimals`: a mantissa in `exponent` as a 7-decimal price.
fn to_decimals(mantissa: i128, exponent: i32) -> i128 {
    let shift = DECIMALS as i32 + exponent;
    if shift >= 0 {
        mantissa * 10i128.pow(shift as u32)
    } else {
        mantissa / 10i128.pow((-shift) as u32)
    }
}

fn add(r: &mut Record, g: &Grade) {
    r.graded += 1;
    if g.scored {
        r.scored += 1;
        r.wins += g.beat_close as u32;
        r.sum_forecast_err_bps += g.forecast_err_bps;
        r.sum_close_err_bps += g.close_err_bps;
    }
}

fn with_means(mut r: Record) -> Record {
    if r.scored > 0 {
        r.mean_forecast_err_bps = r.sum_forecast_err_bps / r.scored as i128;
        r.mean_close_err_bps = r.sum_close_err_bps / r.scored as i128;
    }
    r
}

// ----- plumbing -----

/// Calls the bell; any failure (a missing function, a contract error, a value of
/// the wrong shape) is `Err(())`.
fn call<T: TryFromVal<Env, Val>>(
    env: &Env,
    bell: &Address,
    func: &str,
    args: Vec<Val>,
) -> Result<T, ()> {
    match env.try_invoke_contract::<Val, InvokeError>(bell, &Symbol::new(env, func), args) {
        Ok(Ok(v)) => T::try_from_val(env, &v).map_err(|_| ()),
        _ => Err(()),
    }
}

fn field<T: TryFromVal<Env, Val>>(env: &Env, m: &Map<Symbol, Val>, name: &str) -> Result<T, Error> {
    let v = m.get(Symbol::new(env, name)).ok_or(Error::BadMarket)?;
    T::try_from_val(env, &v).map_err(|_| Error::BadMarket)
}

fn bump(env: &Env, key: &Key) {
    let max = env.storage().max_ttl();
    env.storage().persistent().extend_ttl(key, max / 2, max);
}

fn bump_instance(env: &Env) {
    let max = env.storage().max_ttl();
    env.storage().instance().extend_ttl(max / 2, max);
}
