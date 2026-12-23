# Weekend Guard

A **SEP-40 oracle that a lending pool such as Blend can point at** for tokenized US stocks. It routes between two sources by market session and refuses to serve prices that fail its guards.

| When | Source | Served while |
|---|---|---|
| US regular session (weekdays) | **Pyth Pro** regular-session price, verified on-chain by the Pyth Lazer verifier | at most `max_age` old (default 5 min) |
| Friday close to Monday open | **Weekend Bell** weekend mark (`lastprice` on the Weekend Bell contract), snapshotted by the guard | the snapshot is at most `mark_max_age` old (1 h), is from this weekend, the Friday reference is at most `ref_max_age` old (4 days), and the mark is within `band_bps` (±10%) of the Friday reference |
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
3. **Per-update move cap.** Each snapshot moves at most `max_move_bps` (3%) from the previous one; the first snapshot of a weekend moves from the Friday reference. Snapshots are at least `min_interval` (5 min) apart. Pushing the range market in one transaction therefore moves the guard by at most one 3% step.
   - The property test `property_manipulation_is_bounded` shows that under 100x pushes no served price ever leaves the band, under either policy.
   - The lender test `weekend_mark_keeps_the_pool_open_and_bounds_an_attack` shows that an attacker who pushes the mark to 100x can borrow at most what +10% allows, and then the pool refuses outright.
4. **Session routing.** A fresh regular-session Pyth price always wins, including inside the weekend window.
   - The window runs Friday 20:00 UTC to Monday 14:30 UTC, the union of the EDT and EST sessions, so no weekend hour is missed.
   - On Monday the first regular Pyth message takes over from the weekend mark immediately.

**Limitations:**
- v1: weekday market holidays are not modelled, so on a weekday holiday `lastprice` returns `None`. v2 adds admin-set closures.
- The mark's scale is assumed to be 7 decimals (Weekend Bell's).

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
cargo test --lib -p wb_weekend_guard     # 44 tests: rules, refresh, routing, cap, band, property, budget, v2 (hold, closures, fixed, Blend's load_price rule)
# Windows: RUSTUP_TOOLCHAIN=stable-x86_64-pc-windows-gnu cargo test --lib -p wb_weekend_guard
stellar contract build --optimize --package wb_weekend_guard   # HEAD builds v2.1: compare with dist/wb_weekend_guard_v2_1.wasm.sha256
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
