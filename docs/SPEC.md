# Weekend Bell: engineering spec (source of truth for all workstreams)

Weekend Bell lets people trade where a US stock or ETF will **open on Monday**, during the weekend. Each market is fully paid: there is no leverage and nothing can be liquidated. A contract-run LMSR market maker with a known maximum loss quotes every trade. Settlement uses the **Pyth Pro signed price at exactly Monday 09:30:00.000 New York time, regular session**, and Pyth's on-chain verifier on Stellar checks it.

- **Toolchain:** soroban-sdk 30.0.0, Stellar CLI 30.0.1 (path set via the `STELLAR_CLI` env var if it is not on `PATH`), JS `@stellar/stellar-sdk` 17.4.x, Node 22.12 or later.
- **Network:** Stellar testnet only.

## Repo layout
```
contracts/weekend-bell/     Rust Soroban contract (crate name weekend_bell)
keeper/                     TypeScript: deploy, create test USDC, open/settle markets, demo replay
web/                        Vite + React + TS app (Freighter wallet)
fixtures/pyth/              Real signed Pyth messages (one JSON per symbol per weekend), index.json
backtest/                   Research backtest (python), already done
docs/                       Architecture, mechanism and oracle notes
deployments/testnet.json    Contract IDs, token ID, admin public key (written by the keeper deploy)
```
- Secrets are never committed. The Pyth key is kept outside the repo, and code reads it from the env var `PYTH_API_KEY`.
- Stellar identities are kept by the Stellar CLI (`wb-admin`, `wb-funder`, `wb-alice`, `wb-bob`).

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
- 11 outcomes. `edges_bps: Vec<i32>` has 10 strictly increasing gap edges in basis points. The default is `[-600,-400,-250,-150,-50,50,150,250,400,600]`.
- `gap_bps = (open_price - ref_price) * 10000 / ref_price`, computed as i128 and truncated toward negative infinity.
- Bucket 0 is gap < e0. Bucket k is e_{k-1} ≤ gap < e_k. Bucket 10 is gap ≥ e9.

**LMSR**
- `prior_bps: Vec<u32>` has 11 entries summing to 10000, each at least 1.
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
4. `Voided`, possible if not settled by `open_ts + VOID_AFTER` (72 h): refunds.

**Types**
```rust
#[contracttype] pub enum Status { Open, Settled, Voided }   // "Closed" is derived from time
#[contracttype] pub struct Market {
  id: u32, symbol: Symbol, feed_id: u32, funder: Address,
  ref_ts_us: u64, ref_price: i64, exponent: i32,
  open_ts_us: u64, close_ts: u64 /* unix seconds, trading cutoff */,
  b: i128, fee_bps: u32, edges_bps: Vec<i32>, prior_bps: Vec<u32>,
  shares: Vec<i128> /* s_i outstanding */, collateral: i128, fees: i128, deposit: i128,
  status: Status, open_price: i64 /* 0 until settled */, winning: u32 /* 99 until settled */,
}
#[contracttype] pub struct PriceData { price: i128, timestamp: u64 }   // SEP-40 shape
#[contracttype] pub enum Asset { Stellar(Address), Other(Symbol) }    // SEP-40 shape
```

**Functions**
```rust
__constructor(admin: Address, token: Address, pyth: Address)
create_market(funder: Address, symbol: Symbol, feed_id: u32, ref_payload: Bytes, ref_ts_us: u64,
              open_ts_us: u64, close_ts: u64, b: i128, fee_bps: u32,
              edges_bps: Vec<i32>, prior_bps: Vec<u32>) -> u32
    // funder.require_auth(); verifies ref_payload via Pyth (timestamp == ref_ts_us, channel 3, feed == feed_id, session regular)
    // checks ref_ts_us < close_ts*1e6 <= open_ts_us; transfers deposit from funder
buy(user: Address, market_id: u32, shares: Vec<i128>, max_cost: i128) -> i128      // returns total paid incl. fee
sell(user: Address, market_id: u32, shares: Vec<i128>, min_return: i128) -> i128   // returns net received
settle(market_id: u32, open_payload: Bytes) -> u32           // permissionless; needs ledger time >= close_ts;
    // verifies timestamp == open_ts_us exactly, channel 3, feed, session 0 (regular); sets open_price, winning
claim(user: Address, market_id: u32) -> i128                  // pays position[winning] * 1e7, zeroes the position
void_market(market_id: u32)                                   // permissionless after open_ts_us/1e6 + 259200 if still Open
refund(user: Address, market_id: u32) -> i128                 // Voided: returns the user's net paid (fees not refunded)
withdraw_funder(market_id: u32) -> i128                       // after Settled: collateral - s_winning + fees; after Voided: remaining
// read-only
get_market(market_id: u32) -> Market
market_count() -> u32
odds(market_id: u32) -> Vec<i128>                             // 11 probabilities scaled 1e7, summing to about 1e7
quote_buy(market_id: u32, shares: Vec<i128>) -> i128          // incl. fee
quote_sell(market_id: u32, shares: Vec<i128>) -> i128         // net of fee
position(market_id: u32, user: Address) -> Vec<i128>
implied_open(market_id: u32) -> i128                          // expected opening price in 7 decimals: ref_price × (1 + Σ odds_i·mid_i)
    // bucket mids in bps: tails use e0-100 and e9+100, others the midpoint of their edges
// SEP-40 subset (the "weekend mark")
decimals() -> u32                                             // 7
lastprice(asset: Asset) -> Option<PriceData>                  // Asset::Other(symbol): implied_open of the newest Open market for that symbol
```

**Events:** publish on create, buy, sell, settle, claim and void. Topics are `("wb", "<name>", market_id)` and the data is the relevant amounts.

**Errors** (`#[contracterror]`, u32):
1 NotFound, 2 TradingClosed, 3 Slippage, 4 BadPayload, 5 WrongTimestamp, 6 WrongFeed, 7 WrongSession, 8 WrongChannel, 9 NotSettled, 10 AlreadySettled, 11 TooEarly, 12 NothingToClaim, 13 BadParams, 14 InsufficientPosition, 15 Insolvent, 16 NotVoided.

**Tests**
- **Unit tests** use real fixture payloads. The Pyth verifier is mocked in unit tests by a test contract that strips the signature and returns the inner payload. Integration on testnet uses the real verifier.
- **Settlement cases:** genuine open settles. Pre-market is rejected with WrongSession. Wrong timestamp, wrong feed, and a reference used as the open are all rejected.
- **Properties:** solvency holds under random trade sequences. Buying then selling never makes a profit. The maths stays within 1e-9 relative of an f64 reference. Odds sum to 1.
- **Budget:** measure cpu instructions for buy and settle and keep each under 50M.

## Keeper (TypeScript)
Commands, run from `keeper/` with `npm run <cmd>`:
- `deploy`: makes or funds identities with friendbot, creates the test USDC asset and SAC (issuer = wb-admin), deploys the contract with `pyth` set to the testnet verifier, and writes `deployments/testnet.json`.
- `faucet <G...>`: sends 1,000 test USDC to an address, adding a trustline when it is a CLI identity.
- `open-weekend --symbols TSLA,QQQ,VOO [--ref-ts <µs>] [--open-ts <µs>]`: fetches the reference message (needs `PYTH_API_KEY`) or uses a fixture. Defaults to close Sunday 18:00 ET, b = 100 USDC, fee 100 bps, default edges, and a prior fitted from fixture gaps (normal distribution, 1% floor).
- `settle <market_id>`: fetches the open message at `open_ts_us` and calls settle.
- `replay <fixture-name>`: demo mode. Creates a market with the fixture's reference, `close_ts` = now + N minutes and `open_ts` = the fixture's open. Opening times in the past are allowed: `settle` needs `ledger time >= close_ts`, and the payload timestamp must equal `open_ts_us`. The market is then settled with the archived signed open after close. This lets a judge run the full lifecycle in minutes with real Pyth signatures.
- `bots`: a few test accounts place randomized trades, so the demo market has some activity.

## Web app
- Vite + React + TypeScript, using `@stellar/stellar-sdk` and `@stellar/freighter-api`.
- It reads `deployments/testnet.json`, copied into `web/public` at build time.
- **Pages:**
  1. **Markets:** a card per market with symbol, reference price, countdown to close and to open, status, and the implied open as the "weekend mark".
  2. **Market detail:**
     - odds ladder over the 11 buckets, with gap and price ranges shown in dollars
     - **draw-your-prediction**: drag 11 bars or a curve. The trade vector is Δ_i = max(0, b·ln(p_i/m_i)), scaled to the budget, then quoted with `quote_buy` and confirmed.
     - quick buttons "Up"/"Down" for bucket groups
     - your position, and potential payout per outcome
     - after settlement: the winning bucket, the verified open price with a link to the settle tx on stellar.expert, and a claim button
  3. **About / How it works:** plain-English explanation, the backtest summary and the oracle check.
- Wallet: Freighter on testnet. There is also a "get test USDC" button, which needs the trustline.
- Style: clean, dark, financial. No generic templates.
