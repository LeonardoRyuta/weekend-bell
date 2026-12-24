# Weekend Guard

A **SEP-40 oracle that a lending pool such as Blend can point at** for tokenized US stocks. It routes between two sources by market session and refuses to serve prices that fail its guards.

| When | Source | Served while |
|---|---|---|
| US regular session (weekdays) | **Pyth Pro** regular-session price, verified on-chain by the Pyth Lazer verifier | at most `max_age` old (default 5 min) |
| Friday close to Monday open | **Weekend Bell** weekend mark, averaged over the last 5 minutes of its history (v2.1; v1 and v2 read `lastprice`), snapshotted by the guard | the snapshot is at most `mark_max_age` old (1 h), is from this weekend, the Friday reference is at most `ref_max_age` old (4 days), and the mark is within `band_bps` (±10%) of the Friday reference |
| Anything else (weekday overnight, holidays, a dead keeper) | none | `lastprice` returns `None` |

**v2 (`dist/wb_weekend_guard_v2.wasm`, a new testnet instance `CCIMYFD6…JXQV5`)** adds a `Hold` mode, market closures and fixed prices, so a Blend v2 pool can use it: Blend's `load_price` panics on `None`. A real Blend v2 pool on testnet is priced by it; see [BLEND.md](BLEND.md) and the [v2 section](#v2-hold-mode-closures-fixed-prices). The live v1 instance `CBHKP3SA…HVRBT` is unchanged.

Price data: Pyth Pro (Pyth Network). Weekend marks: Weekend Bell's weekend mark (the expected Monday open from a fully paid range market).

## Why

A lending pool that holds tokenized stocks has to value its collateral 24/7, but the stock market trades about 33% of the hours in a week. The usual options are both bad:

- **Freeze the Friday close** and ignore what happens over the weekend. Monday gaps then turn into bad debt.
- **Read a thin on-chain market.** In February 2026, about $10M was drained from a YieldBlox pool built on Blend. Its USTRY collateral was priced from a DEX market with almost no volume, and an attacker pushed that price up about 100x in one transaction.

The guard takes the Weekend Bell mark, which is the market's forecast of Monday's open. It never lets that mark move faster than the per-update cap, and never lets it leave the band around the last real price.

## Interface

SEP-40, identical XDR types to the `sep-40-oracle` crate:

| Function | Returns |
|---|---|
| `base()` | `Asset::Other("USD")` |
| `assets()` | `Asset::Stellar(token)` for every registered token. This is what Blend asks for. |
| `decimals()` | `7` |
| `resolution()` | `Config::resolution` (300 s) |
| `lastprice(asset)` | The guarded price now, or `None`. |
| `price(asset, ts)` | The newest served record at or before `ts`, from the last 32 accepted records. |
| `prices(asset, n)` | The newest `n` served records, newest first. |

Writes (both permissionless, pull model):

| Function | Effect |
|---|---|
| `refresh(update: Bytes)` | Verifies a Pyth Pro `leEcdsa` message through the verifier and stores the price of every registered token whose feed it carries. The rules: regular session only, `publisherCount >= min_publishers`, price > 0, newer than the stored price, and at most 60 s in the future. One message can update all three stocks. |
| `refresh_mark(token)` | Weekend window only. Reads `lastprice(mark_asset)` on the Weekend Bell contract, caps the move, and stores a snapshot. |

Views:

- `quote(asset) -> (Verdict, Option<PriceData>)` explains every refusal: `Regular`, `Weekend`, `WeekendClamped`, `UnknownAsset`, `StalePrice`, `NoReference`, `StaleMark` or `Diverged`.
- The other views are `config`, `asset_config`, `pyth_price`, `mark_snapshot` and `weekend_window`.

Admin functions:

- `set_config`, which is validated.
- `set_asset(token, { feed_id, mark_asset })` and `remove_asset`.
- `set_admin`, `set_verifier`, `set_mark_oracle` and `upgrade`.

Read paths never fail. Write errors are listed in `src/errors.rs`.

`mark_asset` is how the guard asks Weekend Bell for a price:

- `Asset::Other(symbol)` works with Weekend Bell v2 and v3.
- `Asset::Stellar(token)` works with v3, after `map_asset`.

## The guards

1. **Staleness.** A regular price older than `max_age`, a snapshot older than `mark_max_age`, a snapshot from a previous weekend, or a Friday reference older than `ref_max_age` is never served.
2. **Divergence band (Hyperliquid style).** A weekend mark more than `band_bps` from the Friday reference is handled by `policy`:
   - `Refuse` (default) returns `None`, so the pool pauses borrows instead of pricing on a wild number.
   - `Clamp` serves the band edge, which haircuts the collateral to `reference ± band`.
3. **Per-update move cap.** Each snapshot moves at most `max_move_bps` (3%) from the previous one; the first snapshot of a weekend moves from the Friday reference. Snapshots are at least `min_interval` (5 min) apart. In v2 a push in the same transaction as `refresh_mark` moved the guard by one 3% step; **v2.1 averages the mark over time, so it does not move it at all** (see [v2.1](#v21-a-time-weighted-mark)).
   - The property test `property_manipulation_is_bounded` shows that under 100x pushes no served price ever leaves the band, under either policy.
   - The lender test `weekend_mark_keeps_the_pool_open_and_bounds_an_attack` shows that an attacker who pushes the mark to 100x can borrow at most what +10% allows, and then the pool refuses outright.
4. **Session routing.** A fresh regular-session Pyth price always wins, including inside the weekend window.
   - The window runs Friday 20:00 UTC to Monday 14:30 UTC, the union of the EDT and EST sessions, so no weekend hour is missed.
   - On Monday the first regular Pyth message takes over from the weekend mark immediately.

**Limitations:**
- v1: weekday market holidays are not modelled, so on a weekday holiday `lastprice` returns `None`. v2 adds admin-set closures.
- The mark's scale is assumed to be 7 decimals (Weekend Bell's).

## v2.2: a cost-of-corruption check and `capacity` (demo instances only)

`dist/wb_weekend_guard_v2_2.wasm` (0.2.2). The live instances (v1, Guard v2.1 `CCIMYFD6…JXQV5`) do **not** run it. It is the same code as v2.1 plus one optional per-token setting, so a token without it behaves exactly as in v2.1.

**The rule.** The classic oracle-security condition is that corrupting a price must cost more than the corruption can earn. Weekend Bell can price the first half on chain: `mark_cost(market, bps)` is the capital the cheapest single trade needs to move the forecast that far. With `set_coc(token, Some({symbol, secured, ltv_bps, safety_bps}))`, every weekend step in `refresh_mark` checks

  `mark_cost(one full step) ≥ secured × ltv × step × safety`

- **one full step** is `max_move_bps` (3%), up or down, whichever is cheaper (if one direction is `Unreachable`, near the outer bucket, the other is used);
- **secured × ltv × step** is what one step could move in borrowing against the lender, for example a Blend reserve's supply cap × price × (`c_factor` × `l_factor`) × 3%;
- the market is found on chain: the newest of Weekend Bell's last 16 markets for `symbol` that is not a replay and has `b ≥ 10` (the markets that write the mark). It must be open.

If the check fails, `refresh_mark` fails with **`#15 Unaffordable`** and stores nothing: the guard keeps its last good price (in `Hold` mode served as `Held`, with its true timestamp). The check applies even to a step that does not move: a forecast this cheap to move cannot vouch for that much lending. Without an open live market, or if `mark_cost` fails both ways, it fails with **`#16 NoMarketCost`**.

**`capacity(asset)`** turns the rule round: `mark_cost(step) / (step × safety)`, the most borrowing (`secured × ltv`) the forecast can back right now, in the quote unit (USD, 7 decimals). A step passes while `secured × ltv ≤ capacity`; one base unit more fails (property-tested). `coc_quote(token)` returns all the numbers (market, step, cost, required, capacity, ok) and each accepted step publishes a `CocChecked` event with them.

At the v3 ranges with a centred prior, LMSR cost is linear in `b`, so capacity is too (unit test `capacity_grows_with_market_depth`):

| Depth `b` | Capital to move the forecast one 3% step | `capacity` at 1× |
|---|---|---|
| 300 USDC (weekend 2) | ≈ $170 | ≈ $5,650 |
| 1,000 | ≈ $565 | ≈ $18,800 |
| 3,000 | ≈ $1,700 | ≈ $56,500 |
| 10,000 | ≈ $5,650 | ≈ $188,000 |

So thin depth is not hidden: at b = 300 this guard tells a lender, on chain, that the forecast can back about $5.6k of borrowing. A $1M book would need b ≈ $53k at 1×.

**What `mark_cost` is, and is not.** It is **capital, not a loss.** LMSR is path-independent: a trade sold straight back loses only the fees. Since v2.1 that round trip does not move the guard (a trade in the same transaction has no weight in the 5-minute average), so to move the guard by a full step a push has to be **held in the open for the whole averaging period**, where anyone can trade against it. `mark_cost` is then the capital an attacker must put at risk for one step. Whether it is lost depends on someone correcting the push; `safety_bps` (1× to 100×) is the margin for that. Other limits:
- The check is made at one full step. LMSR cost is convex, so for a deviation of one step or more cost per bps only rises; a deviation smaller than a step can extract at most one step's worth.
- `extractable = secured × ltv × step` is a simple model of an over-borrow; a downward push extracts through liquidation bonuses instead, which this does not model separately.
- The quote unit is the Bell's collateral token (test USDC), taken as $1.
- Cost: `refresh_mark` with the check is about 38M CPU instructions in the unit test (two `mark_cost` calls and the market scan in the Bell's Wasm), against the 100M network limit (29.3M declared for the accepted `refresh_mark` on testnet). `lastprice`, which Blend calls, is unchanged.

Tests (in `src/test.rs` and `src/rules.rs`, against the committed Weekend Bell v3 bytecode): off by default; refuses at b = 300 for $100k at 50%; accepts exactly at capacity and refuses one unit past it; a held push at b = 3,000 is capped at 3% and passes; capacity linear in `b`; replay and small-`b` markets skipped; a missing market gives `NoMarketCost`; near the ceiling the other direction is used; `set_coc` validation, auth and removal; budget; upgrade from the committed v2.1 bytecode keeps everything with the check off.

On testnet, `npm run demo:attack:blend` prices two real Blend v2 pools, one from the raw forecast and one from a v2.2 demo guard, and pushes the forecast +20%: see [BLEND.md](BLEND.md#attack-real-blend-two-pools-one-push).

## v2.1: a time-weighted mark

The live Guard v2 instance `CCIMYFD6…JXQV5` was upgraded in place to v2.1 (`dist/wb_weekend_guard_v2_1.wasm`, 0.2.1) on 23 Dec 2026; its address, and so the Blend pool's oracle, did not change. Transactions: [TESTNET_LOG](../../docs/TESTNET_LOG.md#weekend-guard-v2-and-a-blend-v2-pool-23-dec-2026).

**The bug it fixes.** v2's `refresh_mark` read `lastprice` on Weekend Bell at call time. Weekend Bell is an LMSR market, and LMSR is path-independent: a contract can buy, call `refresh_mark` (permissionless) and sell in one transaction, and get back everything but the 2 × 1% fees. The guard stored the pushed mark, capped at 3%. At b = 300 a +3% step cost about $3.34 in fees.

**What v2.1 does.**
- `refresh_mark` reads Weekend Bell's history (SEP-40 `prices`, its last 32 marks) and stores the **time-weighted average over the last `mark_twap` seconds** (default 300). Each mark is in force from its timestamp until the next one. A trade in the same transaction is stamped with the current ledger time, so it is in force for 0 seconds and has no weight. A push held in the open for part of the period moves the average by that fraction, and anyone can trade against it meanwhile.
- If the history does not cover the whole period (no market yet, a market created less than `mark_twap` ago, or more than 31 trades in the period), it fails with `MarkUnavailable` and stores nothing. The guard never averages a partial period. In `Hold` mode the last good price keeps being served.
- The mark in force at the start of the period must belong to this weekend window: it may predate the window start by at most `mark_max_age`. Otherwise `refresh_mark` fails with **`#14 MarkBeforeWindow`**. Before this weekend's market exists, Weekend Bell's `lastprice` is still last Monday's settled open, for example at the Thursday 24 Dec 18:00 UTC early close or on winter Fridays from 20:00 to 21:00 UTC. v2 could snapshot that price; v2.1 cannot.
- `set_mark_twap(secs)` (admin, 60 to 3,600) and the `mark_twap()` view. The value is stored under a new optional key, so an instance upgraded from v2 keeps every stored price and setting and uses 300 s.
- Events: `MarkAveraged` (twap, spot, period, anchor timestamp, points, window) with every snapshot, so the gap between the bell's spot and what the guard stored is visible on chain; `MarkTwapSet`; and the admin changes that had no event before: `AdminSet`, `VerifierSet`, `MarkOracleSet`, `Upgraded`.

**Tests.** `atomic_buy_refresh_sell_on_the_real_bell_is_ignored` runs an attacker contract against the committed Weekend Bell v3 bytecode. The spot mark moves +645 bps, the guard stores the honest mark, and the trader pays only fees. `upgrade_from_v2_keeps_every_stored_price_and_setting` upgrades the committed v2 bytecode to v2.1 and checks that every stored value carries over. There are also pure `twap` rule tests, including a property test. `contracts/demo-attacker` runs the same push against v2 and v2.1 in one transaction: v2 stores +3%, v2.1 stores the honest mark. `npm run demo:attack:atomic` does it on testnet.

**What it does not stop.** A push held in the open still counts for the time it is held, at most one 3% step per `min_interval`, inside the ±10% band. After trading closes on Sunday evening the mark is frozen, so a push placed before the close must be held to settlement. Someone who floods more than 31 trades into one period can make `refresh_mark` fail. That freezes the guard on its last good price, but it cannot move it.

## v2: Hold mode, closures, fixed prices

All three are off by default, so v1 behaviour and v1 tests are unchanged.

| Admin call | Effect |
|---|---|
| `set_mode(Hold)` | When no source passes the guards (a weeknight, a holiday, a stale or refused weekend mark), `lastprice` returns the newest served record with its **true timestamp** and `quote` says `Held`, instead of `None`. The consumer's own age rule decides; Blend v2 refuses prices more than 24 h old. Only prices that passed the guards are ever recorded, so a held price passed them when first served. |
| `set_closures([{start, end}])` | Up to 16 closures, each up to 7 days. Inside one, the guard behaves as at a weekend (snapshots, band, cap). A closure that touches a weekend window or another closure joins it into one window, so the cap chain carries on (Thursday's early close → Christmas Day → the weekend). |
| `set_fixed_price(token, price)` | Serves `token` at a constant price stamped with the ledger time (`Fixed`), e.g. test USDC at `10_000_000` ($1). Refused for a token with a Pyth feed. `remove_asset` removes it. |

Views: `mode()`, `closures()`, `fixed_price(token)`. Events: `ModeSet`, `ClosuresSet`, `FixedSet`.

**Monday handoff:** the window closes at Monday 14:30 UTC. Until the first fresh regular-session Pyth message arrives, `Hold` serves the last weekend snapshot with its own timestamp. From that message on, Pyth wins.

## Demo consumer: `lender/` (`wb_weekend_lender`)

A deliberately minimal pool, with no interest and no liquidations:

- `deposit` wbTSLA, then `borrow` test USDC up to `ltv_bps` (50%) of `collateral × lastprice(Stellar(wbTSLA))`.
- If the oracle returns `None`, `borrow` and debt-backed `withdraw` fail with `PriceUnavailable`.
- `repay` always works.

## Test stocks

wbTSLA, wbQQQ and wbVOO are **testnet-only stand-ins** for future tokenized shares and have no value.

- They are plain Stellar Asset Contracts issued by a throwaway identity.
- `scripts/setup-test-stocks.sh` issues them and gives a demo borrower a trustline and 10 wbTSLA.

## Run it

```bash
cd contracts
cargo test --lib -p wb_weekend_guard     # 80 tests: rules, refresh, routing, cap, band, property, budget, v2 (hold, closures, fixed, Blend's load_price rule), v2.1 (twap rules, atomic push on the real bell, upgrade from v2), v2.2 (cost-of-corruption check, capacity, upgrade from v2.1), proptest properties (docs/AUDIT.md)
# Windows: RUSTUP_TOOLCHAIN=stable-x86_64-pc-windows-gnu cargo test --lib -p wb_weekend_guard
stellar contract build --optimize --package wb_weekend_guard   # HEAD builds v2.2: compare with dist/wb_weekend_guard_v2_2.wasm.sha256 (v2.1, the live code, was built from e753a8b)
# dist/wb_weekend_guard.wasm is v1 (the live instance), built from commit e0435f0 (same code as cc4733c, formatting only)
stellar contract build --optimize --package wb_weekend_lender
cargo test --lib -p wb_weekend_lender    # 4 end-to-end tests against dist/wb_weekend_guard.wasm
```

All tests use synthetic prices signed with the public test key of `contracts/pyth-sign`. They are verified by the committed mock-verifier Wasm, and the weekend mark comes from a mock oracle.

CPU instructions measured in `test::budget` (the contract runs natively and the verifier as Wasm):

| Call | CPU instructions |
|---|---|
| `refresh` | about 2.9M |
| `refresh_mark` | about 0.31M |
| `lastprice` | about 0.13–0.16M |
| `lastprice` (v2, `Held`, one closure set) | about 0.20M |

The network limit is 100M per transaction.

Keeper (Node 22 and the Stellar CLI, no npm install needed):

```bash
export PYTH_API_KEY="$(cat <your key file>)"   # never printed or stored
node scripts/guard-keeper.mjs pyth    # latest Pyth Pro message for all 3 feeds -> refresh
node scripts/guard-keeper.mjs mark    # weekend: refresh_mark for every token
node scripts/guard-keeper.mjs quote   # verdict + price per token
node scripts/guard-keeper.mjs loop 60 # run continuously
```

The signed Pyth message is passed straight to the contract and is never written to disk.

## Testnet

v2 and the Blend pool: [`deployment.v2.testnet.json`](deployment.v2.testnet.json) and [BLEND.md](BLEND.md).

v1: all contract IDs and transactions are listed in [`deployment.testnet.json`](deployment.testnet.json):

- the guard, using the real Pyth verifier `CAYFT5JE…MRU52` and Weekend Bell as the mark oracle
- the three test stocks
- the lender
- a real Pyth `refresh`, a `lastprice` read, and a `deposit` and `borrow`
