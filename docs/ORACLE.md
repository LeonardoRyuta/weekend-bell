# Oracle: the weekend mark out, Pyth's signed open in

Weekend Bell is an oracle in both directions. **Out:** while a market trades, its implied Monday open (the *weekend mark*) is served as a SEP-40 price feed that other contracts read. **In:** each market settles on **Pyth Pro's signed price for the stock at exactly Monday 09:30:00.000 New York time, regular session**, checked on chain by Pyth's own verifier. This note covers the mark first, then the message format, the exact settlement rule, and why exactly one message can settle a market.

## The weekend mark: market to SEP-40 to guard to lender

```mermaid
flowchart LR
  T[Trader buy / sell] --> WB[weekend_bell<br/>LMSR odds]
  WB -->|implied_open after every trade| H[(mark history<br/>32 points per symbol)]
  S[settle: verified<br/>Pyth open] -->|replaces the mark| H
  H -->|lastprice / price / prices<br/>SEP-40| G[Weekend Guard<br/>refresh_mark, weekend only]
  G -->|3% step cap, ±10% band<br/>around Friday close| GP[guard lastprice]
  PY[Pyth weekday price<br/>refresh, verified] --> GP
  GP -->|lastprice Stellar token| L[demo lender<br/>borrow up to 50% LTV]
```

- **What the mark is.** `implied_open` = Friday's reference × (1 + the odds-weighted midpoint of the gap ranges), 7 decimals, never negative. The symbol's current live market (newest, non-replay, `b` ≥ 10 tokens) stores it at creation and after every `buy` and `sell`, stamped with the ledger time.
- **What SEP-40 serves.** `lastprice(asset)` is the newest point; `price(asset, ts)` the newest at or before `ts`; `prices(asset, n)` the newest `n`. `asset` is `Other(symbol)` or `Stellar(token)` after `map_asset`, the form Blend calls. At settlement the verified open becomes the newest point, so between weekends `lastprice` is the last real Monday open. Exact semantics: [`INTERFACE.md`](../contracts/weekend-bell/INTERFACE.md).
- **What moving it costs.** `mark_cost(id, bps)` returns the cheapest single trade that moves the mark by `bps` (a lower bound for any one trade). Default ranges, b = 100 test USDC, 1% fee: +1% costs about 15.6, −3% about 56.2, and the cost scales linearly with `b`.
- **How a lender uses it.** [Weekend Guard](../contracts/weekend-guard/README.md) serves Pyth's verified price on weekdays and, inside the weekend window, a snapshot of the mark taken by the permissionless `refresh_mark`: at most every 5 minutes, at most 3% from the previous snapshot, refused (or clamped) beyond ±10% of Friday's close, never older than 1 hour. The demo lender calls the guard's `lastprice(Stellar(wbTSLA))` and fails closed on `None`.
- **On testnet.** The guard's mark oracle is set to v3 ([`5de98e10…`](https://stellar.expert/explorer/testnet/tx/5de98e1041371b4bc5772069127aa5acd552cec60fab805810cba0c9f0ba6500)); a real Pyth refresh, a `lastprice` read and a lender borrow are in [`TESTNET_LOG.md`](TESTNET_LOG.md#weekend-guard-and-demo-lender-21-dec-2026). Those ran on a weekday (Pyth path). The weekend path runs from Fri 25 Dec 20:00 UTC; until then it is covered by the guard's 31 tests and the lender's 4, including a 100x push on the mark.

Read it yourself against the practice rounds (Hyperliquid prices signed by our test key, not Pyth data):

```bash
stellar contract invoke --network testnet --source-account <any funded testnet address> --send=no \
  --id CDJUCKGKD6TI4VAH2C62KZ5N5Q2R634WO5CSZE7GKBO464JLPDFQZQ3Q -- lastprice --asset '{"Other":"TSLA"}'
```

## Settlement on one signed Pyth message

> **About the bytes shown here.** Pyth's terms allow submitting Pyth's signed updates on chain through the Pyth contracts. They do not allow redistributing the data itself (Douro Labs data terms §1.4 and §2.7). This repo therefore contains **no real Pyth payloads or prices**. The byte example below is a **synthetic test vector**: an invented price, signed by a public test key in Pyth's exact format. It comes from [`contracts/mock-verifier/README.md`](../contracts/mock-verifier/README.md).

## Pyth Pro (Lazer) on Stellar

| | |
|---|---|
| Verifier, testnet | `CAYFT5JE3UQTKT4Q6ZOZK4FXVYVT6RE3MFC7STA4UB6WAEGBT65MRU52` |
| Verifier, mainnet | `CACZ3GBAKUPIAFRILUFO27J5RUH5GJ2VSJ46LP6GJYSKGDRTQ5MS3HCH` |
| Function | `verify_update(data: Bytes) -> Result<Bytes, ContractError>`: checks the secp256k1 signature against the trusted signer and returns the inner payload |
| Trusted signer | `03a4380f…155b` (the same on testnet and mainnet) |
| Message format | `leEcdsa` (little-endian, ECDSA secp256k1), as Pyth's docs require for Stellar |
| Feeds used | TSLA = 1435, QQQ = 1363, VOO = 1472, exponent −5 |

Messages come from `POST https://pyth-lazer.dourolabs.app/v1/price` with an API key. The request body names the timestamp (µs), the feed ids, the properties, `"formats":["leEcdsa"]` and `"channel":"fixed_rate@200ms"`. The signed bytes are in `.leEcdsa.data`. The keeper's `fetch-pyth` command and `npm run demo` (with your own `PYTH_API_KEY`) do this.

## Envelope (what `settle` receives)

```
offset  size  field
0       4     magic            e4 bd 47 4d
4       32    signature r      big-endian
36      32    signature s      big-endian, low-s
68      1     recovery id
69      2     payload length   u16 little-endian
71      n     payload          (returned by verify_update)
```

The verifier computes `keccak256(payload)`, recovers the signer from that hash and the signature, and accepts only the trusted key. If a single byte is changed, Pyth's verifier returns error #6 `SignerNotTrusted`. Our contract calls the verifier with `try_invoke_contract` and maps any verifier error to its own `BadPayload` (#4).

**Synthetic test vector** (137 bytes; secret key 32 × `0x42`, a public test key that must never be used for anything real; compressed public key `0324653e…ab1c`):

```
e4bd474d                                                          magic
3983cf90d2532edef5ed99aca903b71155445bf417d97940376c0a1222a89855  r
5b945947ff10d6475e2db0959af3eef1e542c8f7c71bc4e6858116bff86111e8  s
01                                                                recovery id
4200                                                              payload length = 66
75d3c793…                                                         payload (below)
```

## Inner payload

All integers are little-endian. These are the 66 payload bytes of the synthetic vector: Mon 14 Dec 2026 09:30:00.000 ET, feed 1435, **invented price 400.00**.

```
75d3c793                 magic
002a6ce098620600         timestamp_us u64 = 1797258600000000   (Mon 14 Dec 2026 14:30:00.000 UTC = 09:30:00.000 ET)
03                       channel u8 = 3 (fixed_rate@200ms)
01                       number of feeds
9b050000                 feed id u32 = 1435
08                       number of properties
00 005a620200000000      price            i64 = 40000000  -> 400.00000 (synthetic)
01 fb59620200000000      bestBidPrice     i64 = 39999995
02 055a620200000000      bestAskPrice     i64 = 40000005
04 fbff                  exponent         i16 = -5
03 0a00                  publisherCount   u16 = 10
09 0000                  marketSession    u16 = 0 (regular)
0c 00                    feedUpdateTimestamp  Option<u64>: flag 0 = absent
05 e803000000000000      confidence       u64 = 1000
```

A real Pyth message for our request has the same fields in the same order. The only difference is that `feedUpdateTimestamp` is present (flag `01` followed by a u64), so the real message is 145 bytes. This published test vector keeps the property absent; `contracts/pyth-sign` has `encode_payload_upd` / `signed_message_upd` to write it, and v3 tests settle only on messages that carry a fresh one.

Our parser (`contracts/weekend-bell/src/payload.rs`, pure Rust) accepts property ids 0–13 in any order, as Pyth's `pyth-lazer-protocol` defines them. It rejects:
- an unknown id
- a truncated value
- trailing bytes
- a payload over 1024 bytes

We wrote our own parser and call the verifier with `invoke_contract`, because Pyth's `pyth-lazer-stellar-sdk` targets an older soroban-sdk than the 30.0 we use.

## The settlement rule

`settle(market_id, open_payload)` is permissionless. It needs the market to be `Open` and the ledger time to be at or after `close_ts`. Then, in this order:

| # | Check | Error if not |
|---|---|---|
| 1 | `verify_update` accepts the message (Pyth's signature) | `BadPayload` (4) |
| 2 | `timestamp_us == market.open_ts_us`, **exactly** | `WrongTimestamp` (5) |
| 3 | `channel == 3` (`fixed_rate@200ms`) | `WrongChannel` (8) |
| 4 | the payload contains `market.feed_id` | `WrongFeed` (6) |
| 5 | `marketSession == 0` (regular) | `WrongSession` (7) |
| 6 | `publisherCount ≥ market.min_publishers` (default 3) | `TooFewPublishers` (18) |
| 7 | price present and > 0, exponent in [−18, 0] | `BadPayload` (4) |
| 8 | (v3) `feedUpdateTimestamp` present and at most 1 s before the open | `StaleOpen` (19) |

Then:
- If the exponent differs from the reference's, both prices are compared in a common scale.
- `open_price` is stored, `gap_bps = floor((open − ref)·10000/ref)`, and `winning` = the number of edges ≤ gap.

The **reference** uses the same checks at `create_market`: timestamp `== ref_ts_us`, channel 3, the registered feed, session 0, price > 0. The keeper picks Friday 15:59:59.800 ET (12:59:59.800 on early-close days), the last 200 ms mark of the regular session. It steps back 200 ms at a time, for up to 5 s, if that message is not regular-session.

Since v2:
- both timestamps must sit on the 200 ms grid
- the open must be at most 4 days after the reference
- a live market must stop trading before the open

## Stale opens: the v3 fallback (`settle_late`)

Since 23 Mar 2026, Pyth Pro equity feeds carry the last price forward while the market is closed. Each message can carry `feedUpdateTimestamp` (property 12): when the feed's price last actually changed. If the 09:30:00.000 message still holds Friday's price, settling on it would record "no move" whatever really happened.

**What the private archive shows** (aggregate numbers only, no prices):
- **128** archived opens carry `feedUpdateTimestamp`. In every fresh one it is **exactly equal** to the message timestamp.
- **8** VOO opens (Mar–May 2026) were stale: their `feedUpdateTimestamp` was **65.5 to 89.5 hours** old, i.e. Friday's price.
- Probing those 8 weekends after the bell, the feed first updated between **+90 s and +180 s**, and **all 8 were fresh by +300 s**.
- The earliest archive opens (January to early February 2026) do not carry the property at all; Pyth does not serve it for those dates. v3 refuses to settle on them.

**The rule** (`FRESH_TOL_US` = 1 s, `FALLBACK_DELAY_US` = 300 s):

| Call | Accepts | Error otherwise |
|---|---|---|
| `settle(id, open)` | all checks above, **and** `feedUpdateTimestamp` present and at most 1 s before the open | 19 `StaleOpen` |
| `settle_late(id, stale_open, fallback)` | `stale_open` passes the timestamp/channel/feed/session checks and its `feedUpdateTimestamp` is present and more than 1 s old | 20 `NotStale` |
| | `fallback` passes every `settle` check at exactly open + 300 s (09:35:00.000 ET) and is fresh | 21 `StaleFallback` |

A missing property proves nothing (the settler chooses which properties to request), so it is neither fresh nor stale. The settler therefore has no choice: a fresh open can only use `settle`; a stale open can only use the one message at 09:35:00.000; anything else voids after 72 h. The market records `settle_ts_us` and the `settle` event carries `late = true`. The 1 s and 300 s constants separate fresh from stale with a margin of hours, and cover the slowest observed update with a margin of 2 minutes.

## Why Monday's open and not the Sunday-night session

US stocks now trade on Sunday night. Nasdaq added a 9 p.m. to 4 a.m. ET night session on 6 Dec 2026 ([Equity Trader Alert 2026-46](https://www.nasdaqtrader.com/TraderNews.aspx?id=ETA2026-46)). NYSE Arca started the same night ([CNBC](https://www.cnbc.com/2026/12/06/nasdaq-nyse-arca-23-5-trading.html)). The trading week runs from Sunday 21:00 to Friday 20:00 ET, with a one-hour pause each weeknight ([Jones Day summary](https://www.jonesday.com/en/insights/2026/09/nyse-and-nasdaq-move-to-23hour-trading-day-overnight-session-is-an-evolution-but-not-yet-a-revolution)). Pyth Pro publishes night-session equity prices and flags them `overNight` ([Pyth Pro docs](https://docs.pyth.network/llms-price-feeds-pro.txt); [Pyth blog](https://www.pyth.network/blog/extended-hours-us-equity-data-moves-to-pyth-pro)).

Why we still settle at 09:30 Monday:

- **The gap is still there.** Stocks are shut from Friday 20:00 to Sunday 21:00 ET, 49 hours. Blend v2 refuses a price older than 24 hours. The weekend price is needed as much as before; only the window is shorter.
- **The night session is thin.** It opens with no auction ("opens on a continuous basis with no opening auction", Jones Day). Panelists at the SEC's roundtable described "relatively low volume throughout the rest of the night", and analysts expect overnight liquidity to stay thinner than the day's (CNBC). A thin first print is a cheaper settlement target to push.
- **09:30 opens the regular session.** Nasdaq's new day session keeps all the old hours, and the regular session opens at 09:30 with its opening auction, as before. Pyth flags that message `regular`. On 14 Dec, after 23/5 began, TSLA's 09:29:59.800 message was still `preMarket` and the 09:30:00.000 message `regular` ([above](#why-exactly-one-message-can-settle-a-market)). Weekend 1 (21 Dec) settled this way.

**What a Sunday-night market would need.** `create_market` takes the settlement time `open_ts_us` per market, so the time is a parameter. But `settle` accepts only regular-session messages (`WrongSession` otherwise), so a market settled on a night-session price needs a contract change. Weekend Guard also reads only regular-session Pyth prices. From Sunday 21:00 ET it keeps serving the weekend forecast, which stops trading at Sunday 18:00 ET. Reading the night session (a Sunday-night settlement, or a guard that moves to the night-session price once it trades) is on the roadmap, not built.

## Why exactly one message can settle a market

- **Fixed timestamps.** The `fixed_rate@200ms` channel publishes on exact 200 ms marks. There is a message for 09:30:00.000 and one for 09:29:59.800, and nothing in between. Requiring `timestamp == open_ts_us` picks one mark.
- **Channel and feed are pinned.** A message from another channel (for example real-time) or another stock cannot be used.
- **The session flag separates the pre-market.** When we fetched TSLA's messages for 14 Dec, the 09:29:59.800 message was flagged `preMarket` (session 1) and the 09:30:00.000 message `regular` (session 0). Requiring session 0 rules out every pre-market tick, including one stamped with the right time by mistake. The synthetic demo checks that case too.
- **The signature fixes the content.** Pyth signs the price for that feed at that mark. Whoever submits it cannot change it, because any changed byte fails verification.

So the submitter has nothing to choose: either the one valid message exists and anyone can submit it, or the market cannot settle and voids after 72 hours. This is why `settle` needs no challenge window and no trusted reporter. An earlier design accepted "the first regular message after 09:30" with a 10-minute challenge window. We replaced it once we saw that the 200 ms grid gives a single exact message.

**Disclosure.** Pyth's 09:30:00.000 price is an aggregate of its publishers' prices. It is **not** the exchange's official opening-auction print. The two can differ slightly (see the proof below).

## On-chain proof

Before writing the contract (17 Dec 2026), we passed Pyth's genuine signed TSLA message for Mon 14 Dec 2026 09:30:00.000 ET straight to Pyth's testnet verifier, in tx [`8018b904…1421e`](https://stellar.expert/explorer/testnet/tx/8018b904e7fdb592dec3936f17783952274619fe815791d4e69cd648fcf1421e):
- **Verification succeeded.** It returned the payload with timestamp 1797258600000000, channel 3 and feed 1435. The verified price is visible in the transaction itself; we do not repeat Pyth prices in this repo. It was within a few cents of the exchange's official open.
- **The same message with one byte changed** returned `Error(Contract, #6)` SignerNotTrusted.

The deployed contracts then repeated this inside `settle` on testnet, against Pyth's real verifier:
- v2: the settle with the 09:30:00.000 message succeeded; the 09:29:59.800 pre-market message, the Friday reference used as an open, and a flipped byte were each rejected (`WrongTimestamp`, `WrongTimestamp`, `BadPayload`).
- v3 (21 Dec 2026): a fresh open settled with `settle` ([`5e8b861d…`](https://stellar.expert/explorer/testnet/tx/5e8b861d58caeea7088433514319c9e090267961cbff2cd809b47e621bd3ac60), TSLA 9 Mar 2026), and a stale open was refused by `settle` (#19 `StaleOpen`, in simulation) and settled by `settle_late` with the 09:35:00.000 message ([`927d82f6…`](https://stellar.expert/explorer/testnet/tx/927d82f6f7b56381273c11433b7fa1113a5a69b587494bbc63584386bdd9ba37), VOO 13 Apr 2026).
- Live weekend 1 (18 → 21 Dec 2026) settled TSLA, QQQ and VOO on their 09:30:00.000 messages.

The transactions are in [`TESTNET_LOG.md`](TESTNET_LOG.md) and [`contracts/weekend-bell/TESTNET_SMOKE.md`](../contracts/weekend-bell/TESTNET_SMOKE.md).

## Real data vs synthetic data in this repo

| | Real Pyth data | Synthetic |
|---|---|---|
| Where | Fetched with your own key at run time (`PYTH_API_KEY=… npm run demo`, `fetch-pyth`, `open-weekend`, `settle`), then submitted on chain to **Pyth's verifier** | Built and signed locally with a test key (`keeper/src/synthetic.ts`, `contracts/pyth-sign`), checked by our **mock verifier** `contracts/mock-verifier` |
| In git | Never. `fixtures/pyth/` is a local archive and is gitignored. | The test vector, and the code that makes more |
| Used by | Live weekend markets, the operator's replays, the demo with a key, and contract tests run on the operator's machine against the archive | `npm run demo` without a key (the default, labelled **SYNTHETIC ORACLE: not Pyth data**), `cargo test` on a fresh clone, the web app's `?mock=1` |

The mock verifier matches Pyth's Stellar verifier in three ways: the same envelope, keccak256 over the payload only, and `secp256k1_recover` compared with a 33-byte compressed key. `weekend_bell` is the same Wasm in both modes; only the verifier address it was deployed with differs.

## Dependency: a Pyth Pro key

Verification is on chain and needs no key. **Fetching** a message needs a Pyth Pro API key. A free Pyth Terminal trial key (no card, 7 days) covers TSLA, QQQ and VOO among US equities. Keys are never committed. For live weekends, anyone holding a key can call `settle`, and the contract checks the rest.
