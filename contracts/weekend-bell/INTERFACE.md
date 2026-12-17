# weekend_bell: interface as built

Crate `weekend_bell`, soroban-sdk 30.0.0. Wasm: `contracts/target/wasm32v1-none/release/weekend_bell.wasm`.
This follows SPEC.md. The differences are listed in **Deviations**.

## Units
- Collateral is a SAC token with 7 decimals.
- **Shares are i128 in token base units.** 10_000_000 share units = 1 whole share, and a whole share pays 1 token.
  - A winning position of `n` share units pays `n` token base units.
  - The keeper and web app should send share vectors such as `[0,0,0,0,0,0,0,500000000,0,0,0]` (50 shares in bucket 7).
- All costs and proceeds are in token base units.
- `b` is in token base units. It must be in `[1e7, 1e15]`, i.e. 1 to 1e8 tokens.
- `odds` are scaled by 1e7.
- `implied_open` and `lastprice` return prices with 7 decimals (`ref_price × 10^(7+exponent)`).
- Market ids start at **0**. `market_count()` = next id.

## Functions
```rust
__constructor(admin: Address, token: Address, pyth: Address)
create_market(funder: Address, symbol: Symbol, feed_id: u32, ref_payload: Bytes, ref_ts_us: u64,
              open_ts_us: u64, close_ts: u64, b: i128, fee_bps: u32,
              edges_bps: Vec<i32>, prior_bps: Vec<u32>) -> Result<u32, Error>
buy(user: Address, market_id: u32, shares: Vec<i128>, max_cost: i128) -> Result<i128, Error>      // total paid incl. fee
sell(user: Address, market_id: u32, shares: Vec<i128>, min_return: i128) -> Result<i128, Error>   // net received
settle(market_id: u32, open_payload: Bytes) -> Result<u32, Error>                                 // winning bucket
claim(user: Address, market_id: u32) -> Result<i128, Error>
void_market(market_id: u32) -> Result<(), Error>
refund(user: Address, market_id: u32) -> Result<i128, Error>
withdraw_funder(market_id: u32) -> Result<i128, Error>
// read-only
get_market(market_id: u32) -> Market                // panics with NotFound (#1) if missing
market_count() -> u32
admin() -> Address                                  // extra, informational
odds(market_id: u32) -> Vec<i128>
quote_buy(market_id: u32, shares: Vec<i128>) -> Result<i128, Error>    // incl. fee
quote_sell(market_id: u32, shares: Vec<i128>) -> Result<i128, Error>   // net of fee
position(market_id: u32, user: Address) -> Vec<i128>                  // 11 zeros if none
implied_open(market_id: u32) -> i128
decimals() -> u32                                    // 7
lastprice(asset: Asset) -> Option<PriceData>
```

Auth:
- `create_market` needs the funder's auth.
- `buy`, `sell`, `claim` and `refund` need the user's auth.
- `settle`, `void_market` and `withdraw_funder` are permissionless. `withdraw_funder` only ever pays `market.funder`.

### Validation and rules
- **create_market**
  - `ref_ts_us < open_ts_us` and `close_ts > ledger time`.
  - `b` must be in range. `fee_bps <= 1000`.
  - `edges_bps`: exactly 10 values, strictly increasing.
  - `prior_bps`: exactly 11 values, each at least 1, summing to 10000.
  - Any failure here gives `BadParams`.
  - The reference must verify through Pyth with these exact values: timestamp `ref_ts_us`, channel 3, feed `feed_id`, session 0. The price must be present and above 0, and the exponent must be present and in `[-18, 0]`.
  - The funder pays `deposit = ceil(b·ln(1/min p)) + 1`.
- **buy / sell**
  - Trading needs `status == Open` and `ledger time < close_ts`, otherwise `TradingClosed`.
  - The trade vector has 11 entries, each in `[0, 1e18]`, and is not all zeros, otherwise `BadParams`.
  - A sell needs at least that many shares held in each bucket, otherwise `InsufficientPosition`.
  - Cost is `ceil(b·ΔLSE) + 1`. Proceeds are `floor(b·ΔLSE) − 1`, and never go below 0.
  - The fee is `ceil(amount·fee_bps/10000)`. It is added to buys and taken from sells.
  - After every trade the contract asserts `collateral >= max_i shares_i`, otherwise `Insolvent`.
- **settle**
  - Fails with `AlreadySettled` unless the market is `Open`, and with `TooEarly` unless `ledger time >= close_ts`.
  - The message must verify, then is checked in this order:
    1. timestamp `== open_ts_us`, else `WrongTimestamp`
    2. channel 3, else `WrongChannel`
    3. feed, else `WrongFeed`
    4. session 0, else `WrongSession`
    5. price present and above 0, and exponent equal to the market's, else `BadPayload`
  - `gap_bps = floor((open − ref)·10000 / ref)`, and `winning = #{edges <= gap}`.
- **claim:** needs `Settled`, else `NotSettled`. Pays `position[winning]` and deletes the position. A zero position gives `NothingToClaim`.
- **void_market:** needs `Open`, else `AlreadySettled`. Needs `ledger time >= max(open_ts_us/1e6, close_ts) + 259200`, else `TooEarly`.
- **refund:** needs `Voided`, else `NotVoided`. Pays `min(net_paid, collateral)`, where `net_paid` is the gross buy cost minus the gross sell proceeds, without fees. If `net_paid <= 0` the error is `NothingToClaim`. The position is deleted.
- **withdraw_funder**
  - Needs the market not `Open`, else `NotSettled`.
  - After settlement it pays `collateral − shares[winning] + fees`. Winners stay fully reserved.
  - After a void it pays `fees + max(0, collateral − Σ_users max(0, net_paid))`. Refunds stay reserved.
  - It can be called again and pays only new amounts, usually 0.
- **lastprice(Other(symbol)):** returns the implied open of the newest market created for `symbol`, if that market is still `Open`. Otherwise `None`. `Stellar(_)` always gives `None`. `timestamp` is the ledger time.

## Types
```rust
enum Status { Open, Settled, Voided }
struct Market { id: u32, symbol: Symbol, feed_id: u32, funder: Address, ref_ts_us: u64, ref_price: i64,
  exponent: i32, open_ts_us: u64, close_ts: u64, b: i128, fee_bps: u32, edges_bps: Vec<i32>,
  prior_bps: Vec<u32>, shares: Vec<i128>, collateral: i128, fees: i128, deposit: i128,
  status: Status, open_price: i64, winning: u32 }
struct PriceData { price: i128, timestamp: u64 }
enum Asset { Stellar(Address), Other(Symbol) }
```
- `shares` holds the outstanding, unclaimed shares per bucket.
- `collateral` excludes fees, and goes down as claims, refunds and withdrawals are paid.
- `open_price` is 0 and `winning` is 99 until settled.

## Errors (u32)
1 NotFound, 2 TradingClosed, 3 Slippage, 4 BadPayload, 5 WrongTimestamp, 6 WrongFeed, 7 WrongSession,
8 WrongChannel, 9 NotSettled, 10 AlreadySettled, 11 TooEarly, 12 NothingToClaim, 13 BadParams,
14 InsufficientPosition, 15 Insolvent, 16 NotVoided.

## Events
Topics are `[Symbol "wb", Symbol <name>, u32 market_id]`. The data is a **map** keyed by the field names.

| name | data fields |
|---|---|
| `create` | funder, symbol, feed_id, ref_price, open_ts_us, close_ts, b, deposit |
| `buy` | user, shares, cost (ex-fee), fee, total |
| `sell` | user, shares, proceeds (gross), fee, net |
| `settle` | open_price, gap_bps (i128), winning |
| `claim` | user, payout |
| `void` | collateral |
| `refund` | user, amount (extra) |
| `withdraw` | funder, amount (extra) |

## Deviations from SPEC.md
1. **Replay-friendly time checks.** `create_market` does not require `close_ts·1e6 <= open_ts_us`. It requires only `ref_ts_us < open_ts_us` and `close_ts > now`, so archived weekends can be replayed. For live markets the keeper must make sure that `close_ts <= open_ts_us/1e6` itself.
2. **Void deadline** is `max(open_ts, close_ts) + 72h`, not `open_ts + 72h`. Without this, anyone could void a replay market, whose open is in the past, as soon as it was created.
3. **Claim pays `position[winning]` base units**, not `position × 1e7`. Shares are already in base units, which is how the LMSR, `b` and the solvency invariant are all defined in the spec.
4. **Pyth errors map to `BadPayload` (#4).** The verifier is called with `try_invoke_contract`, so its own errors (bad signature, untrusted or expired signer, bad envelope) appear as `BadPayload` rather than the verifier's code numbers, which would clash with ours.
5. **Rounding guard.** Buys cost 1 extra base unit, sells return 1 fewer, and the deposit includes the guard. This absorbs fixed-point error, so the pool can never be short.
6. **Parser coverage.** The parser accepts all 14 property ids defined by `pyth-lazer-protocol` (0–13) and skips the unused ones. Ids above 13, truncation and trailing bytes all give `BadPayload`.
7. **Void edge case.** Refunds are capped at the remaining collateral. In theory, profitable sellers in a voided market could leave refunds above collateral. Refunds are first come, first served, and the funder gets nothing beyond fees in that case.
8. **Extras.** There is an `admin()` view, plus `refund` and `withdraw` events. Errors are returned as `Result`, which looks the same to clients.
