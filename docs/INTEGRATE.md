# Integrate: read the weekend price from a Soroban contract

For a lender, vault or perp protocol on Stellar (for example a Blend pool) that holds tokenized US stocks and needs a price while the stock market is closed. Everything below is on **Stellar testnet** and was checked against `contracts/weekend-bell/src/lib.rs` and `contracts/weekend-guard/src/lib.rs`.

**Short version:** point your pool at **Weekend Guard**, not at Weekend Bell directly. The guard serves Pyth's verified price on weekdays and Weekend Bell's forecast at weekends, caps every weekend step at 3% and refuses anything more than 10% from Friday's close. Read Weekend Bell directly only if you want the raw forecast, its range or its cost to move.

## Five-minute integration

### (a) Read the price in a Soroban contract

One SEP-40 call, the one Blend already makes. The ids are from the [recorded `pool:create` run](TESTNET_LOG.md#poolcreate-a-blend-v2-pool-behind-weekend-guard-in-one-command-24-dec-2026) (Blend pool `CDAMZVUD…HDQ`, guard `CB23QC45…MWP`); use your own guard's.

```rust
// Cargo.toml: soroban-sdk = "30" (or use the sep-40-oracle crate's PriceFeedClient: same types)
use soroban_sdk::{contractclient, contracttype, Address, Env, Symbol};

#[contracttype] #[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData { pub price: i128, pub timestamp: u64 }
#[contracttype] #[derive(Clone, Debug, Eq, PartialEq)]
pub enum Asset { Stellar(Address), Other(Symbol) }

#[contractclient(name = "Sep40Client")]
pub trait Sep40 { fn lastprice(env: Env, asset: Asset) -> Option<PriceData>; }

/// wbTSLA in USD, 7 decimals; None = no price you should lend on: pause new borrows.
pub fn stock_price(env: &Env) -> Option<PriceData> {
    let guard = Address::from_str(env, "CB23QC452XX72N26NJMNLEUX5VDDGSULZGKQIAC4FPXC7BFJKZCO7MWP");
    let token = Address::from_str(env, "CDDGAK3KHMPOTMDEXPSTJKAHS4JD33R6J5DK3EEUPTYFPC7OGY2EBXG7");
    let p = Sep40Client::new(env, &guard).lastprice(&Asset::Stellar(token))?;
    // Blend's rule: refuse a price older than 24 h (weekends and holidays are held, with their true timestamp)
    if env.ledger().timestamp().saturating_sub(p.timestamp) > 24 * 3600 { return None; }
    Some(p)
}
```

The same read from TypeScript is a simulation, so nothing is signed or sent. `npm run pool:create` prints it, and the CLI form, for your ids:

```ts
import { Account, Address, Contract, Networks, TransactionBuilder, nativeToScVal, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
const server = new rpc.Server("https://soroban-testnet.stellar.org");
const asset = xdr.ScVal.scvVec([nativeToScVal("Stellar", { type: "symbol" }), new Address("CDDGAK3KHMPOTMDEXPSTJKAHS4JD33R6J5DK3EEUPTYFPC7OGY2EBXG7").toScVal()]);
const tx = new TransactionBuilder(new Account("GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7", "0"), { fee: "100", networkPassphrase: Networks.TESTNET })
  .addOperation(new Contract("CB23QC452XX72N26NJMNLEUX5VDDGSULZGKQIAC4FPXC7BFJKZCO7MWP").call("lastprice", asset)).setTimeout(30).build();
const sim = await server.simulateTransaction(tx);
const p = rpc.Api.isSimulationSuccess(sim) && sim.result ? scValToNative(sim.result.retval) : null;
console.log(p ? { usd: Number(p.price) / 1e7, at: new Date(Number(p.timestamp) * 1000) } : "no price: pause");
```

### (b) Put Weekend Guard in front of a Blend pool

```bash
npm ci
npm run pool:create -- --dry                 # reads the live sources, prints the plan, submits nothing
npm run pool:create -- --symbol TSLA --ltv 50  # about 3 minutes on testnet
```

With fresh friendbot accounts it creates for itself, it deploys test USDC, a test stock token `wb<SYMBOL>` and test BLND. It then deploys a **Weekend Guard v2.2**. The guard's weekend mark source is the live Weekend Bell v3, read only. Its rules, closures and 5-minute average are copied from the live Guard v2.1. It uses Pyth's verifier and a real signed Pyth price as its Friday reference. Next come **Blend v2** from Blend's own testnet Wasm (comet LP, emitter, pool factory, backstop) and a pool whose oracle is that guard: the stock is collateral at `--ltv`% (Blend's `c_factor`), and test USDC is borrowed at a 95% liability factor. Last, it supplies test USDC. It prints the pool and guard ids, a stellar.expert link for every transaction, `lastprice`, `capacity`, `coc_quote`, a borrow at and $1 over Blend's limit (simulated), and the read snippets.

- **Safe to re-run.** State goes to `.demo/pool-create-<SYMBOL>.json`, which is gitignored and holds the throwaway keys. A re-run skips finished steps and acts as one keeper tick: it sends a newer Pyth price if there is one, and a weekend snapshot when one is due. `--fresh` starts over.
- **It only reads live instances.** It never writes to Weekend Bell v3, Guard v1 or v2.1, or the Blend pool `CDSZ2MMA…`, and it refuses to treat their ids as write targets.
- **Friday reference.** With `PYTH_API_KEY` set, the reference is a fresh Pyth Pro message. Without a key, it is the newest message the live guard accepted, read from that `refresh` transaction on chain. Either way, Pyth's verifier checks it on chain, and the bytes are never printed or saved to disk.
- Options: `--symbol TSLA|QQQ|VOO`, `--ltv <collateral factor %>`, `--cap auto|<tokens>`, `--supply <USDC>`, `--safety <x>`, `--bell <id>`, `--reference auto|pyth|chain|none`.

### (c) Choose depth with `capacity`

`capacity(asset)` is the most borrowing the weekend forecast can back right now: the capital it takes to move the forecast one 3% step (Weekend Bell `mark_cost`), divided by 3% × the safety factor. A weekend step is stored only while **supply cap × price × LTV ≤ capacity** (`coc_quote(token).ok`). Past that, the guard refuses the step (`#15 Unaffordable`) and keeps serving the last good price. The pool keeps working, but a cheap push cannot move its price.

The rule of thumb is linear in the market's depth `b`. At 1×, each $1 of LMSR depth backs about **$18.8 of borrowing** on an untraded market, **$17.2** on a typical traded weekend and **$11.5** at the 5th percentile. So b = $300 backs about $5.6k, b = $3,000 about $56.5k, and a $1M pool needs b ≈ $58k on a typical weekend or $87k to pass on 95% of weekends. The source is [BACKTEST.md, capacity](BACKTEST.md#capacity-how-much-depth-a-pool-needs-23-dec-2026), 318 replayed weekends. `pool:create --cap auto` (the default) applies this rule: it sets the stock reserve's supply cap to the largest that `capacity` backs at the reference price. Without an open market, it falls back to 10 tokens.

### (d) Weekends and holidays

| When | What the pool gets from `lastprice` |
|---|---|
| Weekday, regular session | Pyth's verified price, while at most 5 minutes old |
| Weeknight, or a keeper gap (mode `Hold`) | the last good price, with its **true timestamp**. Blend's own **24 h max price age** decides; past that, Blend reverts borrows and withdrawals, so a keeper must `refresh` at least daily on weekdays |
| Weekend window (Fri 20:00 → Mon 14:30 UTC) and admin **closures** (holidays, early closes) | Weekend Bell's forecast, snapshotted by `refresh_mark`: a 5-minute average (a same-transaction trade has no weight), at most 3% per 5 minutes, at most ±10% from Friday's reference, served while at most 1 h old, and (v2.2) only while `capacity` covers the pool |
| A step refused (band, `Unaffordable`), or no fresh snapshot | held: the last good price, true timestamp, the same 24 h rule |

`pool:create` copies the live guard's closures. On 24 Dec these were Thu 24 Dec 18:00 UTC → Fri 25 Dec 20:00 UTC (Christmas, after the 13:00 ET early close) and Thu 31 Dec 21:00 UTC → Fri 1 Jan 20:00 UTC. So the forecast covers the holiday Friday, and the guard switches from Pyth to the forecast and back without a gap.

### (e) Honest limits

- **Testnet only**, test USDC and test stock tokens. Nobody keeps a `pool:create` guard fresh unless you run a keeper (a re-run is one tick). The live keeper serves only the live guards.
- **The live depth is thin.** At b = 300, `capacity` is about $5.6k: enough for a demo pool, not a real one. A sponsor would fund depth per weekend ([business model](../README.md#business-model-planned)).
- **The trades so far come from our house bots** (`wb-alice`, `wb-bob`, `wb-carol`), not outside traders. No lender uses Weekend Guard yet.
- **v2.2 (`capacity`, `coc_quote`) runs on demo instances.** The live Blend pool's oracle is Guard v2.1, which has no capacity check. Blend fixes a pool's oracle at creation, so this applies to new pools.
- **We run our own Blend backstop.** Activating a pool on Blend's shared testnet backstop takes about 168k BLND of LP. The contracts are unaudited ([internal review](REVIEW_CONTRACT.md)).

## Contracts (testnet)

| Contract | Id | What it serves |
|---|---|---|
| Weekend Bell v3 (live weekend markets) | `CBY7KWF4AZPOCT2GSEPBWLUMMNUFTRMHEN2DLEFTCWEIOZ6XQRK2SZ6D` | `TSLA`, `QQQ`, `VOO`: the forecast of Monday's open while a weekend market trades, the Pyth-verified open after it settles |
| Weekend Guard | `CBHKP3SA52PUZVMQOWURMHXOS6VB4XXLMGVF4QXXRS7PFUYJZZTVHRBT` | `wbTSLA`, `wbQQQ`, `wbVOO` by token address: Pyth on weekdays, the capped forecast at weekends, or `None` |
| Practice sandbox | `CDJUCKGKD6TI4VAH2C62KZ5N5Q2R634WO5CSZE7GKBO464JLPDFQZQ3Q` | `TSLA`, `US100`, `US500`: 30-minute practice rounds on Hyperliquid perp prices **signed by our test key**. Same Wasm and the same calls, so it is good for trying the interface at any hour. Never use it as a real price source. |

Ids also live in [`deployments/testnet.json`](../deployments/testnet.json), [`deployments/sandbox.json`](../deployments/sandbox.json) and [`contracts/weekend-guard/deployment.testnet.json`](../contracts/weekend-guard/deployment.testnet.json).

Test stock tokens (valueless SACs, issuer `GBP6PEVC…QNMW`): wbTSLA `CBBOWUGDCU3QNFX65RONMVMMRFJXOPNORUVI7CHLQ5MSBN67CVYBOGYG`, wbQQQ `CBLHIELTISSFXXBH255DCUCJZELMU453ZGDF2XL4DES6AMLIRYYV35J5`, wbVOO `CB3SYRETVKHQPSNKDYKMVUTWPU3OWAYWNEA557YOIJVDOWCX3H2EFDA6`.

## The SEP-40 surface

Both contracts implement the `sep-40-oracle` 1.4.0 read surface with identical XDR types:

```rust
pub struct PriceData { pub price: i128, pub timestamp: u64 }   // timestamp: unix seconds
pub enum Asset { Stellar(Address), Other(Symbol) }
```

| Call | Weekend Bell v3 | Weekend Guard |
|---|---|---|
| `base() -> Asset` | `Other("USD")` | `Other("USD")` |
| `assets() -> Vec<Asset>` | every registered symbol as `Other(symbol)`, then every mapped token as `Stellar(token)` | `Stellar(token)` for each registered token |
| `decimals() -> u32` | `7` | `7` |
| `resolution() -> u32` | `1`: points are written per event (each trade, each settle), not on a tick | `300` (`Config::resolution`, the keeper's intended interval) |
| `lastprice(asset: Asset) -> Option<PriceData>` | the newest point of the asset's symbol (see below) | the guarded price now, or `None` |
| `price(asset: Asset, timestamp: u64) -> Option<PriceData>` | the newest point with `point.timestamp <= timestamp`; `None` if older than the oldest point kept | the same, over served records |
| `prices(asset: Asset, records: u32) -> Option<Vec<PriceData>>` | the last `records` points, newest first; `None` for an unknown asset, an empty history or `records == 0` | the same |

**History depth:** 32 points per symbol on Weekend Bell (`MARK_HISTORY`) and 32 served records per token on the guard (`HISTORY_LEN`). The oldest are dropped first.

**Prices:** 7 decimals, US dollars: `1_234_500_000` means $123.45. (Practice rounds on US100 and US500 are in index points, not dollars.)

### Asset mapping

- `Asset::Other(Symbol)`: the symbol the market trades, `"TSLA"`, `"QQQ"` or `"VOO"` on v3.
- `Asset::Stellar(Address)`: a token mapped to a symbol by the admin with `map_asset(token, symbol)`. On v3, wbTSLA → `TSLA`, wbQQQ → `QQQ` and wbVOO → `VOO` are mapped ([wbTSLA](https://stellar.expert/explorer/testnet/tx/933041c029f6f2f028bd24150e22234ab0ebd42615a10c77a5b78d769d14a2fb), [wbQQQ](https://stellar.expert/explorer/testnet/tx/4a3569e5e96f43a8ff401163bf31fe492ea92e8aa943ff8af6686e780029e55e), [wbVOO](https://stellar.expert/explorer/testnet/tx/0f81a6794facdd2e5b0123ba2cc2d376c0876bc19aee6627bf084a690840edd4)). This is the form Blend asks for.
- The guard answers **only** `Stellar(token)` for registered tokens; anything else gives `None` (`UnknownAsset`).

## What Weekend Bell's `lastprice` returns, and when

Only the symbol's current live market writes the history: the newest market for that symbol that is not a replay and has `b >= 10` test USDC. Replays and tiny markets never write it.

| Moment | Point written | `price` | `timestamp` |
|---|---|---|---|
| `create_market` (weekend 2: Thu 24 Dec 18:00 UTC) | yes | the forecast from the opening odds (`implied_open`) | ledger time of creation |
| every `buy` and `sell` | yes | the new forecast (`implied_open` after the trade) | ledger time of the trade |
| trading closed (`close_ts`, weekend 2: Sun 27 Dec 23:00 UTC) to settlement | no | the last forecast, frozen | the last trade |
| `settle` | yes | the Pyth-verified open | the open instant, Monday 09:30:00 ET (`settle_ts_us / 1e6`) |
| `settle_late` (the 09:30 message was provably stale) | yes | the verified 09:35:00.000 price | Monday 09:35:00 ET |
| between weekends | no | the last verified open | that Monday 09:30 (or 09:35) |
| after a void (nobody settled within 72 h) | no | the last traded forecast | that trade |
| before the symbol's first live market | – | `None` | – |

So `lastprice` has two **kinds** of answer, and SEP-40 has no field for which one you got:

- **forecast**: the market's expected Monday open, while the market is open;
- **verified open**: the real open, checked on chain against Pyth's signed message.

To tell them apart, find the symbol's current market (below) and compare: if its `status` is `Settled` and `point.timestamp == settle_ts_us / 1_000_000`, the point is the verified open; if its `status` is `Open`, it is a forecast. [`web/src/lib/markInfo.ts`](../web/src/lib/markInfo.ts) does exactly this.

**Finding the current market.** There is no `latest_market(symbol)` getter. Scan ids from `market_count() - 1` down to 0 with `get_market(id)` and take the first one with your `symbol`, `replay == false` and `b >= 100_000_000`. One market per symbol per weekend, so this is a short scan.

On 22 Dec 2026, v3's `lastprice` for `TSLA` returns `null`: weekend 1 ran on the previous v2 contract, and v3's first live markets are scheduled to open on Thu 24 Dec at 13:00 ET (18:00 UTC). Until then, try the calls on the practice sandbox.

## Staleness: what to check

- **The forecast's timestamp is the last trade, not "now".** A quiet market can show a timestamp hours old while it is still the current forecast. Rejecting on age alone during a weekend would reject a valid price; rejecting nothing would accept a forecast whose market has closed or voided. Check the market's `status` and `close_ts`, or let the guard do it.
- **The verified open is a single instant.** It is the right price at Monday 09:30 ET and goes stale as soon as the session moves. On weekdays use a live source (Pyth through the guard, which serves Pyth only while at most 5 minutes old).
- **If your protocol rejects prices older than N hours** (many lenders do), the forecast during a quiet weekend and the Monday open on Tuesday will both trip it. That is one more reason to read the guard: its weekend snapshots carry the ledger time of the snapshot and are served only while at most 1 hour old.
- **Treat Weekend Bell as a weekend source.** Outside the weekend window, use your weekday oracle. The guard implements that switch for you.

## Weekend Guard: the recommended consumer

Point the pool's oracle at the guard and ask for `lastprice(Asset::Stellar(token))`, the call Blend already makes.

> **Blend pools: use Guard v2, not this guard.** Blend v2's `load_price` unwraps `lastprice` and reverts when it is `None` or more than 24 h old ([pool.rs](https://github.com/blend-capital/blend-contracts-v2/blob/main/pool/src/pool/pool.rs)). The deployed guard returns `None` on weeknights and holidays (`StalePrice` below), so every borrow, withdrawal and liquidation in a Blend pool would revert then. The demo lender pauses cleanly instead. **Guard v2** ([`CCIMYFD65BWZUU7W3J74MAHGOQDZZ4CKVREPF725S3CE2F3IUZ5JXQV5`](https://stellar.expert/explorer/testnet/contract/CCIMYFD65BWZUU7W3J74MAHGOQDZZ4CKVREPF725S3CE2F3IUZ5JXQV5), mode `Hold`) serves the last good price with its true timestamp, so Blend's own 24 h rule decides. A Blend pool's oracle is fixed when the pool is created, so this applies to new pools.
>
> A new pool names Guard v2 as its oracle in the pool factory's `deploy`:
> ```bash
> stellar contract invoke --network testnet --source-account <admin> --id <BLEND_POOL_FACTORY> -- deploy \
>   --admin <G…> --name MyPool --salt <32-byte hex> --oracle CCIMYFD65BWZUU7W3J74MAHGOQDZZ4CKVREPF725S3CE2F3IUZ5JXQV5 \
>   --backstop_take_rate 1000000 --max_positions 4 --min_collateral 0
> ```
> Our testnet pool built this way ([`CDSZ2MMA…3HTZ`](https://stellar.expert/explorer/testnet/contract/CDSZ2MMAW4TR2XCOGRCZ4D3XQ7Q74UPOV3VOSIX4CY3NHYJOI2T43HTZ)) lent 500 USDC on 10 wbTSLA on a weeknight ([tx](https://stellar.expert/explorer/testnet/tx/f7b26490ede55cc303dcbc31355e399f00fd5e49117ffa704279c5bf0de9739e)) and refused a borrow $1 over its limit. It uses its own backstop, because activating a pool on Blend's shared testnet backstop takes about 168k BLND of LP. The full steps, reserves and keeper duties: [BLEND.md](../contracts/weekend-guard/BLEND.md) and [`scripts/blend-pool.sh`](../contracts/weekend-guard/scripts/blend-pool.sh). Someone must keep the guard fresh: a Pyth `refresh` at least daily on weekdays, `refresh_mark` at least hourly at weekends.

The deployed guard's rules (`default_config()`, also the testnet config; read it with `config()`):

| Setting | Default | Meaning |
|---|---|---|
| `max_age` | 300 s | a regular-session Pyth price is served while at most 5 min old (this always wins, weekend or not) |
| weekend window | Fri 20:00 UTC → Mon 14:30 UTC (`fri_close` 72,000 s, `mon_open` 52,200 s after 00:00 UTC) | the only time the forecast can be served |
| `ref_max_age` | 4 days | the Friday reference (the newest stored Pyth price) must be this fresh for the weekend path |
| `mark_max_age` | 3,600 s | a weekend snapshot is served while at most 1 h old |
| `max_move_bps` | 300 | each snapshot moves at most 3% from the previous one; the first of a weekend moves at most 3% from Friday's reference |
| `min_interval` | 300 s | at most one snapshot per token every 5 min |
| `band_bps`, `policy` | 1,000, `Refuse` | a snapshot more than ±10% from Friday's reference is refused (`Clamp` would cut it to the band edge instead) |
| `min_publishers` | 3 | for Pyth prices |

Both writes are permissionless: `refresh(update: Bytes) -> Result<u32, Error>` stores a verified Pyth price, and `refresh_mark(token: Address) -> Result<PriceData, Error>` snapshots Weekend Bell's forecast (inside the window only). Guard v2.1 (the live Guard v2 since 23 Dec) stores the forecast's time-weighted average over the last `mark_twap` seconds (300), read from Weekend Bell's SEP-40 `prices` history; a trade in the same transaction has zero weight. It fails with `MarkUnavailable` if the history does not cover the whole period, and with `#14 MarkBeforeWindow` if the forecast in force at its start belongs to an earlier window. Guard v1 reads `lastprice`. The live keeper calls `refresh_mark` at least every 45 minutes per token through the weekend, and again 5 minutes after the forecast changes. It skips a forecast stamped before the weekend window.

`quote(asset: Asset) -> (Verdict, Option<PriceData>)` is `lastprice` plus the reason:

| Verdict | Price | When |
|---|---|---|
| `Regular` | Pyth | a regular-session Pyth price at most `max_age` old |
| `Weekend` | the capped forecast | in the window, Friday reference fresh, snapshot from this weekend and at most 1 h old, within ±10% |
| `WeekendClamped` | the band edge | as above but outside the band, with policy `Clamp` |
| `UnknownAsset` | `None` | not `Stellar(token)`, or the token is not registered |
| `StalePrice` | `None` | no fresh Pyth price and not in the weekend window (overnight, a holiday like Fri 25 Dec before 20:00 UTC, or a stopped keeper) |
| `NoReference` | `None` | in the window, but the Friday reference is missing or older than 4 days |
| `StaleMark` | `None` | in the window, but no snapshot from this weekend, or it is over 1 h old |
| `Diverged` | `None` | the snapshot is outside ±10% and the policy is `Refuse` |

On `None`, the demo lender ([`contracts/weekend-guard/lender`](../contracts/weekend-guard/lender)) stops new borrows and withdrawals against debt but still accepts repayments. Its test `weekend_mark_keeps_the_pool_open_and_bounds_an_attack` pushes the forecast to 100× and shows the attacker can borrow at most what the +10% band allows. Snapshots carry the snapshot's ledger time as their `timestamp`.

## What it costs to move the forecast

```rust
pub fn mark_cost(env: Env, market_id: u32, target_bps: i32) -> Result<MarkCost, Error>

pub struct MarkCost {
    pub bucket: u32,       // the top range for an upward move, range 0 for a downward one
    pub shares: i128,      // shares of that range to buy, 7 decimals
    pub cost: i128,        // total price including the fee, test USDC with 7 decimals
    pub mark_before: i128, // implied_open now
    pub mark_after: i128,  // implied_open after the trade
}
```

`target_bps` is relative to the current forecast (`100` = +1%, `-100` = −1%). Buying only the outer range is the cheapest way to shift the market maker's mean, so `cost` is a lower bound on what any single trade needs to move the forecast that far. It scales linearly with the market's liquidity `b`. Errors: `BadParams` (#13) for 0 or `|target_bps| > 10000`, `Unreachable` (#22) if the move goes past the outer range's midpoint or needs more than the share cap.

**`cost` is capital, not a loss.** It is what one trade must put in to move the forecast. Sold back at once, the pusher gets almost all of it back and loses only the 1% fee each way. So:
- A **flash push** (buy, `refresh_mark`, sell, in one transaction) costs about 2% of `cost`: about $3.34 for a 3% move at b = 300.
- A push that must **stay** on the market costs more, because anyone can trade against it. After trading closes (Sunday 18:00 ET) it must be held to Monday's settle: about $1,261 expected loss for a −6.9% push at b = 300 (if the opening odds are right).

A lender's protection is the guard: at most one 3% step per 5 minutes, never past ±10% of Friday's close. `mark_cost` shows how much capital a push ties up; it is a transparency number, not a deterrent on its own. Since Guard v2.1 (23 Dec), a push bought and sold back in one transaction never reaches the guard ([testnet proof](https://stellar.expert/explorer/testnet/tx/75016f52687be074703e916a828378c96159fdd731e019cb333d1a937a4514df): v2 stored $103.00, v2.1 $100.00); a held push counts for the time it is held. Point a pool at Guard v2.1 (`CCIMYFD6…`), not v1.

**Ceiling.** The live markets' outer ranges have midpoints at ±7%, so their forecast cannot move further than about ±7% from Friday's close (`Unreachable` beyond that). The guard's ±10% band therefore never binds on live markets.

Other read-only helpers on Weekend Bell: `get_market(market_id) -> Market`, `market_count() -> u32`, `implied_open(market_id) -> i128` (the forecast, 7 decimals), `odds(market_id) -> Vec<i128>` (each range's probability, scaled by 1e7), `feed_of(symbol) -> Option<u32>`.

## Try it from the CLI

Stellar CLI 30 needs a `--source-account` even for a read; with `--send=no` any funded testnet address works (no key needed), for example the v3 admin's public address used below.

```bash
SRC=GBM42LKQIZN2TOWOM2C4FBU62GKDJAWIKMLOYQ6HVVMPUNUED6HYXFBU
BELL=CBY7KWF4AZPOCT2GSEPBWLUMMNUFTRMHEN2DLEFTCWEIOZ6XQRK2SZ6D
GUARD=CBHKP3SA52PUZVMQOWURMHXOS6VB4XXLMGVF4QXXRS7PFUYJZZTVHRBT
SBX=CDJUCKGKD6TI4VAH2C62KZ5N5Q2R634WO5CSZE7GKBO464JLPDFQZQ3Q
WBTSLA=CBBOWUGDCU3QNFX65RONMVMMRFJXOPNORUVI7CHLQ5MSBN67CVYBOGYG
inv() { stellar contract invoke --network testnet --source-account $SRC --send=no --id "$@"; }

inv $BELL -- base                                          # {"Other":"USD"}
inv $BELL -- decimals                                      # 7
inv $BELL -- assets                                        # [{"Other":"TSLA"},{"Other":"QQQ"},{"Other":"VOO"},{"Stellar":"CBBOW…"},…]
inv $BELL -- lastprice --asset '{"Other":"TSLA"}'          # null until the first live v3 market (Thu 24 Dec)
inv $BELL -- lastprice --asset "{\"Stellar\":\"$WBTSLA\"}" # the same point, by token address
inv $GUARD -- quote --asset "{\"Stellar\":\"$WBTSLA\"}"    # ["StalePrice",null] on a weekday evening

# Practice sandbox (Hyperliquid prices signed by our test key): works at any hour
inv $SBX -- lastprice --asset '{"Other":"TSLA"}'           # {"price":"<7 decimals>","timestamp":<unix s>}
inv $SBX -- prices --asset '{"Other":"TSLA"}' --records 3  # newest first
N=$(( $(inv $SBX -- market_count) - 1 ))                   # newest round (one of TSLA, US100, US500)
inv $SBX -- get_market --market_id $N                      # symbol, ref_price, edges_bps, close_ts, status…
inv $SBX -- mark_cost --market_id $N --target_bps 100      # {"bucket":11,"cost":…,"mark_after":…,"mark_before":…,"shares":…}
inv $SBX -- mark_cost --market_id $N --target_bps=-100     # a negative value needs the = form
```

The sandbox's `lastprice` belongs to its newest round; to read a specific practice round use `get_market` and `implied_open` (see [PRACTICE.md](PRACTICE.md)).

## Rust: a consumer contract

The types match the `sep-40-oracle` crate, so its `PriceFeedClient` works too. Without the dependency:

```rust
use soroban_sdk::{contractclient, contracttype, Address, Env, Symbol};

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData { pub price: i128, pub timestamp: u64 }

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Asset { Stellar(Address), Other(Symbol) }

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum Verdict { Regular, Weekend, WeekendClamped, UnknownAsset, StalePrice, NoReference, StaleMark, Diverged }

#[contractclient(name = "GuardClient")]
pub trait Guard {
    fn decimals(env: Env) -> u32;
    fn lastprice(env: Env, asset: Asset) -> Option<PriceData>;
    fn quote(env: Env, asset: Asset) -> (Verdict, Option<PriceData>);
}

/// Collateral value of `amount` stock tokens (7 decimals) in USD (7 decimals), or None to pause.
pub fn collateral_value(env: &Env, guard: &Address, stock: &Address, amount: i128) -> Option<i128> {
    let feed = GuardClient::new(env, guard);
    let p = feed.lastprice(&Asset::Stellar(stock.clone()))?; // None: stale, diverged or unknown: stop borrowing
    Some(amount * p.price / 10_000_000)                      // decimals() == 7
}
```

To read the raw forecast instead, call `lastprice(Asset::Other(Symbol::new(&env, "TSLA")))` on Weekend Bell with the same client shape, and apply the staleness checks above yourself. The guard's own call into Weekend Bell is `read_mark` in [`contracts/weekend-guard/src/lib.rs`](../contracts/weekend-guard/src/lib.rs).

## TypeScript: `markInfo`

[`web/src/lib/markInfo.ts`](../web/src/lib/markInfo.ts) (tested in `markInfo.test.ts`) turns one market snapshot plus the `lastprice` answer into what a developer wants to see, and the app's **For developers** page shows it per stock:

| Field | Meaning |
|---|---|
| `kind` | `forecast`, `verified-open` or `none` (voided, or no price yet) |
| `price`, `ts` | what `lastprice` returns, in dollars, and its timestamp |
| `p10`, `p90` | the likely range: the 10th and 90th percentile of the market's odds (forecasts only) |
| `costUp`, `costDown` | test USDC to move the forecast ±1%, from `mark_cost(±100)` when read from the contract (`costSource: 'contract'`), else a local LMSR estimate (`'estimate'`) |
| `ref` | the reference price (Friday's close for a live market) |
| `closeAt`, `openAt` | when trading closes and when the result is taken (ms) |
| `open` | the verified open, once settled |

The same file exports `cliLine(contractId, symbol)` and `rustSnippet(contractId, symbol)`, the copy-ready lines on that page.

## Limits

- Testnet only. The money is self-issued test USDC; weekend 2's trades come from three house bots run by us (`wb-alice`, `wb-bob`, `wb-carol`); any outside trade would be listed separately.
- The admin is a single trusted key that can replace the verifier (`set_verifier`). It cannot choose a settlement price: `settle` accepts only the one signed message at the exact open timestamp.
- Unaudited: an internal review only ([REVIEW_CONTRACT.md](REVIEW_CONTRACT.md)).
- Pyth's 09:30:00.000 price is Pyth's aggregate, not the exchange's official opening-auction print.
