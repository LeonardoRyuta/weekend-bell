# Weekend Bell: engineering spec (v3)

The original build spec (17 Dec 2026), updated for contract v3 (21 Dec 2026). The exact as-built interface, with every rule and error code, is [`contracts/weekend-bell/INTERFACE.md`](../contracts/weekend-bell/INTERFACE.md); where the two differ, INTERFACE.md wins.

Weekend Bell produces a weekend price for US stocks and ETFs: during the weekend people trade where a stock will **open on Monday**, and the market's implied open is served as a SEP-40 feed (the weekend mark). Each market is fully paid: there is no leverage and nothing can be liquidated. A contract-run LMSR market maker with a known maximum loss quotes every trade. Settlement uses the **Pyth Pro signed price at exactly Monday 09:30:00.000 New York time, regular session**, and Pyth's on-chain verifier on Stellar checks it.

- **Toolchain:** soroban-sdk 30.0.0, Stellar CLI 30.0.1 (path set via the `STELLAR_CLI` env var if it is not on `PATH`), JS `@stellar/stellar-sdk` 17.4.x, Node 22.12 or later.
- **Network:** Stellar testnet only.

## Repo layout
```
contracts/weekend-bell/     Rust Soroban contract (crate name weekend_bell), v3
contracts/weekend-guard/    SEP-40 oracle router (Pyth on weekdays, Weekend Bell mark at weekends) + demo lender
contracts/faucet/, mock-verifier/, pyth-sign/   test USDC faucet, synthetic-mode verifier, test signer
keeper/                     TypeScript: deploy, open/settle markets, bots, rolling sandbox, scoreboard, demo
web/                        Vite + React + TS app (smart accounts, Privy, passkeys, Stellar Wallets Kit)
fixtures/pyth/              Local only, gitignored: real signed Pyth messages, index.json
backtest/                   Research backtest (python)
docs/                       Architecture, mechanism, oracle, backtest, testnet log, this spec
deployments/                testnet.json (v3 main), sandbox.json (rolling practice sandbox)
```
- Secrets are never committed. The Pyth key is kept outside the repo, and code reads it from the env var `PYTH_API_KEY`.
- Stellar identities are kept by the Stellar CLI (`wb-admin`, `wb-funder`, `wb-alice`, `wb-bob`, `wb-carol`, `wb-sbx-admin`); CI reads the sandbox ones from GitHub secrets.

## Pyth facts (verified 17 Dec 2026)
- **Pyth Lazer verifier:**
  - testnet `CAYFT5JE3UQTKT4Q6ZOZK4FXVYVT6RE3MFC7STA4UB6WAEGBT65MRU52`
  - mainnet `CACZ3GBAKUPIAFRILUFO27J5RUH5GJ2VSJ46LP6GJYSKGDRTQ5MS3HCH`
  - `verify_update(data: Bytes) -> Result<Bytes, ContractError>` returns the **inner payload** once the secp256k1 signature is checked against the trusted signer `03a4380f…155b`.
  - Errors: 3 InvalidMagic, 4 TruncatedData, 5 InvalidPayloadLength, 6 SignerNotTrusted, 7 SignerExpired, and others.
- **Fetching messages:** `POST https://pyth-lazer.dourolabs.app/v1/price` with header `Authorization: Bearer <key>` and body:
  ```
  {"timestamp": <µs>, "priceFeedIds":[1435], "properties":["price","bestBidPrice","bestAskPrice","exponent","publisherCount","marketSession","feedUpdateTimestamp","confidence"], "formats":["leEcdsa"], "channel":"fixed_rate@200ms", "jsonBinaryEncoding":"hex", "parsed":true}
  ```
  - The signed message is in `.leEcdsa.data` (hex).
  - The latest message comes from `POST /v1/latest_price` with the same body minus the timestamp.
- **Feeds:** TSLA = 1435, QQQ = 1363, VOO = 1472. All use exponent −5. The trial key covers only these three among equities.
- **Inner payload layout:** all little-endian. The example is the **synthetic** test vector from `contracts/mock-verifier/README.md`: invented price, signed by a public test key, not Pyth data. Pyth's terms do not allow publishing real signed payloads.
  ```
  75d3c793 | 002a6ce098620600 (ts µs = 1797258600000000) | 03 (channel: 3 = fixed_rate@200ms) | 01 (n feeds)
  9b050000 (feed id 1435) | 08 (n props)
  00 005a620200000000   price i64 = 40000000 (×10^-5 = 400.00, synthetic)
  01 fb59620200000000   bestBidPrice i64
  02 055a620200000000   bestAskPrice i64
  04 fbff               exponent i16 = -5
  03 0a00               publisherCount u16 = 10
  09 0000               marketSession u16: 0 = regular, 1 = preMarket, others = post/overnight/closed
  0c 00                 feedUpdateTimestamp: Option<u64> (1 flag byte, then u64 if the flag is 1)
                        v3: when the price last changed; equal to the timestamp when fresh
  05 e803000000000000   confidence u64 = 1000
  ```
  - The parser must handle these 8 property ids in any order and reject unknown ids, returning `BadPayload`.
  - Pyth's open-source crate `pyth-lazer-protocol` (github.com/pyth-network/pyth-crosschain, `lazer/sdk/rust/protocol`) is the reference for property encodings.
- **Fixtures (local only, gitignored; Pyth's terms forbid redistributing signed data):** `fixtures/pyth/<SYM>_<monday-date>.json`, each with keys `reference`, `open` and `premarket`. Each holds `timestamp_us`, `payload_hex` (the full signed leEcdsa message) and `parsed`. `index.json` lists the `meta` for each file: ref_ts_us, open_ts_us, ref_price, open_price, gap_bps.

## Contract `weekend_bell`

**Units**
- Collateral is a Stellar Asset Contract token with 7 decimals (test USDC).
- **One share pays 1 token = 10_000_000 base units if its bucket wins.**
- Share amounts and costs are i128 in token base units.
- LMSR maths is i128 fixed point at **1e18**, using log-sum-exp for stability. All rounding favours the pool: cost rounds up, proceeds round down.

**Buckets**
- 2–16 outcomes (v3). `edges_bps: Vec<i32>` has 1–15 strictly increasing gap edges in basis points, each within ±10000. The v2 default is 11 ranges, `[-600,-400,-250,-150,-50,50,150,250,400,600]`; v3 markets default to 12 ranges with an extra 0 edge, so "higher / lower than Friday" are exact.
- `gap_bps = (open_price - ref_price) * 10000 / ref_price`, computed as i128 and truncated toward negative infinity.
- Bucket 0 is gap < e0. Bucket k is e_{k-1} ≤ gap < e_k. The last bucket is gap ≥ the last edge.

**LMSR**
- `prior_bps: Vec<u32>` has one entry per bucket, summing to 10000, each at least 1.
- q0_i = b·ln(p_i). Outstanding shares s_i ≥ 0, and q = q0 + s.
- C(q) = b·ln Σ exp(q_i/b).
- buy(Δ ≥ 0) costs C(q+Δ) − C(q). sell(Δ ≥ 0, with Δ_i ≤ the user's position) returns C(q) − C(q−Δ).
- Price of bucket i = exp(q_i/b) / Σ exp(q_j/b).
- **Funding:** at creation the funder deposits `ceil(b·ln(1/min_i p_i))`, the maximum possible loss.
- **Solvency invariant**, asserted after every trade: pool collateral ≥ max_i s_i.
  - pool collateral = funder deposit + Σ net trade cost, excluding fees.
- **Fee:** `fee_bps` of the gross cost or proceeds, charged on top for buys and deducted for sells. It accrues to `fees` for the funder.

**Lifecycle**
1. `Open`, from creation to `close_ts`: trading allowed.
2. `Closed`, from `close_ts` until settlement: no trading.
3. `Settled`: claims allowed.
4. `Voided`, possible if not settled by `max(open_ts, close_ts) + 72 h`: refunds at the odds frozen at void time (v2; see REVIEW_CONTRACT C1).

**Settlement (v3).** `settle` needs the exact 09:30:00.000 message (timestamp, channel 3, feed, session 0, `publisherCount ≥ min_publishers`) **and** a fresh `feedUpdateTimestamp` (at most 1 s old), else `StaleOpen`. If the open provably carries an old price, `settle_late(id, stale_open, fallback)` accepts only the message at exactly open + 300 s, which must pass every check and be fresh. See [ORACLE.md](ORACLE.md).

**Functions (v3 summary; signatures and rules in INTERFACE.md)**
- Admin: `__constructor(admin, token, pyth)`, `set_feed(symbol, feed_id)`, `set_verifier(pyth)`, `map_asset(token, symbol)`.
- Lifecycle: `create_market(funder, symbol, feed_id, ref_payload, ref_ts_us, open_ts_us, close_ts, b, fee_bps, edges_bps, prior_bps, replay, min_publishers)` (admin + funder auth), `buy`, `sell`, `settle`, `settle_late`, `claim`, `void_market`, `refund`, `withdraw_funder`.
- Views: `get_market`, `market_count`, `odds`, `quote_buy`, `quote_sell`, `position`, `implied_open`, `mark_cost(id, bps)`.
- SEP-40 (`sep-40-oracle` 1.4.0 surface): `base`, `assets`, `decimals` (7), `resolution`, `price`, `prices`, `lastprice` for `Asset::Other(symbol)` or a mapped `Asset::Stellar(token)`. Each symbol keeps a 32-point mark history written only by its live (non-replay, b ≥ 10 tokens) market: `implied_open` while trading, the verified open once settled.

**Events:** `("wb", <name>, market_id)` for create, buy, sell, settle (with `late`, `settle_ts_us`), claim, void, refund, withdraw; admin events `feed`, `verifier`, `asset`.

**Errors** (u32): 1 NotFound … 16 NotVoided as before, then 17 UnknownSymbol, 18 TooFewPublishers, 19 StaleOpen, 20 NotStale, 21 StaleFallback, 22 Unreachable.

**Tests**
- **Unit tests** run on synthetic signed payloads in Pyth's exact format (`contracts/pyth-sign`) on a fresh clone, and additionally on the private real archive when it exists locally. The verifier in unit tests is a mock contract doing the same secp256k1 recovery as Pyth's. Integration on testnet uses the real verifier.
- **Settlement cases:** genuine open settles. Pre-market is rejected with WrongSession. Wrong timestamp, wrong feed, and a reference used as the open are all rejected.
- **Properties:** solvency holds under random trade sequences. Buying then selling never makes a profit. The maths stays within 1e-9 relative of an f64 reference. Odds sum to 1.
- **Budget:** measure CPU instructions for every call on the optimized Wasm (v3: buy about 5.3M, settle 3.2M, settle_late 5.6M, mark_cost 17.5M; limit 100M).
- **Count (v3):** 58 `weekend_bell` tests; CI runs them with the guard (31), lender (4), faucet (5) and mock verifier (3).

## Keeper (TypeScript)
Commands are listed in [`keeper/README.md`](../keeper/README.md). Since the spec: `settle` handles stale opens with `settle_late`; `bots --strategy weekend` runs our three house bots (`wb-alice`, `wb-bob`, `wb-carol`); `sandbox:deploy` / `sandbox:cycle` run the rolling practice sandbox from GitHub Actions (`sandbox-runner.yml`: 60-minute rounds, a new one every 30 minutes); `scoreboard` writes derived accuracy numbers for the web app.

## Web app
- Vite + React + TypeScript on `@stellar/stellar-sdk`, hosted on GitHub Pages; reads `web/public/deployments*.json`.
- **Pages:** Markets (practice / live toggle), Market detail (pick a price range or presets, or draw the odds; plain-language ticket; position; weekend-mark panel; settlement and claim), Scoreboard, How it works.
- **Wallets:** Google or email via Privy, a passkey, or a test wallet (throwaway key in the browser), each owning an OpenZeppelin smart account with fees paid by OpenZeppelin Channels (testnet, unaudited by us); or a Stellar wallet extension through Stellar Wallets Kit (Varial, formerly Freighter, xBull, Lobstr, Albedo, Rabet, Hana) on a classic account. One-click setup: account, trustline where needed, faucet drip.
- Style: clean, dark, financial. No generic templates.
