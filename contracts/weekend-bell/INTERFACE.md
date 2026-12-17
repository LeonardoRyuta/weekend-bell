# weekend_bell: interface as built (v2)

- **Crate:** `weekend_bell`, soroban-sdk 30.0.0.
- **Wasm:** `contracts/weekend-bell/dist/weekend_bell.wasm`. Its sha256 is in `dist/weekend_bell.wasm.sha256`.
- **Scope:** this follows SPEC.md, plus the fixes from the security review (`docs/REVIEW_CONTRACT.md`). See **v2 changes** and **Deviations**.

## Keeper checklist (v2)
1. **Deploy:** `--admin <G> --token <SAC> --pyth CAYFT5JE3UQTKT4Q6ZOZK4FXVYVT6RE3MFC7STA4UB6WAEGBT65MRU52`.
2. **Register each symbol once, as admin:**
   - `set_feed --symbol TSLA --feed_id 1435`
   - `set_feed --symbol QQQ --feed_id 1363`
   - `set_feed --symbol VOO --feed_id 1472`
3. **`create_market` needs the admin's signature**, plus the funder's if the funder is a different address. Simplest: funder = admin.
4. **Live markets:** `--replay false`, with `close_ts <= open_ts_us/1e6` and `open_ts_us - ref_ts_us <= 4 days`.
   **Demo replays:** `--replay true`, and the open may be in the past.
5. **`--min_publishers`** can be omitted; it defaults to 3. Use 2 for QQQ_2026-01-12, whose open had 2 publishers.
6. **Both timestamps must be multiples of 200_000 µs.** `close_ts` must be in the future and at most 30 days ahead. `open_ts_us` must be at most `close_ts + 7 days`.

## Units
- Collateral is a SAC token with 7 decimals.
- **Shares are i128 in token base units.** 10_000_000 units = 1 share, which pays 1 token.
  - A winning position of `n` units pays `n` base units.
  - Example: `[0,0,0,0,0,0,0,500000000,0,0,0]` is 50 shares of bucket 7.
- `b` is in base units, within `[1e7, 1e15]`.
  - Only markets with `b >= 1e8` (10 tokens) feed `lastprice`.
- `odds` are scaled by 1e7.
- `implied_open` and `lastprice` are prices with 7 decimals, and never negative.
- Market ids start at 0. `market_count()` = next id.

## Functions
```rust
__constructor(admin: Address, token: Address, pyth: Address)
// admin
set_feed(symbol: Symbol, feed_id: u32)                       // admin auth; event ("wb","feed",symbol)
set_verifier(pyth: Address)                                   // admin auth; event ("wb","verifier")
// lifecycle
create_market(funder: Address, symbol: Symbol, feed_id: u32, ref_payload: Bytes, ref_ts_us: u64,
              open_ts_us: u64, close_ts: u64, b: i128, fee_bps: u32,
              edges_bps: Vec<i32>, prior_bps: Vec<u32>,
              replay: bool, min_publishers: Option<u32>) -> Result<u32, Error>   // admin + funder auth
buy(user: Address, market_id: u32, shares: Vec<i128>, max_cost: i128) -> Result<i128, Error>      // total paid incl. fee
sell(user: Address, market_id: u32, shares: Vec<i128>, min_return: i128) -> Result<i128, Error>   // net received
settle(market_id: u32, open_payload: Bytes) -> Result<u32, Error>                                 // winning bucket
claim(user: Address, market_id: u32) -> Result<i128, Error>
void_market(market_id: u32) -> Result<(), Error>
refund(user: Address, market_id: u32) -> Result<i128, Error>
withdraw_funder(market_id: u32) -> Result<i128, Error>
// read-only
get_market(market_id: u32) -> Market                // NotFound (#1) if missing
market_count() -> u32
admin() -> Address
verifier() -> Address
feed_of(symbol: Symbol) -> Option<u32>
odds(market_id: u32) -> Vec<i128>
quote_buy(market_id: u32, shares: Vec<i128>) -> Result<i128, Error>    // incl. fee
quote_sell(market_id: u32, shares: Vec<i128>) -> Result<i128, Error>   // net of fee
position(market_id: u32, user: Address) -> Vec<i128>                  // 11 zeros if none; NotFound if no market
implied_open(market_id: u32) -> i128
decimals() -> u32                                    // 7
lastprice(asset: Asset) -> Option<PriceData>
```
On the CLI, `min_publishers` can be left out, which means `None`.

**Auth**
- `create_market` needs the admin, and the funder too if it is a different address.
- `set_feed` and `set_verifier` need the admin.
- `buy`, `sell`, `claim` and `refund` need the user.
- `settle`, `void_market` and `withdraw_funder` are permissionless. `withdraw_funder` pays only `market.funder`.

### Rules
- **create_market** (`BadParams` unless stated otherwise)
  - Both timestamps are on the 200 ms grid, and `ref_ts_us < open_ts_us <= ref_ts_us + 4d`.
  - `now < close_ts <= now + 30d`, and `open_ts_us <= (close_ts + 7d)·1e6`.
  - If `!replay`, then also `close_ts·1e6 <= open_ts_us`.
  - `b` is in range and `fee_bps <= 1000`.
  - `edges_bps`: 10 values, strictly increasing, each within ±10000.
  - `prior_bps`: 11 values, each at least 1, summing to 10000.
  - `feed_of(symbol) == feed_id`, otherwise `UnknownSymbol`.
  - The reference must verify and carry exactly `ref_ts_us`, channel 3, the feed and session 0. Its price must be above 0 and its exponent within `[-18, 0]`.
  - The deposit is `ceil(b·ln(1/min p)) + 1`.
  - `Latest(symbol)` is updated only for non-replay markets with `b >= 1e8`.
- **buy / sell**
  - Need `Open` and `now < close_ts`, otherwise `TradingClosed`.
  - The trade vector has 11 entries, each in `[0, 1e18]`, not all zero.
  - A sell needs at least that many shares held per bucket, otherwise `InsufficientPosition`.
  - Cost is `ceil(b·ΔLSE) + 1`. Proceeds are `floor(b·ΔLSE) − 1`, never below 0.
  - The fee is `ceil(amount·fee_bps/1e4)`.
  - Solvency `collateral >= max s_i` is asserted, otherwise `Insolvent`.
  - The trade updates `last_trade_ts`. A position that reaches all zeros is deleted.
- **settle**
  - Needs `Open` (otherwise `AlreadySettled`) and `now >= close_ts` (otherwise `TooEarly`).
  - The message must verify, then is checked in this order:
    1. timestamp `== open_ts_us`, else `WrongTimestamp`
    2. channel 3, else `WrongChannel`
    3. feed, else `WrongFeed`
    4. session 0, else `WrongSession`
    5. `publisherCount >= min_publishers`, else `TooFewPublishers`
    6. price above 0 and exponent within `[-18, 0]`, else `BadPayload`
  - If the open's exponent differs from the reference's, both prices are compared in a common scale. `open_price` is stored in the reference's exponent.
  - `gap = floor((open − ref)·1e4/ref)`, and `winning = #{edges <= gap}`.
- **claim:** needs `Settled`. Pays `position[winning]` and deletes the position. A zero position gives `NothingToClaim`.
- **void_market**
  - Needs `Open` (otherwise `AlreadySettled`) and `now >= max(open_ts_us/1e6, close_ts) + 72h` (otherwise `TooEarly`). The sum saturates, so it cannot overflow.
  - Freezes the prices `p_i` (1e18) at the final state.
  - Reserves `min(collateral, ceil(Σ s_i·p_i))`.
- **refund**
  - Needs `Voided`, otherwise `NotVoided`. An empty position gives `NothingToClaim`.
  - Pays `min(reserved, floor(Σ pos_i·p_i))` and deletes the position.
  - When the last outstanding shares are refunded, the rounding dust is released to the funder.
- **withdraw_funder**
  - Needs a status other than `Open`, otherwise `NotSettled`.
  - After settlement: `collateral − s_winning + fees`.
  - After a void: `collateral − reserved + fees`.
  - It can be called again and pays only new amounts.
- **lastprice(Other(symbol))**
  - Returns the implied open of the newest live market for `symbol`, if that market is `Open`, not a replay, and has `b >= 1e8`. Otherwise `None`.
  - `timestamp` = the market's `last_trade_ts`, or `created_at` if it has not traded.
  - `Stellar(_)` always gives `None`.

## Types
```rust
enum Status { Open, Settled, Voided }
struct Market { id: u32, symbol: Symbol, feed_id: u32, funder: Address, ref_ts_us: u64, ref_price: i64,
  exponent: i32, open_ts_us: u64, close_ts: u64, b: i128, fee_bps: u32, edges_bps: Vec<i32>,
  prior_bps: Vec<u32>, shares: Vec<i128>, collateral: i128, fees: i128, deposit: i128,
  status: Status, open_price: i64, winning: u32,
  replay: bool, min_publishers: u32, created_at: u64, last_trade_ts: u64 }   // last four new in v2
struct PriceData { price: i128, timestamp: u64 }
enum Asset { Stellar(Address), Other(Symbol) }
```
`Market` is encoded as an XDR map keyed by field name, so clients look fields up by name.

## Errors (u32)
- 1 NotFound
- 2 TradingClosed
- 3 Slippage
- 4 BadPayload
- 5 WrongTimestamp
- 6 WrongFeed
- 7 WrongSession
- 8 WrongChannel
- 9 NotSettled
- 10 AlreadySettled
- 11 TooEarly
- 12 NothingToClaim
- 13 BadParams
- 14 InsufficientPosition
- 15 Insolvent
- 16 NotVoided
- **17 UnknownSymbol** (new in v2)
- **18 TooFewPublishers** (new in v2)

## Events
- Topics are `["wb", <name>, market_id]`. The admin events are the exceptions: `["wb","feed",symbol]` and `["wb","verifier"]`.
- The data is a map of the named fields.

| name | data fields |
|---|---|
| `create` | funder, symbol, feed_id, ref_price, open_ts_us, close_ts, b, deposit, **replay** |
| `buy` | user, shares, cost (ex-fee), fee, total |
| `sell` | user, shares, proceeds (gross), fee, net |
| `settle` | open_price, gap_bps (i128), winning |
| `claim` | user, payout |
| `void` | collateral, **reserved, prices** (1e18) |
| `refund` | user, amount |
| `withdraw` | funder, amount |
| `feed` | feed_id |
| `verifier` | old, new |

## v2 changes (security review fixes)
- **C1 (void refunds could be gamed):**
  - Refunds now pay each position at the prices frozen at void time: `floor(Σ pos_i·p_i)`.
  - This is linear in shares, so splitting a strategy across addresses gains nothing, and the order of refunds does not matter.
  - `reserved` = `ceil(Σ s_i·p_i)` is set aside at void, and the funder gets the rest.
  - `net_paid` and the liability tracking are gone. `Position` is now just a `Vec<i128>`.
  - Regression tests: `test/review.rs::c1_*`. The review's two-address attack now loses 69.9 tokens in fees, and the honest trader is refunded at her mark.
- **H1 (lastprice hijack and fake markets):**
  - `create_market` needs the admin's auth.
  - A `set_feed` registry ties each symbol to its feed (`UnknownSymbol`).
  - Edges are bounded to ±10000 bps.
  - Only markets with `b >= 1e8` and `replay == false` feed `lastprice`.
  - `implied_open` is clamped at 0 or above.
- **M1 (trading after the outcome is public):**
  - New `replay` flag. Non-replay markets must close before the open, with `open − ref <= 4 days`.
  - Replay markets are admin-only, flagged in the `Market` record and the `create` event, and never feed `lastprice`.
- **M2 (markets that can never settle):**
  - `set_verifier` lets the admin replace the verifier, and emits an event.
  - Exponent changes are normalised instead of rejected.
  - Timestamps must be on the 200 ms grid.
  - An open with no price, or with too few publishers, still cannot settle; the market voids, which is now fair.
- **M3 (overflow lock-up):** the void deadline uses `saturating_add`, `close_ts <= now + 30d`, and `open_ts_us <= close_ts + 7d`.
- **Lows:**
  - L1: the instance TTL is extended by every state-changing call, and market and position writes extend their own TTLs.
  - L3: `lastprice.timestamp` is now the market's `last_trade_ts`.
  - L4: `min_publishers` is stored per market (default 3) and checked against the open message.
  - L5: empty positions are deleted.
  - L6: `position` returns `NotFound` for a market that does not exist.
  - L7: the edge bounds remove the `implied_open` overflow.
- **Signature changes:**
  - `create_market` gains `replay: bool, min_publishers: Option<u32>` at the end.
  - New functions: `set_feed`, `set_verifier`, `verifier`, `feed_of`.

## Deviations from SPEC.md
1. **Replay markets:** `replay = true` allows an open in the past and skips `close_ts·1e6 <= open_ts_us`. Non-replay markets enforce the SPEC rule.
2. **Void deadline** is `max(open_ts, close_ts) + 72h`. Otherwise a replay market could be voided as soon as it was created.
3. **Claim pays `position[winning]` base units**, because shares are already in base units.
4. **Verifier errors become `BadPayload` (#4).** The verifier is called with `try_invoke_contract`, because Pyth's error codes clash with ours.
5. **Rounding guard:** a buy costs 1 extra base unit and a sell returns 1 fewer. The deposit includes the same guard.
6. **Parser coverage:** the parser accepts property ids 0–13 as `pyth-lazer-protocol` defines them. Anything else gives `BadPayload`.
7. **Void refunds at the mark:**
   - Refunds follow the review's recommended fix, not the SPEC's "net paid". A trader is refunded at the frozen mark, which can be more or less than what they paid.
   - **Remaining risk** (accepted in the review): a trader who holds a large one-sided position through close can get up to `b·ln(1/p_min)` of the deposit back at the mark in a void. They carry full outcome risk if the market settles, so this pays only if a void is foreseeable.
8. **min_publishers** is checked on the open message only, not the reference. The reference's publisherCount is not checked.
9. **Replay markets can still be traded by someone who knows the outcome**, because it is public. That is why they are admin-only and labelled, and why they never feed `lastprice`. Use small `b` for demos.
