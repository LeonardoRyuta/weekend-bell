# Weekend Bell

**Bet on where a stock opens on Monday, all weekend. No leverage, no liquidations, settled by Pyth on Stellar.**

[![CI](https://github.com/LeonardoRyuta/weekend-bell/actions/workflows/ci.yml/badge.svg)](https://github.com/LeonardoRyuta/weekend-bell/actions/workflows/ci.yml)
&nbsp;**Live app:** https://leonardoryuta.github.io/weekend-bell/ (Stellar **testnet** only, test USDC, nothing here is real money)

![Offline demo: open a market from the home grid, pick Up, buy $10 with the demo wallet, see it in Portfolio (invented stocks)](docs/screenshots/demo.gif)

| Markets | Market, dark | Market, light |
|---|---|---|
| ![Markets grid](docs/screenshots/home.jpg) | ![Market page, dark theme](docs/screenshots/market-dark.jpg) | ![Market page, light theme](docs/screenshots/market-light.jpg) |
| **Settled market** | **Portfolio** | **Phone (375 px)** |
| ![Settled market](docs/screenshots/settled.jpg) | ![Portfolio](docs/screenshots/portfolio.jpg) | ![Phone](docs/screenshots/phone.jpg) |

*Every screenshot uses made-up prices: the offline demo (`?mock=1`, invented stocks, including the [Leaderboard](docs/screenshots/leaderboard.jpg)'s example data) or a practice round ([sign-in](docs/screenshots/sign-in.jpg), a test signer, not Pyth data).*

## Try it in 2 minutes

1. Open **https://leonardoryuta.github.io/weekend-bell/**. It lands on the **practice rounds**: made-up prices, each round lasts 60 minutes and a new one starts every 30 minutes, so one is always open.
2. On a market card press **Up** or **Down**, or open the market and pick price ranges in the table. The trade panel shows what you pay and the payout if you're right.
3. Click **Sign in to buy** and choose one:
   - **Test wallet**: no sign-up, the key stays in this browser.
   - **Google or email** (Privy).
   - **Passkey**: Face ID, fingerprint or your device PIN.
   - **Stellar wallet**: Varial (formerly Freighter), xBull, Lobstr, Albedo, Rabet or Hana through Stellar Wallets Kit.

   The app sets up a testnet account with 1,000 test USDC. With the first three you need no XLM: network fees are paid for you (see [Accounts and fees](#accounts-and-fees)).
4. The round settles when it ends. If your range wins, **Collect** appears on the market page and under **Portfolio**.

No network at all? Open the site (or `npm run dev`) with `?mock=1`: invented stocks, simulated in the browser. Press **Sign in**: a demo wallet starts with 1,000 test dollars.

To see the **real** thing, use the **Practice / Live** switch in the header, or open the [Leaderboard](https://leonardoryuta.github.io/weekend-bell/#/scoreboard).

## What it is, and who it is for

US stocks stop trading on Friday at 16:00 New York time and reopen on Monday at 09:30. News does not stop, and people want to trade it:

- Robinhood: *"Our biggest nights are Sunday nights"* ([Yahoo Finance](https://finance.yahoo.com/news/age-trump-sunday-night-monday-174442337.html)).
- Binance bStocks traded **$2B in one weekend**, yet weekends are only **about 5%** of tokenized-stock volume, and Kraken keeps only **10 of 141** xStocks open at weekends because liquidity gets thin ([DefiLlama](https://defillama.com/research/spotlight/bstocks-after-hours-who-is-capturing-liquidity-when-markets-close)).
- Weekend prices carry real information: on moves over 100 bps, weekend perp prices called Monday's direction **94.9%** of the time ([Blockworks](https://app.blockworks.com/report/weekend-trading-evidence-of-price-discovery-in-hyperliquid-s-weekend-markets)). Polymarket already resolves its stock markets on Pyth prices ([Cointelegraph](https://cointelegraph.com/news/polymarket-expands-into-equities-and-commodities-with-pyth-price-feeds)).
- Lenders need a weekend price too. Chainlink calls off-hours pricing a "DeFi solvency risk" for tokenized-stock collateral ([Chainlink 24/7](https://chain.link/blog/introducing-chainlink-24-7)), and in Feb 2026 about **$10M** left a Blend-based pool through an oracle that read a thin market ([Bankless](https://www.bankless.com/read/news/lending-market-blend-suffers-10m-exploit)).

Weekend Bell serves two users:
1. **Weekend traders** who want a view on Monday's open without leveraged perps: a share pays $1 if Monday opens in your range, and the most you can lose is what you paid.
2. **Stellar protocols holding tokenized stocks** (DTCC plans tokenized stocks on Stellar for 2027). The market's forecast of Monday's open is published as a standard SEP-40 price feed, and **Weekend Guard** turns it into a guarded weekend price a lending pool can use.

## How it works

- **Pricing.** Each stock gets one market per weekend, split into 11–12 ranges of Monday's gap from Friday's close. The contract itself quotes every trade with an LMSR market maker, so there is always a counterparty. Its funder's worst-case loss is fixed and paid in up front (about 4.6 × the liquidity `b`).
- **Settlement on one signed price.** The market settles on Pyth Pro's signed price at exactly **Monday 09:30:00.000 New York time**, regular session. The contract checks Pyth's signature on chain through Pyth's verifier contract, plus the exact timestamp, channel, feed, session and publisher count. Only one message in the world fits, so anyone can settle and nobody has to be trusted.
- **Stale-open fallback (v3).** If Pyth's 09:30:00.000 message is provably carrying Friday's price forward (its `feedUpdateTimestamp` is old), `settle` refuses, and `settle_late` accepts only the one message at exactly **09:35:00.000**, which must be fresh. The settler never gets to choose a price. See [docs/ORACLE.md](docs/ORACLE.md).
- **Weekend mark.** While a market trades, its implied Monday open is served through the SEP-40 oracle interface (`lastprice`, `price`, `prices`, by symbol or by token address). [Weekend Guard](contracts/weekend-guard/README.md) reads it at weekends, caps how fast it can move and refuses it when it strays too far from Friday's close. A demo lender borrows against a test stock through the guard.

```mermaid
flowchart LR
  P[Pyth Pro<br/>signed prices] -->|Friday close and Monday 09:30:00.000| K[Keeper]
  K -->|create_market, settle| WB[weekend_bell<br/>LMSR market]
  T[Traders<br/>web app] -->|buy, sell, claim| WB
  WB -->|verify_update| V[Pyth verifier<br/>on Stellar]
  WB -->|SEP-40 weekend mark| G[Weekend Guard]
  V2[Pyth weekday price] --> G
  G -->|lastprice| L[Demo lender]
```

More: [ARCHITECTURE](docs/ARCHITECTURE.md), [MECHANISM](docs/MECHANISM.md), [ORACLE](docs/ORACLE.md), [BACKTEST](docs/BACKTEST.md), [SPEC](docs/SPEC.md), [contract interface](contracts/weekend-bell/INTERFACE.md).

## Design

It should feel like the prediction markets people already use (Hyperliquid Outcomes, Limitless), with numbers doing the talking:

- **Type and colour.** Inter with tabular figures. A neutral dark theme (default) and a light one. Blue means "do this"; green and red mean only up/down or won/lost.
- **Markets.** A full-width grid of market cards: the asset, a countdown, the two most likely price ranges with their chance, and **Up** / **Down** buttons that open the market with that side already picked. Settled markets sit below as small result cards.
- **Market page.** The question as the title, then Friday close, expected open and settle time as big figures; a bar chart of chance by price range; an outcome table (price range, chance, a "Buy 31¢" button per row, quick picks for Up, Down, About flat and Big move). A sticky trade panel on the right (a bottom sheet on phones) has the amount, quick chips, "Payout if right" and one button.
- **Portfolio and Leaderboard.** Summary cards and plain tables.

## Accounts and fees

Weekend Bell uses account abstraction on testnet so a new user needs no crypto and no extension:

- **Smart accounts.** Signing in with Google or email, a passkey or the test wallet gives you an OpenZeppelin smart account (`stellar-accounts` v0.8.0, a C-address). The key you signed in with is its owner. Signing in again finds the same account.
- **Passkeys.** Face ID, fingerprint or a device PIN can own the account directly, through OpenZeppelin's WebAuthn verifier.
- **Privy social login.** Google or email gives you an embedded Stellar key that owns your smart account.
- **Fee sponsorship.** OpenZeppelin Channels submits each call and pays the network fee. Each browser gets its own free testnet key, so no secret ships with the site.
- **Quick trades.** An optional session key kept in the browser lets you buy without confirming each time. A spending-limit policy caps it at 100 test dollars, and it stops working at the next Monday bell. You can turn it off at any time.
- Browser extension wallets keep a classic account and pay their own small fee in test XLM.

> **Unaudited, testnet only.** The OpenZeppelin smart-account contracts and policies, smart-account-kit and the Channels service are used as published on testnet. We have not audited them, and the Quick trades limit caps the amount but not the recipient. None of this is meant for real money. Code: [`web/src/lib/aa/`](web/src/lib/aa), explained in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#web-app-web).

## Verify it yourself (testnet)

Every link opens stellar.expert. The full list is in [docs/TESTNET_LOG.md](docs/TESTNET_LOG.md).

| What | Link |
|---|---|
| `weekend_bell` v3 contract (real Pyth verifier) | [`CBY7KWF4…RK2SZ6D`](https://stellar.expert/explorer/testnet/contract/CBY7KWF4AZPOCT2GSEPBWLUMMNUFTRMHEN2DLEFTCWEIOZ6XQRK2SZ6D), [deploy tx](https://stellar.expert/explorer/testnet/tx/eeefa268e474fb607299c2887aa9adb76ea576b27fde6d5062ad78ff3a6936bf) |
| v3 `settle` with Pyth's real signed open (TSLA replay, 9 Mar 2026) | [`5e8b861d…`](https://stellar.expert/explorer/testnet/tx/5e8b861d58caeea7088433514319c9e090267961cbff2cd809b47e621bd3ac60) |
| v3 stale-open proof: `settle` was refused in simulation (#19 StaleOpen); the linked tx is `settle_late` with the 09:35:00.000 message (VOO, 13 Apr 2026) | [`927d82f6…`](https://stellar.expert/explorer/testnet/tx/927d82f6f7b56381273c11433b7fa1113a5a69b587494bbc63584386bdd9ba37) |
| Live weekend 1 (18 to 21 Dec 2026, v2 markets #2–#4): settles on the Monday 09:30:00.000 price | [TSLA](https://stellar.expert/explorer/testnet/tx/bf60afd00694e794d20ce96d3a4c0f66881e7f9c533b778692262c76938b33b8), [QQQ](https://stellar.expert/explorer/testnet/tx/9425fe45e3cc8680d93b2182ac148ec89fc68c92d55b8e8e1175ecd1166cf23d), [VOO](https://stellar.expert/explorer/testnet/tx/adbfa757ce0cda84d7640842fbe93cfeecad84df43fd0df5d687420c66e8730f) |
| Weekend Guard (SEP-40 router) | [`CBHKP3SA…VHRBT`](https://stellar.expert/explorer/testnet/contract/CBHKP3SA52PUZVMQOWURMHXOS6VB4XXLMGVF4QXXRS7PFUYJZZTVHRBT), [deploy](https://stellar.expert/explorer/testnet/tx/3f95500281ca1b3b0a1666e5dfb2877332ad032affde8bc727527a8ce7b82a1b), [real Pyth refresh](https://stellar.expert/explorer/testnet/tx/e1ba05131fc8eeeb5339eb2f552c37610dfe9bcce36bf2914084a5c6ef8505cb), [lender borrow](https://stellar.expert/explorer/testnet/tx/dda81b52e4faac5f3e32e2fc6025840b7968ec33fd0450a56267a6bac3d5c1ca) |
| Rolling practice sandbox (synthetic oracle, 60-minute rounds, a new one every 30 min) | [`CDJUCKGK…QZQ3Q`](https://stellar.expert/explorer/testnet/contract/CDJUCKGKD6TI4VAH2C62KZ5N5Q2R634WO5CSZE7GKBO464JLPDFQZQ3Q), [deploy](https://stellar.expert/explorer/testnet/tx/1ef6aaf745a9cd7f741f02ae94e4cb713be3bb06ff79738d2f2882e4fa4de768) |
| Test-USDC faucet (1,000 per address per 24 h) | [`CAKVSSSX…QJEM`](https://stellar.expert/explorer/testnet/contract/CAKVSSSXMTLII76A5T2Z42AHCG2M5XGHA3UKLFLVXAHXO7EFO4DNQJEM), [drip](https://stellar.expert/explorer/testnet/tx/39535c64ed31ee70a7590a93c21529edff78dadff46a74734406404eab47c201) |
| Pyth's own verifier (not ours) | [`CAYFT5JE…MRU52`](https://stellar.expert/explorer/testnet/contract/CAYFT5JE3UQTKT4Q6ZOZK4FXVYVT6RE3MFC7STA4UB6WAEGBT65MRU52) |

Contract IDs live in [`deployments/testnet.json`](deployments/testnet.json), [`deployments/sandbox.json`](deployments/sandbox.json) and [`contracts/weekend-guard/deployment.testnet.json`](contracts/weekend-guard/deployment.testnet.json).

**Honest note on live weekend 1:** no outside wallet traded, so its "weekend mark" was simply the centre of the opening odds (the prior), not a crowd forecast. The Scoreboard shows it as such (0 trades). Weekend 2 (24 to 28 Dec) adds clearly labelled bots that trade on the Sunday perp signal.

## How to run locally

Needs Node 22.12+. Rust stable only for the contract tests. Commands for agents and CI: [AGENTS.md](AGENTS.md).

```bash
git clone https://github.com/LeonardoRyuta/weekend-bell.git && cd weekend-bell
npm ci                          # root workspace = keeper

npm run demo:synthetic          # ~3 min: deploys a fresh contract on testnet, bots trade, settle, claim (synthetic oracle)
PYTH_API_KEY=<your key> npm run demo   # same, with real Pyth messages and Pyth's real verifier
npm test                        # keeper unit tests

cd web && npm ci && npm run dev # web app on http://localhost:5173 (?deployment=sandbox for practice rounds, ?mock=1 offline)

cd ../contracts && cargo test --lib   # all contract crates
# Windows without MSVC: RUSTUP_TOOLCHAIN=stable-x86_64-pc-windows-gnu cargo test --lib
```

Test counts (CI on Ubuntu): contracts 101 (`weekend_bell` 58, `weekend_guard` 31, lender 4, faucet 5, mock verifier 3), keeper 19 (1 skipped without the private Pyth archive), web 161 (26 files). The demo prints a stellar.expert link for every transaction and needs no wallet, no Stellar CLI and no Pyth key. Operator commands (live weekends, rolling sandbox, scoreboard): [keeper/README.md](keeper/README.md).

**What runs without a PC.** The practice rounds are driven by [`.github/workflows/sandbox-runner.yml`](.github/workflows/sandbox-runner.yml): one long GitHub Actions job that runs a sandbox cycle 20 s after every :00 and :30 UTC slot (settle the rounds ending, withdraw, open the next ones), refreshes the hosted scoreboard hourly, and starts its own successor before GitHub's 6-hour limit. A cron every 3 hours only restarts it if that chain ever breaks. [`.github/workflows/live-weekend.yml`](.github/workflows/live-weekend.yml) can run a real weekend the same way, but it is disabled: it needs the official testnet keys as repository secrets and the variable `LIVE_WEEKEND_ENABLED=true`.

## What's real vs mocked

| Part | Real | Mocked or simplified |
|---|---|---|
| Network and money | Soroban contracts on Stellar **testnet** | Test USDC we issue ourselves, worth nothing; no mainnet |
| Live markets (TSLA, QQQ, VOO) | Pyth Pro signed prices, verified on chain by **Pyth's verifier** | Need a Pyth Pro key to fetch messages; ours is a trial key |
| Practice rounds (`SYNTH_A/B/C`) | The same `weekend_bell` Wasm; 60-minute rounds, a new one every 30 min, run by GitHub Actions | **Synthetic oracle**: made-up prices signed by a test key and checked by our mock verifier. Labelled on every page |
| `npm run demo` without a key | Real deployment and transactions | Synthetic oracle, labelled SYNTHETIC |
| Traders | Anyone with a testnet wallet | The bots are ours and labelled (`bots` in `deployments/*.json`) |
| Replays | Real signed historical Pyth messages | The outcome is already public; flagged `replay` on chain, never feed the weekend mark |
| Weekend Guard and lender | Deployed, real Pyth refresh and borrow | wbTSLA/wbQQQ/wbVOO are valueless test stocks |
| Sign-in and accounts | OpenZeppelin smart accounts owned by a Privy (Google/email) key, a passkey or a test key; Stellar Wallets Kit for extensions | The test wallet keeps a throwaway key in the browser (test only). Privy is optional: without its app id the option is hidden |
| Fees | OpenZeppelin Channels pays them on testnet | Free testnet service, not audited by us; extension wallets pay their own test XLM |
| Offline demo (`?mock=1`) | The real UI | Invented stocks simulated in the browser; nothing is sent to Stellar |

Pyth's 09:30:00.000 price is Pyth's aggregate, not the exchange's official opening-auction print. Pyth's terms do not allow redistributing their data, so this repo contains **no Pyth payloads or prices**; tests run on synthetic signed messages. The internal security review ([docs/REVIEW_CONTRACT.md](docs/REVIEW_CONTRACT.md)) is not a third-party audit, and the admin is a single trusted key.

## Roadmap

1. Live weekend 2 (24 to 28 Dec) on v3 with the labelled Sunday-perp bots, then a public mark-vs-Friday-close score each week.
2. Pooled liquidity: many funders per market instead of one.
3. A timelock or 2-of-N admin for `set_verifier`; an independent audit before any mainnet use.
4. More stocks with a paid Pyth Pro plan, and a Blend pool pointed at Weekend Guard when tokenized stocks arrive on Stellar.

Backtest (318 market-weekends, b = $1,000, 1% fee): against a trader using the Sunday perp price, the market maker averaged **+$127 per market** and lost in 32% of markets, never beyond its $4,605 cap. Details and caveats: [docs/BACKTEST.md](docs/BACKTEST.md).

---

Price data: **[Pyth Network](https://pyth.network)** (Pyth Pro), verified on Stellar with Pyth's Lazer verifier. Built for Stellar Hacks: Full Orbit. [MIT](LICENSE).
