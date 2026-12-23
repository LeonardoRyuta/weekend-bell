//! v2.2: the cost-of-corruption check. Reads Weekend Bell (the weekend-mark oracle)
//! for the live market of a symbol and for `mark_cost`, the capital of the cheapest
//! single trade that moves the forecast by a given number of bps.
//!
//! What `mark_cost` measures, honestly: the **capital** a trade needs to move the
//! forecast, not a loss. LMSR is path-independent, so a trade sold back at once loses
//! only fees; since v2.1 that does not move the guard (a trade in the same
//! transaction has no weight in the 5-minute average). To move the guard by a full
//! step a push has to be **held in the open** for the whole averaging period, where
//! anyone can trade against it. So `cost` is the capital an attacker must put at risk
//! for one step, and the check asks that it be at least what the step could extract
//! (times a safety factor). Whether the attacker actually loses it depends on someone
//! correcting the push; that is why the safety factor exists.

use soroban_sdk::{contracttype, vec, Address, Env, IntoVal, Map, Symbol, TryFromVal, Val, Vec};

use crate::{rules, CocConfig, CocQuote};

/// Newest Weekend Bell markets scanned for the symbol's live market.
pub const MARKET_SCAN: u32 = 16;
/// Weekend Bell `LASTPRICE_MIN_B`: a market with a smaller `b` never feeds the mark.
pub const BELL_MIN_B: i128 = 100_000_000;

/// Weekend Bell's `MarkCost` (same XDR shape: a map with these field names).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BellMarkCost {
    pub bucket: u32,
    pub shares: i128,
    pub cost: i128,
    pub mark_before: i128,
    pub mark_after: i128,
}

/// The id of the market that makes `symbol`'s weekend mark: the newest of the last
/// `MARKET_SCAN` markets with that symbol that is not a replay and has
/// `b ≥ BELL_MIN_B` (exactly the markets Weekend Bell lets write the mark history;
/// the newest such market is the symbol's latest). `None` if there is none, or it is
/// no longer open (settled or voided), or the oracle cannot be read.
pub fn live_market(env: &Env, bell: &Address, symbol: &Symbol) -> Option<u32> {
    let count: u32 = match env.try_invoke_contract::<u32, soroban_sdk::Error>(
        bell,
        &Symbol::new(env, "market_count"),
        Vec::new(env),
    ) {
        Ok(Ok(n)) => n,
        _ => return None,
    };
    let (k_symbol, k_replay, k_b, k_status) = (
        Symbol::new(env, "symbol"),
        Symbol::new(env, "replay"),
        Symbol::new(env, "b"),
        Symbol::new(env, "status"),
    );
    let mut id = count;
    while id > count.saturating_sub(MARKET_SCAN) {
        id -= 1;
        let Ok(Ok(m)) = env.try_invoke_contract::<Map<Symbol, Val>, soroban_sdk::Error>(
            bell,
            &Symbol::new(env, "get_market"),
            vec![env, id.into_val(env)],
        ) else {
            return None;
        };
        let field = |k: &Symbol| m.get(k.clone());
        let sym = field(&k_symbol).and_then(|v| Symbol::try_from_val(env, &v).ok());
        if sym.as_ref() != Some(symbol) {
            continue;
        }
        let replay = field(&k_replay).and_then(|v| bool::try_from_val(env, &v).ok());
        let b = field(&k_b).and_then(|v| i128::try_from_val(env, &v).ok());
        if replay != Some(false) || b.is_none_or(|b| b < BELL_MIN_B) {
            continue;
        }
        // `Status` is a unit enum: `Vec[Symbol("Open")]` while it trades.
        let open = field(&k_status)
            .and_then(|v| Vec::<Val>::try_from_val(env, &v).ok())
            .and_then(|v| v.get(0))
            .and_then(|v| Symbol::try_from_val(env, &v).ok())
            == Some(Symbol::new(env, "Open"));
        return if open { Some(id) } else { None };
    }
    None
}

/// Weekend Bell `mark_cost(market_id, target_bps).cost`; `None` on any error
/// (`Unreachable` near the outer bucket, a bad market).
fn mark_cost(env: &Env, bell: &Address, market_id: u32, target_bps: i32) -> Option<i128> {
    match env.try_invoke_contract::<BellMarkCost, soroban_sdk::Error>(
        bell,
        &Symbol::new(env, "mark_cost"),
        vec![env, market_id.into_val(env), target_bps.into_val(env)],
    ) {
        Ok(Ok(c)) if c.cost > 0 => Some(c.cost),
        _ => None,
    }
}

/// The check for `c` at one step of `step_bps`: the cheaper of an up and a down move
/// (one may be `Unreachable`, e.g. when the forecast is near its outer bucket; the
/// other is then used). `None` if there is no live market or both directions fail.
pub fn quote(env: &Env, bell: &Address, c: &CocConfig, step_bps: u32) -> Option<CocQuote> {
    let market_id = live_market(env, bell, &c.symbol)?;
    let x = step_bps as i32;
    let cost = match (
        mark_cost(env, bell, market_id, x),
        mark_cost(env, bell, market_id, -x),
    ) {
        (Some(u), Some(d)) => u.min(d),
        (Some(u), None) => u,
        (None, Some(d)) => d,
        (None, None) => return None,
    };
    let required = rules::coc_required(c.secured, c.ltv_bps, step_bps, c.safety_bps);
    Some(CocQuote {
        market_id,
        step_bps,
        cost,
        required,
        capacity: rules::coc_capacity(cost, step_bps, c.safety_bps),
        ok: required <= cost,
    })
}

/// `set_coc` validation.
pub fn valid(c: &CocConfig) -> bool {
    c.secured > 0
        && c.secured <= rules::MAX_SECURED
        && (1..=10_000).contains(&c.ltv_bps)
        && rules::SAFETY_RANGE.contains(&c.safety_bps)
}
