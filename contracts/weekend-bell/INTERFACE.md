# weekend_bell: interface as built (v3)

- **Crate:** `weekend_bell`, soroban-sdk 30.0.0.
- **Wasm:** `contracts/weekend-bell/dist/weekend_bell.wasm`. Its sha256 is in `dist/weekend_bell.wasm.sha256`.
- **Scope:** this follows the spec ([`docs/SPEC.md`](../../docs/SPEC.md)), plus the fixes from the security review (`docs/REVIEW_CONTRACT.md`). See **v3 changes**, **v2 changes** and **Deviations**.
- **Testnet v3:** `CBY7KWF4AZPOCT2GSEPBWLUMMNUFTRMHEN2DLEFTCWEIOZ6XQRK2SZ6D` (wasm hash `ae3cc74c…c925`). v2 (`CB63FPWJ…CAGT`) stays deployed for its existing markets; see `deployments/testnet.json` → `previous`.

## Keeper checklist (v3; v2 rules still apply)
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
7. **v3 settlement:** request the open with the `feedUpdateTimestamp` property (the keeper's `PROPERTIES` already does). Call `settle`. If it fails with **19 StaleOpen**, fetch the message at exactly `open_ts_us + 300_000_000` and call `settle_late(market_id, <the same open message>, <fallback>)`. If that fails with 21 StaleFallback, wait for the 72 h void.
8. **v3 SEP-40 for tokens:** `map_asset --token <SAC> --symbol TSLA` (admin) makes `lastprice(Stellar(<SAC>))` work, as Blend calls it.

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
map_asset(token: Address, symbol: Symbol) -> Result<(), Error> // v3; admin auth; event ("wb","asset",token)
// lifecycle
create_market(funder: Address, symbol: Symbol, feed_id: u32, ref_payload: Bytes, ref_ts_us: u64,
              open_ts_us: u64, close_ts: u64, b: i128, fee_bps: u32,
              edges_bps: Vec<i32>, prior_bps: Vec<u32>,
              replay: bool, min_publishers: Option<u32>) -> Result<u32, Error>   // admin + funder auth
buy(user: Address, market_id: u32, shares: Vec<i128>, max_cost: i128) -> Result<i128, Error>      // total paid incl. fee
sell(user: Address, market_id: u32, shares: Vec<i128>, min_return: i128) -> Result<i128, Error>   // net received
settle(market_id: u32, open_payload: Bytes) -> Result<u32, Error>                                 // winning bucket
settle_late(market_id: u32, stale_open_payload: Bytes, fallback_payload: Bytes) -> Result<u32, Error>  // v3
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
position(market_id: u32, user: Address) -> Vec<i128>                  // one zero per bucket if none; NotFound if no market
implied_open(market_id: u32) -> i128
mark_cost(market_id: u32, target_bps: i32) -> Result<MarkCost, Error>   // v3
// SEP-40 (sep-40-oracle 1.4.0 surface), v3
base() -> Asset                                      // Other("USD")
assets() -> Vec<Asset>                               // Other(symbol) per set_feed, then Stellar(token) per map_asset
decimals() -> u32                                    // 7
resolution() -> u32                                  // 1 (event-driven marks)
price(asset: Asset, timestamp: u64) -> Option<PriceData>
prices(asset: Asset, records: u32) -> Option<Vec<PriceData>>
lastprice(asset: Asset) -> Option<PriceData>
```
On the CLI, `min_publishers` can be left out, which means `None`.

**Auth**
- `create_market` needs the admin, and the funder too if it is a different address.
- `set_feed`, `set_verifier` and `map_asset` need the admin.
- `buy`, `sell`, `claim` and `refund` need the user.
- `settle`, `settle_late`, `void_market` and `withdraw_funder` are permissionless. `withdraw_funder` pays only `market.funder`.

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
- **settle (v3 freshness):** after the checks above, the open's `feedUpdateTimestamp` must be present and `>= open_ts_us − 1 s` (`FRESH_TOL_US`), else **19 StaleOpen**.
- **settle_late (v3)**
  - Same status and time checks as `settle`.
  - `stale_open_payload`: verified; timestamp `== open_ts_us`, channel 3, feed, session 0 (same errors as `settle`); its `feedUpdateTimestamp` must be **present and** `< open_ts_us − 1 s`, else **20 NotStale**. A missing property is not proof: the settler chooses which properties to request, so accepting it would let them choose between the 09:30 and 09:35 prices.
  - `fallback_payload`: every `settle` check at exactly `open_ts_us + 300 s` (`FALLBACK_DELAY_US`) and fresh by the same rule, else **21 StaleFallback**.
  - Result: `open_price` = the fallback price; `settle_ts_us = open_ts_us + 300 s`; the `settle` event has `late = true`.
- **lastprice / price / prices (v3 SEP-40)**
  - `Other(symbol)`, or `Stellar(token)` mapped by `map_asset`. Unknown assets give `None`.
  - Each symbol keeps its last 32 marks (`MARK_HISTORY`), oldest dropped first. Only the symbol's current live market (newest non-replay market with `b >= 1e8`) writes them:
    - at creation and after every buy/sell: `implied_open`, stamped with the ledger time;
    - at settlement: the verified open price (7 decimals), stamped with the settling message's time (`settle_ts_us / 1e6`).
  - **`lastprice`** is the newest point. While the market trades it equals `implied_open`. **When no market is open it is the last settled open price** (until the next live market is created). After a void it stays at the last traded mark, with that trade's timestamp. `None` only before the first live market.
  - **`price(asset, ts)`**: the newest point with `timestamp <= ts` (as-of lookup); `None` if `ts` is older than every kept point.
  - **`prices(asset, n)`**: the newest `n` points, newest first; `None` if there are none or `n == 0`.
- **mark_cost(id, target_bps)** (v3): the cheapest single trade that moves `implied_open` by `target_bps` relative to the current mark. Buying only the outer bucket in the direction of the move is the minimum-capital way to shift the LMSR mean (see the derivation in `lib.rs`), so `cost` is a lower bound for any one trade. Returns `MarkCost { bucket, shares, cost (incl. fee), mark_before, mark_after }`. `BadParams` for 0 or `|bps| > 10000`; **22 Unreachable** past the outer bucket's midpoint. Example (default 11 buckets and prior, `b` = 100 tokens, 1% fee): +1% costs 15.6 tokens, −1% 15.5, −3% 56.2; cost scales linearly with `b`.

## Types
```rust
enum Status { Open, Settled, Voided }
struct Market { id: u32, symbol: Symbol, feed_id: u32, funder: Address, ref_ts_us: u64, ref_price: i64,
  exponent: i32, open_ts_us: u64, close_ts: u64, b: i128, fee_bps: u32, edges_bps: Vec<i32>,
  prior_bps: Vec<u32>, shares: Vec<i128>, collateral: i128, fees: i128, deposit: i128,
  status: Status, open_price: i64, winning: u32,
  replay: bool, min_publishers: u32, created_at: u64, last_trade_ts: u64,   // v2
  settle_ts_us: u64 }                                                          // v3: 0 until settled
struct MarkCost { bucket: u32, shares: i128, cost: i128, mark_before: i128, mark_after: i128 }   // v3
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
- **19 StaleOpen** (v3)
- **20 NotStale** (v3)
- **21 StaleFallback** (v3)
- **22 Unreachable** (v3, `mark_cost`)

## Events
- Topics are `["wb", <name>, market_id]`. The admin events are the exceptions: `["wb","feed",symbol]` and `["wb","verifier"]`.
- The data is a map of the named fields.

| name | data fields |
|---|---|
| `create` | funder, symbol, feed_id, ref_price, open_ts_us, close_ts, b, deposit, **replay** |
| `buy` | user, shares, cost (ex-fee), fee, total |
| `sell` | user, shares, proceeds (gross), fee, net |
| `settle` | open_price, gap_bps (i128), winning, **settle_ts_us, late** (v3) |
| `claim` | user, payout |
| `void` | collateral, **reserved, prices** (1e18) |
| `refund` | user, amount |
| `withdraw` | funder, amount |
| `feed` | feed_id |
| `verifier` | old, new |
| `asset` (v3, topic `["wb","asset",token]`) | symbol |

## v3 changes
- **Stale-price settlement.** In the private Pyth archive, 8 VOO weekends (Mar–May 2026) had a `regular`-session message at exactly 09:30:00.000 ET whose `feedUpdateTimestamp` was 65.5–89.5 h old (Friday's price carried forward). v2 would have settled them as "no move".
  - Data behind the constants (aggregate only): across 128 archive opens with property 12, every fresh one had `feedUpdateTimestamp == timestamp` exactly and every stale one was ≥ 65.5 h old, so `FRESH_TOL_US = 1 s` separates them with a huge margin. Probing the 8 stale weekends at +60…+600 s, the feed first updated between +90 s and +180 s, and all 8 were fresh at +300 s, hence `FALLBACK_DELAY_US = 300 s`.
  - 10 archive opens (TSLA and QQQ, 5–26 Jan and 2 Feb 2026) and the 5 matching `_unusable_VOO` opens have no property 12; Pyth does not serve it for those dates. v3 cannot settle them, so tests that settle now use Feb/Mar 2026 weekends.
  - The rule leaves the settler no choice: a fresh open must use `settle` (`settle_late` gives `NotStale`); a stale open can only use the one message at `+300 s`; otherwise the market voids.
- **Bucket count:** 2–16 buckets (`edges_bps` 1–15 values, `prior_bps` one per bucket). Trade, position, odds and void-price vectors have one entry per bucket. E.g. 12 buckets with edges `−600,−400,−250,−150,−50,0,50,150,250,400,600` give exact Up (buckets 6–11) / Down (0–5) presets. `buy` already takes a vector, so a multi-bucket "span" is one call; no change needed.
- **Full SEP-40** (`base`, `assets`, `decimals`, `resolution`, `price`, `prices`, `lastprice`), `map_asset`, and the 32-point mark history. The `sep-40-oracle` crate pins soroban-sdk 25 and cannot be linked with soroban-sdk 30, so the trait is restated in `src/test/v3.rs` and its generated `PriceFeedClient` drives the tests.
- **`mark_cost`** view.
- **lastprice semantics changed:** v2 returned `None` once the market stopped being `Open`; v3 returns the last settled open price (see above).
- **CPU instructions** (optimized wasm, `test/budget.rs`, limit 100M per tx; real-archive run): create_market 3.69M, buy (1 bucket) 5.28M, buy (11 buckets) 5.49M, buy (12-bucket market, 6-bucket span) 5.47M, sell 5.40M, odds 4.70M, mark_cost 17.5M (view), lastprice 0.58M, settle 3.23M, settle_late 5.64M, claim 1.02M.

### v3 testnet deployment (21 Dec 2026)
| step | tx |
|---|---|
| upload wasm `ae3cc74c47f3b962bb1f1d11281b1ac4fefe6ca96df06e1d24dec32d1badc925` | `ac5342eb594cb99156138ff87e08aa67bf854199aa14718378db530c819df630` |
| deploy `CBY7KWF4AZPOCT2GSEPBWLUMMNUFTRMHEN2DLEFTCWEIOZ6XQRK2SZ6D` (admin wb-admin, test USDC SAC, real Pyth verifier) | `eeefa268e474fb607299c2887aa9adb76ea576b27fde6d5062ad78ff3a6936bf` |
| set_feed TSLA 1435 / QQQ 1363 / VOO 1472 | `22e2382031bd16d247a6f0b42d8e6d535e1febedf0ca56e06a08bc12fd468f27`, `069013cf36933c79194f1032398f0393a294f6cee6e1726eebff2c9feac2f776`, `62c84275769d945b301cb78cd0c9ce6c2de0bf5208e8d462bc62c30a057c9dd6` |
| map_asset wbTSLA / wbQQQ / wbVOO | `933041c029f6f2f028bd24150e22234ab0ebd42615a10c77a5b78d769d14a2fb`, `4a3569e5e96f43a8ff401163bf31fe492ea92e8aa943ff8af6686e780029e55e`, `0f81a6794facdd2e5b0123ba2cc2d376c0876bc19aee6627bf084a690840edd4` |
| replay proof, market 0 (TSLA 9 Mar 2026, real signed Pyth messages): create / settle / claim / withdraw | `e1577765773859b42fcee3472bf4e14e735263b42e2d6bd334642c348df874bd` / `5e8b861d58caeea7088433514319c9e090267961cbff2cd809b47e621bd3ac60` / `f09c1e90f972ae2c14b1f7918e21a1797062d4f30e94cc2664907c6e13ff456f` / `e30ac1bbca1c00fff4e93685304e722e15d33ad980b5182f52332dae971964f5` |
| stale-open proof, market 1 (VOO 13 Apr 2026, real messages): create; `settle` refused with #19 StaleOpen in simulation; `settle_late` with the 09:35:00.000 message (bucket 5, `settle_ts_us` = open + 300 s); withdraw | `2128afca7826cd2d30b52a8473d54130a18250d5ffaa44cb2076ce8e5598fec1`; —; `927d82f6f7b56381273c11433b7fa1113a5a69b587494bbc63584386bdd9ba37`; `3297687b39cecd1fd90a7ac0b4d4631175a2cae2daaa72c49f55fc1d48b19fc4` |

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

## Deviations from the original spec (docs/SPEC.md)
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
