# Practice mode: real prices, any time of day

Practice runs on the rolling sandbox contract. Its rounds use **real prices from Hyperliquid's 24/7 equity perps** (trade.xyz, the `xyz` dex). Our keeper signs each price with a **sandbox test key**, and a mock verifier checks the signature. This is practice with test money. It is not Pyth data, and it is not the live weekend market.

| Symbol on chain | Display | Hyperliquid coin | What it is |
|---|---|---|---|
| `TSLA` | Tesla perp | `xyz:TSLA` | Perpetual future on Tesla stock, in dollars |
| `US100` | US100 (tracks Nasdaq-100) | `xyz:XYZ100` | Index perp, in index points (about 27,500) |
| `US500` | US500 (tracks S&P 500) | `xyz:SP500` | Index perp, in index points (about 7,300) |

Never call US100 or US500 "QQQ" or "VOO". They are index perps priced in points, not the ETFs.

---

## 1. Web spec (for the app)

### 1a. Metadata: `web/public/deployments.sandbox.json`
- `priceSource: "hyperliquid"`. `oracle` stays `"synthetic"`, which means a mock verifier and a test key; existing checks keep working.
- `symbols[]`: `{ symbol, feedId, name, label, tracks, source: "Hyperliquid", sourceUrl, hlCoin, hlDex: "xyz" }`. Use `name` and `tracks` for titles and subtitles. Link `sourceUrl` ("Prices: Hyperliquid · trade.xyz").
- `schedule`:
  - `roundSecs: 1800`: rounds end at :00 and :30 UTC.
  - `closeBeforeOpenSecs: 300`: trading closes 5 minutes before the end.
  - `refBeforeOpenSecs: 2100`: the next round opens at that close, with its reference taken then.
  - `tradingSecs: 1800`, `minTradingSecs: 600`, `runDelaySecs: 20`.
- `practice`: `infoUrl`, `wsUrl`, `priceRule`, `sourceCodes`, `settleAfterSecs`, `voidAfterSecs`, `sessions` (labels), `edgesFittedAt`, `edgesSample` and `retiredSymbols` (`SYNTH_A/B/C`). Hide retired symbols, or list them in history as "old practice (made-up prices)".

### 1b. A round, read from chain
Read each round with `get_market(id)` and `implied_open(id)`. Never use `lastprice`: the newest round wins it, so older rounds would show the wrong price.

| Field | Meaning |
|---|---|
| `ref_ts_us`, `ref_price` (exponent −5) | Start price: the Hyperliquid 1-minute close at the moment trading opened |
| `close_ts` (s) | Trading closes (end − 5 min) |
| `open_ts_us` | **Result time** E, at :00 or :30 UTC |
| `edges_bps`, `prior_bps` | The 12 price ranges as move vs the start price. The edges differ by symbol and session (§3), so read them per round |
| `status`, `open_price`, `winning` | The result, once settled |

Round states:
- **Trading**: now < `close_ts`.
- **Result in m:ss**: from `close_ts` to E.
- **Getting result**: E has passed and the round is still `Open`. The keeper settles a few seconds after E and retries on every run.
- **Settled**.
- **Voided**: no price within 72 h, refunds open.

The round to trade for a symbol is its newest market with `close_ts > now`. There is always one, except for a few seconds around each close.

**Paused.** If a symbol has no round with `close_ts > now` 90 s after the expected open (`E − 2100`, where E is the next :00 or :30 more than 5 minutes ahead), the keeper could not get a price. It never invents one. Fetch Hyperliquid from the browser:
- If that fails: "Practice paused: price source unreachable. Rounds resume when Hyperliquid answers."
- Otherwise: "Next round opening…".

### 1c. The live ticker must show the same price series the round settles on
That series is the **close of Hyperliquid 1-minute candles** (the last trade). Do not show `markPx`, `midPx` or `oraclePx` as "the price".
- **History** (for the chart since the start price): `POST https://api.hyperliquid.xyz/info` with `{"type":"candleSnapshot","req":{"coin":"xyz:TSLA","interval":"1m","startTime":<ref_ts_ms − 900000>,"endTime":<now_ms>}}`. This returns an array of `{t,T,s,i,o,c,h,l,v,n}` with string prices. A candle exists for every minute; when nothing traded, `n = 0` and `c` carries the previous close.
- **Live**: open `wss://api.hyperliquid.xyz/ws`, send `{"method":"subscribe","subscription":{"type":"candle","coin":"xyz:TSLA","interval":"1m"}}`, and read messages `{"channel":"candle","data":{t,T,s,i,o,c,h,l,v,n}}`. `data.c` is the current price. Replace the candle with the same `t`, append a new `t`. A `trades` subscription (`{"type":"trades","coin":…}`, `data[].px`) gives the same last-trade price tick by tick. Either is fine.
- CORS is `*`, no key is needed, and there are 10 WS connections per IP. One socket can subscribe to all three coins.
- **Move**: `gap_bps = floor((price − ref)/ref × 10000)`, the contract's rule. The live range is the number of edges ≤ `gap_bps`. Highlight it on the ladder: "if it ended now: this range".
- **Units**: TSLA in dollars with 2 decimals. US100 and US500 in points with 1 decimal and no `$`. Lead with the % move.

### 1d. "Check this price" (proof any judge can repeat)
- **Result**: the 1-minute candle ending at E is `t = E_ms − 60000`. One curl: `curl -s -X POST https://api.hyperliquid.xyz/info -H 'content-type: application/json' -d '{"type":"candleSnapshot","req":{"coin":"xyz:TSLA","interval":"1m","startTime":<E_ms-60000>,"endTime":<E_ms-60000>}}'`. Its `c` equals `open_price / 1e5`.
- **Start price**: the same call at `ref_ts_us/1000 − 60000` equals `ref_price / 1e5`.
- If they differ, the keeper used the mark price (§2). The settle and create transactions carry the source in the signed message's `confidence` property:
  - 0 = last trade;
  - 1 = Hyperliquid mark price (nothing traded in the 15 minutes before, or the last trade was more than 0.5% from the mark);
  - 2 = last trade on a quiet market, settled late, so no mark from that moment was available.

  Show "Mark price used (quiet market)" for code 1.
- Labels: "Prices: Hyperliquid (trade.xyz) · signed by our sandbox test key · practice only".

---

## 2. How a round runs (keeper: `sandbox:cycle`)

Code: `keeper/src/practice/` (`rounds.ts` schedule and price rule, `hl.ts` API client, `sessions.ts`, `edges.ts`, `chain.ts`), driven by `keeper/src/commands/sandbox.ts`.

- **Schedule.** The round ending at E (:00 or :30 UTC) is created at E − 35 min, the previous round's close. It trades until E − 5 min, then waits 5 minutes for its result.
  - The runner wakes 20 s after :00, :25, :30 and :55. At :25 and :55 it opens the next round per symbol; at :00 and :30 it settles the round that just ended.
  - A late run opens the current round with the last whole minute as reference. Under 10 minutes of trading left, it opens nothing.
- **Price at instant T** (reference and result): the close of the Hyperliquid 1-minute candle ending at T, i.e. the last trade before T.
  - If no trade happened in the 15 minutes before T, or that trade is more than 0.5% from `markPx`, the keeper uses `markPx` and flags it.
  - `markPx` has no history, so the fallback only applies when the mark was fetched within 2 minutes of T. A late settle keeps the candle close and flags a quiet market with code 2.
  - Flags appear in the cycle summary (the GitHub job summary of `sandbox-runner`) and in the signed message.
- **Signing.** A Pyth Lazer-layout message: `fixed_rate@200ms`, regular session, `feedUpdateTimestamp` = T (the contract's freshness rule), exponent −5, feed ids 990201–990203. It is signed with the sandbox test key, and the mock verifier `pythVerifier` checks it.
- **Hyperliquid down.**
  - Create: the round is skipped and logged as "Practice paused: price source unreachable". A reference is never invented.
  - Settle: retried on every run. HL keeps about 3.5 days of 1-minute candles, so a late settle still gets the exact candle.
  - A round never priced is voided once it is 72 h past its end (`void_market`, refunds open). Rounds that dropped out of the 60-market scan window are found by a bisection sweep.
  - There is no fallback to another venue: that would be a different instrument.
- **Feeds** (`set_feed`) are registered idempotently by the cycle on the existing sandbox contract, with no redeploy. The old `SYNTH_A/B/C` rounds are no longer created; any still open settle on the old synthetic walk.
- **House bots** (ours, labelled `wb-sbx-bot-1/2`) are off by default, because testnet rent makes each trade cost about 100 XLM. With `--bots` they make small noise trades ($5–8) on new rounds, leaning a random amount around the fitted prior.

## 3. Price ranges (bucket edges)

There are 12 ranges with an edge at 0, so "up or down" is a sum of ranges.

**Method:**
1. Take Hyperliquid's newest 5,000 30-minute candles per coin (9 Sep → 22 Dec 2026, about 104 days).
2. Compute close-to-close moves in bps, scaled by √(35/30) to the 35-minute reference → result horizon.
3. Split the moves by the session of the half hour they cover. A round that touches regular hours counts as regular.
   - **regular**: US market open, Mon–Fri 09:30–16:00 ET (13:00 on early closes).
   - **closed**: weekday pre-market, after hours and overnight.
   - **weekend**: Fri 20:00 → Sun 20:00 ET and NYSE holidays (no US venue trades).
4. Put the five edges on each side of 0 at the 1/6 … 5/6 quantiles of |move|, rounded to readable bps.
5. The prior is each range's historical win rate (up and down mirrored), floored at 1%.

Only these derived numbers are committed (`keeper/src/practice/edges.json`), never raw prices. Refit with `npx tsx keeper/src/practice/fit-edges.ts`.

Positive edges in bps (the negative side mirrors them, plus an edge at 0), fitted 22 Dec 2026:

| Symbol | Session | Moves | sd (bps) | Edges + | Historical hits per range (%) |
|---|---|---|---|---|---|
| TSLA | regular | 943 | 73 | 7, 15, 26, 40, 75 | 8.2 9.3 8.6 8.6 8.9 7.7 · 7.8 8.1 8.7 6.7 9.3 8.1 |
| TSLA | closed | 2565 | 35 | 3, 7, 13, 21, 35 | 8.0 8.4 8.2 9.2 8.5 7.1 · 7.5 9.1 9.4 8.4 8.4 7.7 |
| TSLA | weekend | 1490 | 16 | 1, 2, 4, 7, 13 | 8.0 8.5 7.9 9.9 6.4 5.2 · 8.9 7.8 9.6 9.4 9.3 9.0 |
| US100 | regular | 943 | 36 | 5, 10, 15, 24, 40 | 8.9 8.5 8.1 7.6 8.7 8.5 · 9.2 8.6 7.7 8.6 8.0 7.6 |
| US100 | closed | 2565 | 20 | 2, 5, 9, 14, 22 | 8.3 8.4 8.2 9.7 8.9 6.4 · 7.5 8.8 9.2 8.6 7.5 8.5 |
| US100 | weekend | 1490 | 12 | 1, 2, 3, 6, 10 | 8.1 7.3 10.9 5.6 8.1 6.6 · 9.9 9.6 6.8 11.5 6.1 9.5 |
| US500 | regular | 943 | 24 | 3, 6, 10, 16, 28 | 9.5 8.9 7.0 8.3 9.3 7.8 · 8.2 7.4 9.4 8.9 7.8 7.3 |
| US500 | closed | 2565 | 12 | 2, 3, 5, 8, 13 | 8.1 8.3 8.7 8.1 5.3 11.2 · 11.4 5.3 8.0 9.2 7.4 9.1 |
| US500 | weekend | 1490 | 8 | 1, 2, 3, 4, 7 | 8.7 7.0 4.4 6.2 9.7 12.1 · 14.2 8.8 6.4 6.3 7.0 9.3 |

Every range won roughly 1 round in 12 over the sample, so rounds don't all land in the middle. Weekend ranges for US500 are a few bps wide. The contract measures moves in whole bps (floored), so the smallest ranges are coarse, but they still spread.

## 4. Verified Hyperliquid facts (22 Dec 2026)
- `POST https://api.hyperliquid.xyz/info` `{"type":"metaAndAssetCtxs","dex":"xyz"}` lists `xyz:XYZ100` (index 0), `xyz:TSLA` (1) and `xyz:SP500` (52), with `markPx`, `oraclePx`, `midPx` and `dayNtlVlm`.
  - 24 h notional at the time: XYZ100 about $370M, SP500 about $282M, TSLA about $21M.
- 1-minute candles over the last 3.5 days, including the weekend of 19–20 Dec, have no missing minutes.
  - The longest run of no-trade minutes was 8 for TSLA and 3 for XYZ100 and SP500.
  - 30-minute candles over 104 days have no gaps. The perps trade 24/7.
- `candleSnapshot` returns at most the newest 5,000 candles per interval. The WS `candle` and `trades` channels stream the same last-trade series.
- Not checked: whether the info API blocks US IPs, and Hyperliquid's data licence (we show prices with attribution and commit only derived parameters).
