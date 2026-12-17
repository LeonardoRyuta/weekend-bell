# Weekend Bell

**Trade where a US stock will open on Monday, all weekend, in fully paid markets on Stellar that settle on the Pyth-signed price at exactly 09:30:00.000 New York time.**

Status: working MVP on **Stellar testnet** for *Stellar Hacks: Full Orbit*. Test USDC only. Nothing here is live money. See [What's real vs mocked](#whats-real-vs-mocked).

![Draw your prediction](docs/screenshots/draw-and-buy.jpg)

---

## The problem

US stock markets close on Friday at 16:00 New York time and reopen on Monday at 09:30. News keeps coming over the weekend, and a growing amount of money trades stocks around the clock through crypto perpetual futures ("perps").

- In November 2026, Hyperliquid's stock, index, commodity and FX perps traded **$123.6B**. Of that, **$69.2B** was single stocks and **$39.4B** was indexes. (Source: [Hyperdash, *Hyperliquid global markets, November 2026*](https://hyperdash.com/learn/hyperliquid-global-markets-november-2026), published 5 Dec 2026.)
- Weekend perp prices are thin, and they can be badly wrong. On the weekend before Monday 23 Nov 2026, NVDA's perp traded at about **$135** on Sunday, and the stock opened at **$167** on Monday (+32.5% from Friday's close; same Hyperdash report).
- Thin weekend prices plus leverage lead to liquidations. One example is The Defiant's headline [*"TradeXYZ faces backlash after whale triggers weekend liquidations"*](https://thedefiant.io/news/defi/tradexyz-faces-backlash-after-whale-triggers-weekend-liquidations).

Weekend price discovery for stocks is a large, proven habit. Its known failures are the leverage, which lets one whale liquidate everyone on a thin Sunday book, and the Monday snap back to the real price.

## The idea

Weekend Bell keeps the useful part, a weekend view on Monday's price, and removes the failures:

- **One question per stock per weekend:** "Where will TSLA open on Monday?" The answer is split into 11 ranges of the gap from Friday's close (−6% or less, −6% to −4%, …, +6% or more).
- **Fully paid shares.** A share of a range pays 1 USDC if Monday's open lands in that range, and 0 otherwise. Nothing is borrowed and nothing can be liquidated. The most you can lose is what you paid.
- **Always a counterparty.** The contract quotes every trade itself with an LMSR market maker. Its funder's maximum possible loss is fixed and paid in up front.
- **One settlement price, verified on chain.** The market settles on Pyth Pro's signed price for that stock at exactly Monday 09:30:00.000 New York time, regular session. The contract checks Pyth's signature through Pyth's verifier contract on Stellar. Anyone can submit the message, and nobody has to be trusted.
- **A public weekend mark.** The market's implied Monday open is exposed through `lastprice` in the SEP-40 oracle shape, so other Stellar protocols could read a live weekend price instead of Friday's stale close.

---

## How it works

### Lifecycle of one market (New York time)

| When | What happens | Contract call |
|---|---|---|
| Friday after the 16:00 close | The keeper opens a market. The reference price is Pyth's signed **15:59:59.800** regular-session message (12:59:59.800 on early-close days), and the contract verifies it. The funder deposits the maximum loss. | `create_market` |
| Weekend | Anyone buys or sells range shares at the contract's LMSR prices. | `buy`, `sell` |
| Sunday 18:00 (the day before the open) | Trading closes, before CME equity futures reopen. | (time-based) |
| Monday **09:30:00.000** | Anyone submits Pyth's signed message for exactly this timestamp. The contract verifies it and picks the winning range. | `settle` |
| After settlement | Winners claim 1 USDC per winning share. The funder withdraws what is left plus fees. | `claim`, `withdraw_funder` |
| If not settled 72 h after the open | Anyone can void the market. Positions are refunded at the odds frozen at the void. | `void_market`, `refund` |

### Pricing: LMSR with a capped loss

The contract runs a logarithmic market scoring rule (LMSR) over the 11 ranges, with cost function C(q) = b·ln Σ exp(q_i/b). Opening odds (the "prior") come from a normal fit to past weekend gaps, with at least 1% per range. Because every range starts at 1% or more, the market maker's worst case is b·ln(1/0.01) ≈ 4.605·b. With b = 100 USDC the deposit is **460.517 USDC**, which you can see in the testnet log. Every buy and sell rounds in the pool's favour, and solvency (`collateral ≥ max_i shares_i`) is asserted after every trade. Details: [docs/MECHANISM.md](docs/MECHANISM.md).

### Draw your prediction

You drag 11 bars to draw where you think the stock opens. The app turns the drawing into a probability vector p, and for each range buys Δ_i = max(0, b·ln(p_i/m_i)), where m is the market's current odds. It then scales the trade down to your budget and asks the contract for the exact quote. It only ever buys where your drawing sits above the market, and it never buys more than it takes to move the market to your drawing. Quick **Up / Flat / Down** buttons buy equal shares in a group of ranges.

### Settlement on one signed message

Pyth Pro's `fixed_rate@200ms` channel signs a message on every 200 ms mark. `settle` accepts the open message only if all of the following hold:

- the signature verifies through Pyth's verifier contract
- timestamp == the market's `open_ts_us` (Monday 09:30:00.000 ET), exactly
- channel == 3 (`fixed_rate@200ms`)
- feed == the market's feed
- market session == 0 (regular)
- at least 3 publishers
- price > 0

The 09:29:59.800 message is still flagged pre-market and is rejected, so only one price can settle a market. No challenge window is needed, and anyone can call `settle`. Details and a byte-level walk-through: [docs/ORACLE.md](docs/ORACLE.md).

The oracle path was proven on testnet before any contract code existed. Tx [`8018b904…1421e`](https://stellar.expert/explorer/testnet/tx/8018b904e7fdb592dec3936f17783952274619fe815791d4e69cd648fcf1421e) passed Pyth's signed TSLA message for Mon 14 Dec 2026 09:30:00.000 ET to the testnet verifier, which returned **$357.25**. The official exchange open was $357.10, a 0.04% difference.

### Weekend mark (SEP-40)

`implied_open(id)` = reference price × (1 + Σ odds_i · mid_i), where mid_i is the middle of range i in basis points (the tails use −7% and +7%). `lastprice(Asset::Other(symbol))` returns that value for the newest live market of the symbol, with 7 decimals (`decimals() = 7`), stamped with the time of the last trade. Replay markets and markets with b < 10 USDC never feed `lastprice`.

---

## Why Stellar

- **Pyth Pro is verifiable on Stellar today.** Pyth's Lazer verifier is deployed on testnet (`CAYFT5JE…RU52`) and mainnet (`CACZ3GBA…3HCH`), and both trust the same signer. Soroban checks the secp256k1 signature natively, so a contract can verify a single stock price at a single millisecond. This is what makes trustless settlement on the open possible.
- **Tokenized stocks are coming to Stellar.** DTCC tokenized stocks are planned for Stellar in the first half of 2027. Weekend Bell is a weekend price-discovery and risk tool that those holders could use, and its `lastprice` mark is a weekend price that lending and perp protocols could read.
- **Cheap, fast, final settlement.** Measured on testnet, a buy costs about 5.3M CPU instructions and a settle about 4.1M (`contracts/weekend-bell/TESTNET_SMOKE.md`), so a weekend of small trades is practical.
- **Stellar Asset Contracts.** Collateral is any SAC token (test USDC here; real USDC on mainnet), with no wrapping.

---

## Architecture

```mermaid
flowchart LR
  subgraph offchain[Off chain]
    PY[Pyth Pro API<br/>signed leEcdsa messages]
    K[Keeper<br/>TypeScript CLI]
    FX[(fixtures/pyth<br/>archived signed messages)]
    W[Web app<br/>Vite + React + Freighter]
  end
  subgraph stellar[Stellar testnet]
    WB[weekend_bell<br/>Soroban contract]
    V[Pyth Lazer verifier<br/>CAYFT5JE…RU52]
    T[Test USDC<br/>Stellar Asset Contract]
    C[Any SEP-40 consumer]
  end
  PY -- Friday 15:59:59.800 and<br/>Monday 09:30:00.000 messages --> K
  FX -- replay / demo --> K
  K -- create_market / settle --> WB
  W -- buy / sell / claim<br/>quote_buy / odds --> WB
  WB -- verify_update(bytes) --> V
  WB -- transfer --> T
  C -- lastprice(symbol) --> WB
```

The keeper only carries signed bytes. The contract re-checks everything, so a dishonest keeper can delay a settlement but cannot change its result. More: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

---

## Deployed on testnet

Explorer links go to [stellar.expert](https://stellar.expert/explorer/testnet). The source of truth is [`deployments/testnet.json`](deployments/testnet.json), and every transaction is listed in [`docs/TESTNET_LOG.md`](docs/TESTNET_LOG.md).

| Item | Value |
|---|---|
| `weekend_bell` contract (v2) | [`CB63FPWJMWA27CRFL6463L7GLXI6ABTI5LN444VS4RHDU3QOHO35CAGT`](https://stellar.expert/explorer/testnet/contract/CB63FPWJMWA27CRFL6463L7GLXI6ABTI5LN444VS4RHDU3QOHO35CAGT) |
| Wasm sha256 | `2a12c48da3047a0edc84ff1ac2d313e63ed4bef42296efb224ec30e891843171` |
| Wasm upload tx | [`133d29b8…922ea`](https://stellar.expert/explorer/testnet/tx/133d29b8d255bb9ec1792d2bae5f6be8a25b94159b9ba75495aa25bba58922ea) |
| Contract deploy tx | [`5153006e…6e767`](https://stellar.expert/explorer/testnet/tx/5153006ebb50a004602cc2a403f0d62de10e1b85b7f91035a137b5acbdc6e767) |
| Test USDC (SAC, classic `USDC`) | [`CD4KG7GW5FOMMHOLHCO5XQ7FLAXQ36EPYHQXKS23HG5CTHPOGXLW4LSS`](https://stellar.expert/explorer/testnet/contract/CD4KG7GW5FOMMHOLHCO5XQ7FLAXQ36EPYHQXKS23HG5CTHPOGXLW4LSS) |
| Pyth Lazer verifier (Pyth's, not ours) | [`CAYFT5JE3UQTKT4Q6ZOZK4FXVYVT6RE3MFC7STA4UB6WAEGBT65MRU52`](https://stellar.expert/explorer/testnet/contract/CAYFT5JE3UQTKT4Q6ZOZK4FXVYVT6RE3MFC7STA4UB6WAEGBT65MRU52) |
| Admin / USDC issuer | `GBM42LKQIZN2TOWOM2C4FBU62GKDJAWIKMLOYQ6HVVMPUNUED6HYXFBU` |
| Funder | `GBUCEY7DNA6JPX2DAPU44WB525UOERM2DE4C5FQ4QE3NOMZVYSPFOXJD` |

### Key transactions

| What | Tx |
|---|---|
| Oracle proof: Pyth verifier accepts the signed TSLA open of Mon 14 Dec, 09:30:00.000 ET ($357.25) | [`8018b904…1421e`](https://stellar.expert/explorer/testnet/tx/8018b904e7fdb592dec3936f17783952274619fe815791d4e69cd648fcf1421e) |
| v2 replay, TSLA weekend of 14 Dec: `create_market` | TODO: from TESTNET_LOG v2 section |
| v2 replay: `settle` with the signed 09:30:00.000 open | TODO |
| v2 replay: winner `claim` | TODO |
| v2 smoke (throwaway contract `CDWQQU2L…R37Z`): `settle` with the real open, bucket 7 | [`06427cad…5a633`](https://stellar.expert/explorer/testnet/tx/06427cad09a61fb848d3786fedb93ac0cd41eceb8bddf9f228e0e1ddbd25a633) |
| v2 smoke: `claim` 50.0000000 | [`a7ce55c3…3faac`](https://stellar.expert/explorer/testnet/tx/a7ce55c3e0f04725476ed2068ad4eeb3f548abd3c2e09e98d6ea3938fbd3faac) |
| v1 replay, TSLA 14 Dec: `settle` (winning range +1.5%..+2.5%) | [`ad8e33cf…b7ce9`](https://stellar.expert/explorer/testnet/tx/ad8e33cfd52fb436d9e79eb08790e4c66dc80920f4bf856ba3b1881c8bab7ce9) |
| v1 web-client e2e, QQQ 14 Dec: `settle` | [`2d6bb2ff…b8d93d`](https://stellar.expert/explorer/testnet/tx/2d6bb2ffcd8283e8d15a9f272a869b1b20edc7d800ef252b4660f3bc8fb8d93d) |
| **Live weekend 18 → 21 Dec** (TSLA, QQQ, VOO): `create_market` ×3, `settle` ×3 | TODO after Mon 21 Dec 14:30 UTC |

The v1 contract (`CBC6DCBA…XKCF`, wasm `66d198d1…`) was replaced by v2 after the security review. Its transactions are still on chain and listed in the log.

---

## How to run

### Prerequisites

- **Node.js 22.12 or later** and npm.
- Internet access to Stellar testnet (`soroban-testnet.stellar.org`, `horizon-testnet.stellar.org`, `friendbot.stellar.org`).
- Optional: [Freighter](https://www.freighter.app/) to trade in the browser.
- Optional: Rust and Stellar CLI 30.0.1, only to rebuild the contract or run its tests.
- **Not needed:** a Pyth API key. The demo uses signed Pyth messages archived in `fixtures/pyth/`.

### 1. One-command judge demo (about 2–3 minutes, no wallet, no CLI, no key)

```bash
git clone <REPO_URL> weekend-bell   # TODO: public repo URL
cd weekend-bell
npm install
npm run demo
```

What it does, printing a stellar.expert link for every transaction:

1. Checks the committed `contracts/weekend-bell/dist/weekend_bell.wasm` against its recorded sha256.
2. Creates 5 throwaway testnet accounts and funds them with friendbot.
3. Creates your own test USDC (a classic asset plus its Stellar Asset Contract) and funds a funder and three bots.
4. Uploads and deploys `weekend_bell`, wired to the **real Pyth testnet verifier**, and registers the TSLA, QQQ and VOO feeds.
5. Replays the TSLA weekend of 14 Dec 2026. It creates the market from the real signed Friday-close message, the bots trade, and trading closes after 75 seconds. It shows the 09:29:59.800 pre-market message being **rejected**, settles with the real signed 09:30:00.000 message, and pays winners and the funder.

Options: `npm run demo -- QQQ_2026-12-14 --close 120` picks another archived weekend or a longer trading window. Fixture names are in `fixtures/pyth/index.json`. Keys and the deployment are written to `.demo/` (gitignored, testnet only).

`npm run status` prints every market on the shared deployment with its odds ladder and weekend mark.

### 2. Web app

```bash
cd web
npm install
npm run dev          # opens on http://localhost:5173
```

- By default the app talks to the shared testnet deployment in `web/public/deployments.json`. You can browse markets, odds, settled results and the oracle view without a wallet.
- `http://localhost:5173/?mock=1` runs a fully offline **mock mode**, labelled on every page. It uses an in-browser LMSR with the real archived Pyth prices and sends nothing to Stellar.
- `npm run build && npm run preview` serves a production build.

**Freighter setup (to trade on testnet)**
1. Install Freighter, create or import an account, and switch the network to **Testnet** in its settings.
2. In the app, click **Connect Freighter**, then **Get test USDC**. The dialog walks through three steps, each needed once per wallet: get testnet XLM from friendbot, add the USDC trustline (one Freighter signature), and receive test USDC.
3. Test USDC on the shared deployment is issued by the admin account, so the last step runs from the keeper (`cd keeper && npm run faucet -- <your G... address>`) and needs the admin's Stellar CLI key. **TODO: public faucet. Until then, ask us on the DoraHacks page for test USDC, or use option B below.**

**Option B: trade on your own demo deployment.** *Not yet rehearsed end to end.*
1. Run `npm run demo -- TSLA_2026-12-14 --close 600`. This keeps trading open for 10 minutes.
2. While it waits, in a second terminal, run `cp web/public/deployments.demo.json web/public/deployments.json` and then `cd web && npm run dev`.
3. Import one bot's secret (for example `wb-carol`) from `.demo/keys.json` into Freighter. It is a throwaway testnet key holding 200 test USDC.
4. Trade in the browser before the close. The demo then settles the market and claims for the bot accounts, including the one you imported.
5. Restore the shared deployment afterwards with `git checkout web/public/deployments.json`.

### 3. Building the contract from source (optional)

The prebuilt Wasm is committed so the demo needs no Rust. To rebuild:

```bash
# Linux / macOS (Rust stable + target wasm32v1-none, Stellar CLI 30.0.1)
rustup target add wasm32v1-none
cd contracts/weekend-bell
stellar contract build --optimize
sha256sum ../target/wasm32v1-none/release/weekend_bell.wasm   # compare with dist/weekend_bell.wasm.sha256
```

**Windows note:** soroban-sdk 30 needs a linker for the host build. Without MSVC `link.exe`, use the GNU toolchain:

```bash
cd contracts/weekend-bell
RUSTUP_TOOLCHAIN=stable-x86_64-pc-windows-gnu stellar contract build --optimize
```

To deploy your own build as the shared deployment, use `cd keeper && npm run deploy`, which needs Stellar CLI identities. See [keeper/README.md](keeper/README.md). The committed hash was produced on Windows with the GNU toolchain. A bit-identical rebuild on other platforms has not been checked.

### 4. Tests

| Suite | Command | What it covers |
|---|---|---|
| Contract (37 tests) | `cd contracts && cargo test` | LMSR maths against an f64 reference; property tests (solvency under random trading, buy-then-sell never profits, splitting a trade never helps); settlement with **every archived real signed open** (138 fixtures); pre-market, wrong timestamp, wrong feed and tampered-byte rejections; void and refund flows; regression tests for every review finding (`src/test/review.rs`); a CPU budget test (each call under 50M instructions; needs the optimized Wasm built first). |
| Keeper (5 tests) | `npm test` (repo root) | New York calendar (holidays, early closes, reference/open/close times), payload decoding of a real fixture, prior fitting, v2 time rules. |
| Web (12 tests) | `cd web && npm test` | LMSR maths and the draw-to-trade planner. |
| Web e2e on testnet | `cd web && npm run e2e` | Drives the app's own `StellarClient` with a throwaway key: trustline, faucet, buy from a drawing, sell, settle, claim, with balance assertions. Needs the keeper's Stellar CLI identities. Last run is logged in `docs/TESTNET_LOG.md`. |

In the unit tests, the Pyth verifier is replaced by a mock contract (`src/test/mock_pyth.rs`). Like the real verifier, it parses the `leEcdsa` envelope, recovers the secp256k1 signer and accepts only Pyth's trusted key, so tampered bytes fail there too. On testnet the real verifier is always used.

### Operator commands (keeper)

`npm run deploy`, `open-weekend`, `settle`, `claim`, `bots`, `replay`, `fetch-pyth`, `faucet` and `status` are documented in [keeper/README.md](keeper/README.md). Commands that fetch fresh Pyth messages (`open-weekend` and `fetch-pyth` for live data, and `settle` when no archived message exists) need `PYTH_API_KEY`. A free trial key from Pyth Terminal covers TSLA, QQQ and VOO.

---

## What's real vs mocked

| Real | Mocked or simplified |
|---|---|
| The Soroban contract, deployed on Stellar **testnet** | Testnet only. No mainnet deployment. |
| **Pyth's verifier contract** on testnet checks every reference and settlement message | Collateral is a **test USDC** we issue ourselves. It has no value. |
| Signed Pyth Pro messages: the reference at Fri 15:59:59.800 ET and the open at Mon 09:30:00.000 ET, for TSLA, QQQ and VOO. 138 usable weekends from 5 Jan to 14 Dec 2026 are archived in `fixtures/pyth/`. | **Replay markets** reuse those past weekends: trading happens now, and settlement uses the archived open. The outcome is therefore already public. Replay markets are admin-only, flagged `replay = true` on chain, labelled "Replay of an archived weekend" in the UI, and never feed `lastprice`. |
| Settlement, claims and funder withdrawals move real testnet tokens | The keeper's **demo hindsight trade**: in replays the bot `wb-alice` buys 20 shares of the known winning range so that the claim path always runs. It is labelled in the log and the console. |
| LMSR odds and quotes come from the contract | The demo bots' trades are random. |
| | The web app's `?mock=1` mode is fully simulated in the browser (labelled on every page). |
| | A Pyth API key (free trial) is needed only to fetch **new** messages, for live weekends. Judges do not need one. |

Also note:
- The settlement price is Pyth's aggregate at 09:30:00.000, **not** the exchange's official opening-auction print. For TSLA on 14 Dec they were $357.25 and $357.10.
- The signed messages in `fixtures/pyth/` were obtained with a Pyth Pro trial key. TODO: confirm the trial terms allow publishing them.

---

## Security

An internal security review of the v1 contract is in [docs/REVIEW_CONTRACT.md](docs/REVIEW_CONTRACT.md). It is **not** a third-party audit. All findings were fixed in v2, which is the deployed contract, and each fix has a regression test in `contracts/weekend-bell/src/test/review.rs`. The v2 fixes have not been re-reviewed by an independent party.

| # | Finding (v1) | v2 fix |
|---|---|---|
| C1 Critical | Void refunds were based on per-address "net paid". Two addresses doing a round trip could take the funder's deposit and honest traders' money from a voided market at no risk (proof: +433.7 tokens for 69.9 risked). | Refunds pay each position at the odds frozen at void time, `floor(Σ pos_i·p_i)`. This is linear in shares, so splitting across addresses and refund order gain nothing. The review's attack now loses 69.9 tokens in fees. |
| H1 High | Anyone could create a "TSLA" market on another feed with absurd ranges and hijack `lastprice` (it returned a negative price). | `create_market` needs admin auth; an admin `set_feed` registry ties symbol to feed; ranges are bounded to ±100%; only non-replay markets with b ≥ 10 USDC feed `lastprice`; the mark is clamped at ≥ 0. |
| M1 | Markets could be traded after the outcome was public (replays, or close after open). | A `replay` flag, admin-only and labelled. Live markets must close before the open, and the open must be at most 4 days after the reference. |
| M2 | Some oracle conditions made a market unsettleable (exponent change, verifier change, off-grid timestamp). | Exponent changes are normalised; the admin can replace the verifier (`set_verifier`, with an event); timestamps must sit on the 200 ms grid. Anything still unsettleable voids, which is now fair. |
| M3 | An overflow in the void deadline could lock the deposit forever. | `saturating_add`, `close_ts ≤ now + 30 days`, `open ≤ close + 7 days`. |
| L1–L7 | TTL, stale `lastprice` timestamp, no publisher floor, empty positions kept, views on missing markets, a mark overflow. | All addressed: TTL extended on every state change, `last_trade_ts`, `min_publishers` (default 3), empty positions deleted, `NotFound`, bounded ranges. |

**Remaining risks, accepted and documented** (INTERFACE.md, "Deviations")
- In a void that can be foreseen, a trader holding a large one-sided position through the close can get up to `b·ln(1/p_min)` of the deposit back at the frozen mark. They carry full outcome risk if the market settles.
- Someone who knows the outcome can still trade a replay market. That is why replays are admin-only, labelled, kept small and excluded from `lastprice`.
- The admin is trusted to create markets, register feeds and replace the verifier. That is centralisation, chosen for safety in this MVP.
- `min_publishers` is checked on the open message only, not on the reference.

---

## Backtest

Could a contract that is always the other side survive traders who watch the weekend perp market? We replayed **318 market-weekends** (29 weekends, 11 markets: NVDA, TSLA, AAPL, MSFT, AMZN, GOOGL, META, AVGO, AMD, Nasdaq 100, S&P 500; Friday 29 May to Friday 11 Dec 2026). We used Hyperliquid trade.xyz hourly perp prices for the Sunday 20:00 ET price and Yahoo daily data for Friday's close and Monday's open, with b = $1,000 per market (worst case $4,605).

| Trader facing the contract | House average per market | Markets lost | Worst market |
|---|---|---|---|
| Knows the exact open (impossible worst case) | −$1,827 | all | −$4,604 (inside the $4,605 cap) |
| Uses the Sunday perp price, scaled on other weekends | **+$83** | 33% | −$3,752 |
| The same, plus 6 casual traders | +$270 | 29% | |

Also:
- The Sunday perp moved in the right direction in 127 of 164 cases where it moved more than 0.5%.
- Monday's open moved about 1.5× the Sunday move.

**Caveats.**
- Only 29 weekends, dominated by November.
- One informed-trader snapshot, with no Sunday-night updates.
- The casual traders are invented.
- **Fees were not modelled correctly** (see below), so read every figure as *before fees*.
- Not a forecast of profitability.

Method, full results and the fee bug: [docs/BACKTEST.md](docs/BACKTEST.md).

---

## Limitations and roadmap

**Limitations today**
- Testnet only, with test USDC and three symbols (TSLA, QQQ, VOO), the equities on our Pyth trial key.
- Live markets need someone with a Pyth Pro key to submit the Friday and Monday messages. The trial key expires around 24 Dec 2026.
- The keeper is a CLI run by hand. There is no scheduler yet.
- There is no public faucet for the shared deployment (see How to run).
- The admin is trusted (see Security). Liquidity comes from one funder per market.
- Trading closes Sunday 18:00 ET. Nasdaq now reopens on Sunday at 21:00 ET, so prices after the close are not used.
- Prediction-style markets on stocks raise regulatory questions. This is a testnet prototype of a price-discovery and settlement mechanism.

**Roadmap**
1. Live weekends 18–21 Dec and 24–28 Dec on testnet (the Christmas reference is the Thu 24 Dec 12:59:59.800 early close).
2. A scheduled keeper and a public test faucet.
3. Pooled liquidity: several funders per market.
4. More symbols with a paid Pyth Pro plan; DTCC tokenized stocks on Stellar as the natural collateral and audience.
5. Integrate the `lastprice` weekend mark with a Stellar lending or perp protocol.
6. Independent audit before any mainnet use.

---

## Repo layout

```
contracts/weekend-bell/   Soroban contract (Rust, soroban-sdk 30): lib.rs, math.rs (LMSR), payload.rs + oracle.rs (Pyth),
                          src/test/ (unit, property, settlement, review regression, budget), dist/ (prebuilt wasm + sha256),
                          INTERFACE.md (v2 interface), TESTNET_SMOKE.md
keeper/                   TypeScript CLI: demo, deploy, open-weekend, settle, claim, replay, bots, faucet, status
web/                      Vite + React app (Freighter): markets, odds ladder, draw-your-prediction, settlement, oracle view
fixtures/pyth/            Archived signed Pyth messages (reference, open, pre-market) per symbol per weekend; index.json
backtest/                 Python backtest (bt.py, bt2.py, fetch.py) and its data (rows.json, Yahoo daily files)
deployments/testnet.json  Shared testnet deployment
docs/                     ARCHITECTURE, MECHANISM, ORACLE, BACKTEST, REVIEW_CONTRACT, TESTNET_LOG, SUBMISSION, screenshots
SPEC.md                   Original engineering spec
```

## License

[MIT](LICENSE).
