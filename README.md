# Weekend Bell

**Trade where a US stock will open on Monday, all weekend, in fully paid markets on Stellar that settle on the Pyth-signed price at exactly 09:30:00.000 New York time.**

Status: working MVP on **Stellar testnet** for *Stellar Hacks: Full Orbit*. Test USDC only. Nothing here is live money. See [What's real vs mocked](#whats-real-vs-mocked).

| Draw your prediction | Markets | A voided market refunds at frozen odds |
|---|---|---|
| ![Draw your prediction](docs/screenshots/draw-and-buy.jpg) | ![Markets list](docs/screenshots/mock-synthetic-markets.jpg) | ![Voided market refund](docs/screenshots/mock-voided-refund.jpg) |

*Screenshots are from the web app's mock mode (`?mock=1`). The instruments DEMO-A/B/C and all prices are synthetic; none of them is market data.*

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

The 09:29:59.800 message is still flagged pre-market and is rejected, so only one price can settle a market. No challenge window is needed, and anyone can call `settle`. Details and a byte-level walk-through (on a synthetic test vector, see [Pyth data](#pyth-data-what-is-and-isnt-in-this-repo)): [docs/ORACLE.md](docs/ORACLE.md).

The oracle path was proven on testnet before any contract code existed. Tx [`8018b904…1421e`](https://stellar.expert/explorer/testnet/tx/8018b904e7fdb592dec3936f17783952274619fe815791d4e69cd648fcf1421e) passed Pyth's signed TSLA message for Mon 14 Dec 2026 09:30:00.000 ET to Pyth's testnet verifier, and verification succeeded. It returned $357.25, against an official exchange open of $357.10.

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
    SY[Synthetic signer<br/>local test key, demo default]
    W[Web app<br/>Vite + React + Freighter]
  end
  subgraph stellar[Stellar testnet]
    WB[weekend_bell<br/>Soroban contract]
    V[Pyth Lazer verifier<br/>CAYFT5JE…RU52]
    MV[wb_mock_verifier<br/>synthetic deployments only]
    T[Test USDC<br/>Stellar Asset Contract]
    F[wb_faucet<br/>CAKVSSSX…QJEM]
    C[Any SEP-40 consumer]
  end
  PY -- Friday 15:59:59.800 and<br/>Monday 09:30:00.000 messages --> K
  SY -- npm run demo without a key --> K
  K -- create_market / settle --> WB
  W -- buy / sell / claim<br/>quote_buy / odds --> WB
  WB -- verify_update(bytes) --> V
  WB -. synthetic mode .-> MV
  W -- drip --> F
  F -- transfer --> T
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
| Test-USDC faucet (`wb_faucet`, 1,000 USDC per address per 24 h) | [`CAKVSSSXMTLII76A5T2Z42AHCG2M5XGHA3UKLFLVXAHXO7EFO4DNQJEM`](https://stellar.expert/explorer/testnet/contract/CAKVSSSXMTLII76A5T2Z42AHCG2M5XGHA3UKLFLVXAHXO7EFO4DNQJEM) |
| Pyth Lazer verifier (Pyth's, not ours) | [`CAYFT5JE3UQTKT4Q6ZOZK4FXVYVT6RE3MFC7STA4UB6WAEGBT65MRU52`](https://stellar.expert/explorer/testnet/contract/CAYFT5JE3UQTKT4Q6ZOZK4FXVYVT6RE3MFC7STA4UB6WAEGBT65MRU52) |
| Admin / USDC issuer | `GBM42LKQIZN2TOWOM2C4FBU62GKDJAWIKMLOYQ6HVVMPUNUED6HYXFBU` |
| Funder | `GBUCEY7DNA6JPX2DAPU44WB525UOERM2DE4C5FQ4QE3NOMZVYSPFOXJD` |

### Key transactions

| What | Tx |
|---|---|
| Oracle proof: Pyth's verifier accepts the signed TSLA open of Mon 14 Dec, 09:30:00.000 ET | [`8018b904…1421e`](https://stellar.expert/explorer/testnet/tx/8018b904e7fdb592dec3936f17783952274619fe815791d4e69cd648fcf1421e) |
| v2 `set_feed` TSLA→1435 / QQQ→1363 / VOO→1472 | [`21926361…89aec`](https://stellar.expert/explorer/testnet/tx/21926361e51a7bb7b30a123e6c685e020900f2f6a359123d8c3c1e4c77889aec) / [`da22231a…dc76b`](https://stellar.expert/explorer/testnet/tx/da22231a6e80e0b17bcfe4264c2eb0fdb064acafa7854a527a806ede54cdc76b) / [`2ec96aaa…181e7`](https://stellar.expert/explorer/testnet/tx/2ec96aaad78ce73e2cc3ddcdb0fa508bb3bf0bf81613ba115e691103e04181e7) |
| v2 replay, TSLA weekend of 14 Dec: `create_market` (admin + funder auth, `replay=true`) | [`5bb72764…ecf21`](https://stellar.expert/explorer/testnet/tx/5bb727649a3b537fc5a45427f902b674e73f32e4cc5e25a0ec8a9205802ecf21) |
| v2 replay: pre-market 09:29:59.800 message | rejected in simulation, #5 WrongTimestamp |
| v2 replay: **`settle`** with Pyth's signed 09:30:00.000 open, through Pyth's verifier (winning range 7) | [`3ce19d67…4ab4c`](https://stellar.expert/explorer/testnet/tx/3ce19d67adda8a5c0093fd7c6e64ee5379602033e7ab80421f2d631d3894ab4c) |
| v2 replay: `claim` 20.0000 (labelled demo hindsight trade) | [`9345ff57…8d2d6`](https://stellar.expert/explorer/testnet/tx/9345ff57ed73718e50b9710197110716e49c99889dad92742dccf0556678d2d6) |
| v2 replay: funder `withdraw_funder` 456.7086 | [`6f402c14…eb139`](https://stellar.expert/explorer/testnet/tx/6f402c14b7b909e028a7c453c52b99d5a5789107e87b67ac291d74a2f8beb139) |
| v2 smoke (throwaway contract `CDWQQU2L…R37Z`): `settle` with the real open, bucket 7 | [`06427cad…5a633`](https://stellar.expert/explorer/testnet/tx/06427cad09a61fb848d3786fedb93ac0cd41eceb8bddf9f228e0e1ddbd25a633) |
| Faucet `drip` to a fresh account (a second drip is rejected with #2 TooSoon) | [`39535c64…7c201`](https://stellar.expert/explorer/testnet/tx/39535c64ed31ee70a7590a93c21529edff78dadff46a74734406404eab47c201) |
| v2 smoke: `claim` 50.0000000 | [`a7ce55c3…3faac`](https://stellar.expert/explorer/testnet/tx/a7ce55c3e0f04725476ed2068ad4eeb3f548abd3c2e09e98d6ea3938fbd3faac) |
| v1 replay, TSLA 14 Dec: `settle` (winning range +1.5%..+2.5%) | [`ad8e33cf…b7ce9`](https://stellar.expert/explorer/testnet/tx/ad8e33cfd52fb436d9e79eb08790e4c66dc80920f4bf856ba3b1881c8bab7ce9) |
| v1 web-client e2e, QQQ 14 Dec: `settle` | [`2d6bb2ff…b8d93d`](https://stellar.expert/explorer/testnet/tx/2d6bb2ffcd8283e8d15a9f272a869b1b20edc7d800ef252b4660f3bc8fb8d93d) |

The v1 contract (`CBC6DCBA…XKCF`, wasm `66d198d1…`) was replaced by v2 after the security review. Its transactions are still on chain and listed in the log.

### Live weekends

Real, non-replay markets. The reference is fetched from Pyth on Friday after the close, and the open on Monday at 09:30:00.000 ET. Both are submitted on chain through Pyth's verifier. These rows are filled in as the weekends happen. Weekend 1 had no outside trades; the funder withdrew its full deposit after settlement (see `docs/TESTNET_LOG.md`).

| Weekend | Symbol | `create_market` tx | `settle` tx | Winning range |
|---|---|---|---|---|
| 18 → 21 Dec 2026 | TSLA | `fbc776d56986cc50f0086ac927460f7eacaac5d5ab0af91d3eed8896d067b6bc` | `bf60afd00694e794d20ce96d3a4c0f66881e7f9c533b778692262c76938b33b8` | +1.5% to +2.5% |
| 18 → 21 Dec 2026 | QQQ | `35cda9fc5dcccb941e4d7007e0a3faf1d1ed6cf656599aca3f3009d6a3f17ef2` | `9425fe45e3cc8680d93b2182ac148ec89fc68c92d55b8e8e1175ecd1166cf23d` | −0.5% to +0.5% |
| 18 → 21 Dec 2026 | VOO | `22c74b16fb399839329701d312622cf4d380b7ecd52218a19e6d1efc7ce41ef2` | `adbfa757ce0cda84d7640842fbe93cfeecad84df43fd0df5d687420c66e8730f` | −0.5% to +0.5% |

Prices are not listed here: they are Pyth data (see [Pyth data](#pyth-data-what-is-and-isnt-in-this-repo)). Each settle transaction shows its own verified open on chain.

---

## How to run

### Prerequisites

- **Node.js 22.12 or later** and npm.
- Internet access to Stellar testnet (`soroban-testnet.stellar.org`, `horizon-testnet.stellar.org`, `friendbot.stellar.org`).
- Optional: [Freighter](https://www.freighter.app/) to trade in the browser.
- Optional: Rust stable, only to run the contract tests. Building the Wasm also needs the `wasm32v1-none` target and Stellar CLI 30.0.1.
- **Not needed:** a Stellar CLI or a Pyth API key. A free Pyth Terminal trial key is optional and switches the demo to real Pyth data (below).

There are two ways to try it. Option 1 runs the whole lifecycle, settlement included. Option 2 lets you trade in the browser.

### Option 1: one-command demo (about 3 minutes, no wallet, no Stellar CLI)

```bash
git clone https://github.com/LeonardoRyuta/weekend-bell.git weekend-bell
cd weekend-bell
npm install
npm run demo                              # synthetic oracle (default, no key)
PYTH_API_KEY=<your key> npm run demo      # real Pyth data + Pyth's real testnet verifier
```

**Two oracle modes:**
- **Live Pyth (with your own key).** Get a free trial key from Pyth Terminal at app.pyth.com: no card needed, valid 7 days.
  - The demo picks the most recent completed weekend for TSLA.
  - It fetches the signed Friday-close reference and the signed Monday 09:30:00.000 ET open from Pyth with your key.
  - It settles through **Pyth's real testnet verifier** `CAYFT5JE…RU52`.
- **Synthetic (default, no key).** The output is labelled **SYNTHETIC ORACLE: not Pyth data**.
  - The messages use Pyth's exact `leEcdsa` layout, but carry invented round prices ($100.00 → $102.30) for the symbol `SYNTH`.
  - They are signed by a secp256k1 test key generated at demo time, and checked by our mock verifier (`contracts/mock-verifier`), which trusts only that key.
  - `weekend_bell` is the same Wasm in both modes; only the verifier address differs.

**What it does** (it prints about 19 stellar.expert links):
1. Checks the committed Wasm files against their recorded sha256.
2. Creates 5 throwaway testnet accounts and funds them with friendbot.
3. Creates your own test USDC (a classic asset plus its Stellar Asset Contract) and funds a funder and three bots.
4. Deploys `weekend_bell`, plus the mock verifier in synthetic mode, and registers the feed.
5. Creates a `replay=true` market from the signed reference, and three bots trade. Trading closes after 75 seconds.
6. Shows `settle` **rejecting** bad messages. In both modes this includes the pre-market message from 200 ms before the open. In synthetic mode it also includes a pre-market session flag at the exact open timestamp, and a tampered signature.
7. Settles with the signed open; winners claim and the funder withdraws.

**Options:** `--symbol TSLA|QQQ|VOO` (live mode), `--close <seconds>` and `--synthetic` (force synthetic mode even with a key), for example `npm run demo -- --close 120`.

**Output:** keys and the deployment are written to `.demo/` (gitignored, testnet only) and to `web/public/deployments.demo.json`. Open the web app with `?deployment=demo` to see your own deployment.

`npm run status` prints every market on the shared deployment with its odds ladder and weekend mark.

### Option 2: try it in the browser (shared synthetic sandbox)

A shared sandbox on testnet is open for trading until about **15 Jan 2027, 23:13 UTC**. It uses the **synthetic oracle**: invented round prices, signed by a sandbox test key and checked by a mock verifier, and labelled as such. It runs its own `weekend_bell`, built from the same committed v2 Wasm, with the official test USDC and faucet. It has three `replay=true` markets: `SYNTH_A`, `SYNTH_B` and `SYNTH_C`. Soroban symbols cannot contain "-", hence the underscores.

| Sandbox item | Value |
|---|---|
| `weekend_bell` (sandbox) | [`CD25AXV332BTH76O6CRBCST5TJNMB74F2S7WGAQPUCOHBO7BVYZMXU5B`](https://stellar.expert/explorer/testnet/contract/CD25AXV332BTH76O6CRBCST5TJNMB74F2S7WGAQPUCOHBO7BVYZMXU5B) |
| Mock verifier | [`CDSAKIXTB56DN6THDFFKWLKKMG7KWEWTB7EDTMI6HBXGFVKO3WX6K4D4`](https://stellar.expert/explorer/testnet/contract/CDSAKIXTB56DN6THDFFKWLKKMG7KWEWTB7EDTMI6HBXGFVKO3WX6K4D4) |
| Config | `deployments/sandbox.json`, `web/public/deployments.sandbox.json` |

1. Start the web app (see "Web app" below) and open `http://localhost:5173/?deployment=sandbox`. TODO: hosted URL.
2. Connect Freighter (testnet), then click **Get test USDC**: friendbot → trustline → faucet drip.
3. Open a market. Draw your prediction or press Up / Flat / Down and buy, then sell part of the position back.

The sandbox markets close around 15 Jan 2027, and after that our keeper settles them (`npm run sandbox:settle`). Until then you will not see them settle in the browser. Option 1 shows settlement, claims and the funder's withdrawal end to end. The sandbox transactions are in [`docs/TESTNET_LOG.md`](docs/TESTNET_LOG.md).

**Trading on your own demo deployment.** The demo also deploys its own faucet, so you can trade on it in the browser while it waits for the close:
1. Run `npm run demo -- --close 900`. This keeps trading open for 15 minutes.
2. Open `?deployment=demo` and click **Get test USDC**.
3. Buy before the close. The demo then settles the market and you can claim.

### Web app

```bash
cd web
npm install
npm run dev          # opens on http://localhost:5173
```

If port 5173 is taken, Vite picks the next free port (5174, …) and prints the URL it uses. Use that port in the links below.

| URL | What you get |
|---|---|
| `http://localhost:5173/` | The shared testnet deployment (`web/public/deployments.json`). You can browse markets, odds, settled results and the oracle view without a wallet. |
| `http://localhost:5173/?deployment=demo` | Your own `npm run demo` deployment (`web/public/deployments.demo.json`). |
| `http://localhost:5173/?deployment=sandbox` | The shared synthetic sandbox (Option 2): `SYNTH_A/B/C`, trading until about 15 Jan 2027. |
| `http://localhost:5173/?mock=1` | Fully offline **mock mode** with synthetic instruments and invented prices, labelled on every page. Nothing is sent to Stellar. |

Wherever Pyth-verified prices are shown, the app shows Pyth attribution. `npm run build && npm run preview` serves a production build.

**Freighter setup (to trade on testnet)**
1. Install Freighter, create or import an account, and switch the network to **Testnet** in its settings.
2. In the app, click **Connect Freighter**, then **Get test USDC**. The dialog has three steps, each needed once per wallet:
   1. **friendbot:** testnet XLM for fees.
   2. **trustline:** one Freighter signature to accept the test USDC.
   3. **drip:** you sign a `drip` call to the faucet contract `CAKVSSSX…QJEM`, which sends 1,000 test USDC, once per address per 24 hours.
3. Open a market that is still trading, draw your prediction or press Up / Flat / Down, and confirm in Freighter. After settlement, **Claim** appears on the market page.

On the main deployment, markets are open for trading during live weekends (Friday evening to Sunday 18:00 ET). At any other time, use the sandbox (`?deployment=sandbox`) or your own demo (`npm run demo -- --close 900`, then `?deployment=demo`).

### Building the contract from source (optional)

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

### Tests

The contract tests need only Rust stable; the Wasm target and Stellar CLI are not needed. A cold run (compiling dependencies) takes about 5.5 minutes.

```bash
cd contracts
cargo test                                                    # Linux / macOS / Windows with MSVC
RUSTUP_TOOLCHAIN=stable-x86_64-pc-windows-gnu cargo test      # Windows without MSVC link.exe
```

| Suite | Command | What it covers |
|---|---|---|
| Contracts (47 + 5 + 3 tests) | `cd contracts && cargo test` | **`weekend_bell` (47):**<ul><li>LMSR maths against an f64 reference</li><li>property tests: solvency under random trading, buy-then-sell never profits, splitting a trade never helps</li><li>settlement on **synthetic signed payloads** in Pyth's format: `every_genuine_open_settles` runs over a synthetic set of weekends on a fresh clone, plus the pre-market, wrong-timestamp, wrong-feed, too-few-publishers and tampered-byte rejections</li><li>void and refund flows</li><li>regression tests for every review finding (`src/test/review.rs`)</li><li>a CPU budget test (each call under 50M instructions), run on the freshly built optimized Wasm if there is one, otherwise on the committed `dist/weekend_bell.wasm`</li></ul>**Faucet (5)** and **mock verifier (3)**, including the published test vector. |
| Keeper (7 tests) | `npm test` (repo root) | New York calendar (holidays, early closes, reference/open/close times), synthetic message round-trip and the test vector, prior fitting, v2 time rules. |
| Web (12 tests) | `cd web && npm test` | LMSR maths and the draw-to-trade planner. |
| Web e2e on testnet | `cd web && npm run e2e` | Drives the app's own `StellarClient` with a throwaway key: trustline, faucet, buy from a drawing, sell, settle, claim, with balance assertions. Needs the keeper's Stellar CLI identities. The last run is logged in `docs/TESTNET_LOG.md`. |

**Tests that need real Pyth data:**
- When the operator's private `fixtures/pyth/` archive exists, `every_genuine_open_settles` settles every archived **real** Pyth open, and a keeper test decodes an archived message. That happens **only locally**.
- On a fresh clone the contract tests run the same scenarios on synthetic messages (`contracts/pyth-sign`), and the keeper's archive test is skipped. `WB_SYNTHETIC=1` forces synthetic mode.
- In unit tests the verifier is a mock contract that does the same secp256k1 recovery as Pyth's, so tampered bytes fail there too.
- On the shared testnet deployment, Pyth's real verifier is always used.

### Operator commands (keeper)

`npm run deploy`, `open-weekend`, `settle`, `claim`, `bots`, `replay`, `fetch-pyth`, `faucet`, `status`, `sandbox`, `sandbox:settle` and `extend-ttl` are documented in [keeper/README.md](keeper/README.md). `npm run extend-ttl` keeps the testnet contracts alive. On 18 Dec 2026 all of them were extended to about 180 days: official and sandbox `weekend_bell`, the USDC SAC, the faucet, the mock verifier and Pyth's testnet verifier. Commands that fetch Pyth messages (`open-weekend`, `fetch-pyth`, and `settle` when no local copy exists) need `PYTH_API_KEY`. `replay -- <fixture>` needs the local archive. A free trial key from Pyth Terminal covers TSLA, QQQ and VOO.

---

## What's real vs mocked

| Real | Mocked or simplified |
|---|---|
| The Soroban contract, deployed on Stellar **testnet** | Testnet only. No mainnet deployment. |
| **Pyth's verifier contract** on testnet checks every reference and settlement message on the shared deployment and in the keyed demo | Collateral is a **test USDC** we issue ourselves. It has no value. It is handed out by our faucet contract. |
| Signed Pyth Pro messages (Fri 15:59:59.800 ET reference, Mon 09:30:00.000 ET open) for TSLA, QQQ and VOO, fetched with a Pyth key and submitted on chain | **Synthetic oracle**, the default `npm run demo` without a key. Invented prices for the symbol `SYNTH`, signed by a local test key, checked by our mock verifier. It is labelled SYNTHETIC on every line, and `deployment.json` has `"oracle": "synthetic"`. The shared browser **sandbox** (`SYNTH_A/B/C`) uses the same kind of synthetic oracle, with its own mock verifier. |
| Settlement, claims and funder withdrawals move real testnet tokens | **Replay markets** reuse past weekends, so the outcome is already public. They are admin-only, flagged `replay = true` on chain, labelled in the UI, and never feed `lastprice`. |
| LMSR odds and quotes come from the contract | The **demo hindsight trade**: in replays the bot `wb-alice` buys 20 shares of the known winning range so that the claim path always runs. It is labelled in the log and the console. |
| | The demo bots' trades are random. |
| | The web app's `?mock=1` mode uses synthetic instruments and prices, simulated in the browser and labelled on every page. |

Also note: the settlement price is Pyth's aggregate at 09:30:00.000, **not** the exchange's official opening-auction print.

### Pyth data: what is and isn't in this repo

- Pyth's data terms (Douro Labs, §1.4 and §2.7) allow using Pyth data on chain through Pyth's contracts. They do **not** allow redistributing the data itself.
- So this repo contains **no Pyth signed messages, payload bytes or price tables**. `fixtures/pyth/`, the operator's local archive of past weekends used for replays and local tests, is gitignored.
- Real Pyth data reaches the chain only by being fetched with a key and submitted to Pyth's verifier. You can see each settled open in its settle transaction.
- Byte-level examples in the docs use a **synthetic test vector** signed by a public test key ([`contracts/mock-verifier/README.md`](contracts/mock-verifier/README.md)).
- The web app shows Pyth attribution wherever Pyth-verified prices appear.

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
- Judges without a Pyth key see the synthetic oracle in their own demo. The real-Pyth path is shown by the shared deployment's transactions and by the keyed demo.
- The admin is trusted (see Security). Liquidity comes from one funder per market.
- Trading closes Sunday 18:00 ET. Nasdaq now reopens on Sunday at 21:00 ET, so prices after the close are not used.
- Prediction-style markets on stocks raise regulatory questions. This is a testnet prototype of a price-discovery and settlement mechanism.

**Roadmap**
1. Live weekends 18–21 Dec and 24–28 Dec on testnet (the Christmas reference is the Thu 24 Dec 12:59:59.800 early close).
2. A scheduled keeper.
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
contracts/mock-verifier/  wb_mock_verifier: Pyth-verifier stand-in for synthetic mode; README has the byte layout and test vector
contracts/faucet/         wb_faucet: test-USDC drip, 1,000 per address per 24 h
contracts/pyth-sign/      Host-side signer for synthetic Pyth-format messages (tests)
keeper/                   TypeScript CLI: demo, deploy, open-weekend, settle, claim, replay, bots, faucet, status
web/                      Vite + React app (Freighter): markets, odds ladder, draw-your-prediction, settlement, oracle view
backtest/                 Python backtest (bt.py, bt2.py, fetch.py) and rows.json; raw price downloads are regenerated with fetch.py
deployments/testnet.json  Shared testnet deployment (contract, token, verifier, faucet)
docs/                     ARCHITECTURE, MECHANISM, ORACLE, BACKTEST, REVIEW_CONTRACT, TESTNET_LOG, SUBMISSION, screenshots
SPEC.md                   Original engineering spec
(fixtures/pyth/           local only, gitignored: Pyth data may not be redistributed)
```

## License

[MIT](LICENSE).
