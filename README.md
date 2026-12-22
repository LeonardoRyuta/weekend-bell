# Weekend Bell

**Pyth and Chainlink tell you the weekend price. Weekend Bell tells you how sure it is, what it costs to fake, and how right it was on Monday.**

[![CI](https://github.com/LeonardoRyuta/weekend-bell/actions/workflows/ci.yml/badge.svg)](https://github.com/LeonardoRyuta/weekend-bell/actions/workflows/ci.yml)
&nbsp;**Live app:** https://leonardoryuta.github.io/weekend-bell/ (Stellar **testnet**, free test money, nothing here is real money)

24/7 stock prices exist now: Chainlink 24/7, Pyth's indices and Hyperliquid's equity perps all quote Tesla on a Sunday. What none of them publishes is how uncertain that weekend number is, what it would cost to push it, or how far it was from the real Monday open. A lender holding tokenized stocks over a weekend needs all three, because its choice today is to freeze Friday's close or trust a price one trade can move.

Weekend Bell is a weekend price feed for US stocks on Stellar, made by a market. Each stock gets one market per weekend on where Monday opens, split into price ranges. Every share is fully paid and the contract is always the counterparty, so the odds always exist. They give a forecast of Monday's open, a likely range, and an exact cost to move it (`mark_cost`). The contract publishes the forecast after every trade as a standard SEP-40 price feed, and [Weekend Guard](contracts/weekend-guard/README.md), a SEP-40 router a lending pool can point at, reads it with a 3% step cap and a ±10% band.

Every Monday the forecast is graded. The contract settles on Pyth Pro's signed price at exactly 09:30:00.000 New York time, verified on chain by Pyth's verifier, so exactly one message fits and nobody picks the result. The score is fixed in advance: |forecast − open| against |Friday close − open|, with the sample size next to it. Weekends and market holidays only: weekday nights already trade on overnight venues, and exchanges are adding night sessions.

## Try it in 30 seconds

1. Open **https://leonardoryuta.github.io/weekend-bell/**.
2. **Any day, any hour: practice.** Tesla, US100 (tracks the Nasdaq-100) and US500 (tracks the S&P 500) in back-to-back 30-minute rounds on real prices from Hyperliquid's 24/7 perps. Press **Higher** or **Lower**, then **Buy $10**. The ticket shows what you get if you're right and how far your bet moves the forecast. No sign-up: a test wallet is created in the background and network fees are paid for you.
3. **Weekend markets:** TSLA, QQQ and VOO are scheduled to open on **Thu 24 Dec at 13:00 ET** (NYSE closes early; Fri 25 Dec is a holiday). Trading closes Sun 27 Dec at 18:00 ET, and the markets settle on Pyth's signed open on **Mon 28 Dec at 09:30 ET**. Between weekends the site shows the last verified result per stock.
4. **For developers** (header) shows each stock's published price, whether it is a forecast or a verified open, its likely range, the cost to move it, the guard's status and the track record, with copy-ready CLI and Rust calls. Integration guide: [docs/INTEGRATE.md](docs/INTEGRATE.md).

Practice is honest about what it is: the prices are Hyperliquid's `xyz` perps (not the stocks or ETFs themselves), our keeper signs them with a **test key**, and the contract checks that signature with a mock verifier. Details: [docs/PRACTICE.md](docs/PRACTICE.md). Offline? Add `?mock=1` for invented stocks simulated in the browser.

## Verify it yourself

No wallet and no key: `--send=no` simulates the call, and any funded testnet address can be the source.

```bash
SRC=GBM42LKQIZN2TOWOM2C4FBU62GKDJAWIKMLOYQ6HVVMPUNUED6HYXFBU   # any funded testnet address
inv() { stellar contract invoke --network testnet --source-account $SRC --send=no --id "$@"; }

# The live feed (v3). null until the first v3 weekend market opens on Thu 24 Dec, then the forecast.
inv CBY7KWF4AZPOCT2GSEPBWLUMMNUFTRMHEN2DLEFTCWEIOZ6XQRK2SZ6D -- lastprice --asset '{"Other":"TSLA"}'
# The same feed by token address, the call Blend makes:
inv CBY7KWF4AZPOCT2GSEPBWLUMMNUFTRMHEN2DLEFTCWEIOZ6XQRK2SZ6D -- lastprice \
  --asset '{"Stellar":"CBBOWUGDCU3QNFX65RONMVMMRFJXOPNORUVI7CHLQ5MSBN67CVYBOGYG"}'
# Weekend Guard: the price a lender would use now, and why (["StalePrice",null] on a weekday evening)
inv CBHKP3SA52PUZVMQOWURMHXOS6VB4XXLMGVF4QXXRS7PFUYJZZTVHRBT -- quote \
  --asset '{"Stellar":"CBBOWUGDCU3QNFX65RONMVMMRFJXOPNORUVI7CHLQ5MSBN67CVYBOGYG"}'
# Practice (any hour): the newest Tesla practice forecast, and what +1% would cost on the newest round
inv CDJUCKGKD6TI4VAH2C62KZ5N5Q2R634WO5CSZE7GKBO464JLPDFQZQ3Q -- lastprice --asset '{"Other":"TSLA"}'
N=$(( $(inv CDJUCKGKD6TI4VAH2C62KZ5N5Q2R634WO5CSZE7GKBO464JLPDFQZQ3Q -- market_count) - 1 ))
inv CDJUCKGKD6TI4VAH2C62KZ5N5Q2R634WO5CSZE7GKBO464JLPDFQZQ3Q -- mark_cost --market_id $N --target_bps 100

# Any transaction below:
curl -s https://horizon-testnet.stellar.org/transactions/<hash> | grep '"successful"'

# The whole lifecycle on a fresh contract, ~2.5 min, no wallet, no CLI, no Pyth key:
git clone https://github.com/LeonardoRyuta/weekend-bell.git && cd weekend-bell && npm ci && npm run demo:synthetic
```

## Scorecard

The rule, fixed on 22 Dec 2026 before weekend 2: for each settled live market, compare **|forecast − open|** with **|Friday close − open|**, both as a share of the open. The forecast is the last `lastprice` before trading closed; the open is Pyth's verified 09:30:00.000 price. We show n and never an "accuracy %". The same rows are on the site under For developers → Track record ([scoreboard.json](web/public/scoreboard.json)).

| Weekend | Stock | Trades | \|forecast − open\| | \|Friday close − open\| | Settle |
|---|---|---|---|---|---|
| 1 (18–21 Dec, v2) | TSLA | **prior, 0 outside trades** | 2.01% | 2.02% | [tx](https://stellar.expert/explorer/testnet/tx/bf60afd00694e794d20ce96d3a4c0f66881e7f9c533b778692262c76938b33b8) |
| 1 | QQQ | **prior, 0 outside trades** | 0.07% | 0.33% | [tx](https://stellar.expert/explorer/testnet/tx/9425fe45e3cc8680d93b2182ac148ec89fc68c92d55b8e8e1175ecd1166cf23d) |
| 1 | VOO | **prior, 0 outside trades** | 0.05% | 0.30% | [tx](https://stellar.expert/explorer/testnet/tx/adbfa757ce0cda84d7640842fbe93cfeecad84df43fd0df5d687420c66e8730f) |
| 2 (24–28 Dec, v3) | TSLA | TODO-MON | TODO-MON | TODO-MON | TODO-MON |
| 2 | QQQ | TODO-MON | TODO-MON | TODO-MON | TODO-MON |
| 2 | VOO | TODO-MON | TODO-MON | TODO-MON | TODO-MON |

n = 3 settled live markets so far, all of them priors. Weekend 1 had no trades, so its "forecast" is the opening distribution we set from historical gaps, not a market view; it is listed because it settled, not as evidence. Weekend 2 is the first with trading: labelled bots that follow the Sunday perp price, plus anyone who joins.

## The skeptic's table

| Doubt | Proof |
|---|---|
| "It's just a prediction market." | The output is a price another contract reads. Weekend Guard calls Weekend Bell's `lastprice` by token address and a demo lender values collateral through the guard: [guard pointed at v3](https://stellar.expert/explorer/testnet/tx/5de98e1041371b4bc5772069127aa5acd552cec60fab805810cba0c9f0ba6500), [`lastprice` read](https://stellar.expert/explorer/testnet/tx/bf30f2a2612c4203368f286033506f2525cdcbaa622d7265b0a6e2fe8b5a43b5), [borrow](https://stellar.expert/explorer/testnet/tx/dda81b52e4faac5f3e32e2fc6025840b7968ec33fd0450a56267a6bac3d5c1ca). Those ran on a weekday (Pyth path). The first weekend snapshot of a live forecast (`refresh_mark`) is scheduled from Fri 25 Dec 20:00 UTC: TODO-MON link. |
| "A whale can push it." | `mark_cost(id, bps)` returns the cheapest single trade that moves the forecast, on chain (try the CLI line above). The guard moves at most 3% per 5-minute snapshot and refuses anything beyond ±10% of Friday's close; the lender test `weekend_mark_keeps_the_pool_open_and_bounds_an_attack` pushes the forecast 100× and the attacker gets no more than the band allows. A live capped push is scheduled for weekend 2: TODO-MON link. |
| "The admin picks settlement." | **Live markets:** only the signed Pyth message at exactly 09:30:00.000 (regular session, `fixed_rate@200ms`, ≥ 3 publishers, fresh) can settle, checked by Pyth's own verifier: [v3 settle on Pyth's signed open](https://stellar.expert/explorer/testnet/tx/5e8b861d58caeea7088433514319c9e090267961cbff2cd809b47e621bd3ac60) (TSLA replay). If that message still carries Friday's price, only the 09:35:00.000 message works: [`settle_late`](https://stellar.expert/explorer/testnet/tx/927d82f6f7b56381273c11433b7fa1113a5a69b587494bbc63584386bdd9ba37). `npm run demo:synthetic` prints three rejected settle attempts. **Practice is different:** its prices are signed by our test key, so there we are the oracle. |
| "The forecast has no information." | Weekend 1 had none: it was the prior (see the scorecard). Weekend 2's bots trade toward Hyperliquid's Sunday perp price, so the forecast will largely track that perp. What the market adds is a range instead of a point, and a published cost to move it, where a perp can be pushed by one large trade (a Nasdaq-100 perp fell about 4% on a roughly $10M weekend TWAP in Dec 2025; [The Defiant](https://thedefiant.io/news/defi/tradexyz-faces-backlash-after-whale-triggers-weekend-liquidations)). Whether the signal helps at all: our [backtest](docs/BACKTEST.md) of 318 market-weekends has the Sunday perp missing the open by 1.13% on average against 1.44% for Friday's close. |
| "Nobody on Stellar needs this." | Blend pools read prices as `lastprice(Asset::Stellar(token))`; Weekend Guard and v3 answer exactly that call ([`map_asset` wbTSLA](https://stellar.expert/explorer/testnet/tx/933041c029f6f2f028bd24150e22234ab0ebd42615a10c77a5b78d769d14a2fb)). In Feb 2026 about $10M left a Blend-based YieldBlox pool whose collateral was priced from a thin DEX market, not a weekend problem, but the same lesson: a pushable price drains a pool ([Bankless](https://www.bankless.com/read/news/lending-market-blend-suffers-10m-exploit)). DTCC plans DTC-tokenized stocks and ETFs on Stellar in H1 2027 ([DTCC](https://www.dtcc.com/news/2026/may/27/tokenization-service-to-connect-with-stellar-public-blockchain-as-dtc-advances-multi-chain-strategy)). |

## Screens

![Offline demo: open a market, pick Up, buy $10 with the demo wallet, see it in Portfolio (invented stocks)](docs/screenshots/demo.gif)

| Markets | Market, dark | Market, light |
|---|---|---|
| ![Markets grid](docs/screenshots/home.jpg) | ![Market page, dark theme](docs/screenshots/market-dark.jpg) | ![Market page, light theme](docs/screenshots/market-light.jpg) |
| **Settled market** | **Portfolio** | **Phone (375 px)** |
| ![Settled market](docs/screenshots/settled.jpg) | ![Portfolio](docs/screenshots/portfolio.jpg) | ![Phone](docs/screenshots/phone.jpg) |

*Captured on 22 Dec from the offline demo (`?mock=1`, invented stocks A/B/C, including the [Leaderboard](docs/screenshots/leaderboard.jpg)) and an older practice round ([sign-in](docs/screenshots/sign-in.jpg)), before the home page and practice moved to the Higher/Lower hero and Hyperliquid prices. No Pyth data in any screenshot.*

## How it works

```mermaid
flowchart LR
  P[Pyth Pro<br/>signed prices] -->|Friday close, Monday 09:30:00.000| K[Keeper<br/>anyone]
  K -->|create_market, settle| WB[weekend_bell<br/>LMSR range market]
  T[Traders] -->|buy, sell| WB
  WB -->|verify_update| V[Pyth verifier<br/>on Stellar]
  WB -->|SEP-40 lastprice:<br/>forecast| G[Weekend Guard]
  V2[Pyth weekday price] --> G
  G -->|lastprice| L[Lender / vault]
```

- **Pricing.** Each market splits Monday's move from Friday's close into 11–12 ranges. An LMSR market maker quotes every trade, so there is always a counterparty; its funder's worst-case loss is fixed and paid in up front (about 4.6 × the liquidity `b`).
- **The forecast.** The odds give an expected Monday open (`implied_open`). After every trade the contract stores it as the symbol's newest SEP-40 point (32 kept). At settlement the verified open replaces it, so between weekends `lastprice` is the last real open. Replays and tiny markets never write the feed. [INTEGRATE.md](docs/INTEGRATE.md) lists what `lastprice` returns when.
- **Settlement.** `settle` checks Pyth's signature through Pyth's verifier, plus the exact timestamp, channel, feed, session, publisher count and freshness. If the 09:30:00.000 price is provably stale (in our archive of real Pyth messages, 8 VOO Monday opens carried Friday's price forward), `settle_late` accepts only the 09:35:00.000 message. If nobody settles within 72 h, anyone can void the market and everyone is refunded at frozen odds.
- **Guarding.** Weekend Guard serves Pyth's verified price on weekdays and, from Friday 20:00 UTC to Monday 14:30 UTC, a snapshot of the forecast taken at most every 5 minutes, capped at 3% per step and refused outside ±10% of Friday's close.

More: [INTEGRATE](docs/INTEGRATE.md), [ARCHITECTURE](docs/ARCHITECTURE.md), [MECHANISM](docs/MECHANISM.md), [ORACLE](docs/ORACLE.md), [PRACTICE](docs/PRACTICE.md), [BACKTEST](docs/BACKTEST.md), [RUNBOOK](docs/RUNBOOK.md), [SPEC](docs/SPEC.md), [contract interface](contracts/weekend-bell/INTERFACE.md).

## Why a weekend price

- **Lenders.** Chainlink calls off-hours pricing a "DeFi solvency risk" for tokenized-stock collateral ([Chainlink 24/7](https://chain.link/blog/introducing-chainlink-24-7)). The weekend is the gap that is left: US stocks close Friday 16:00 ET and reopen Monday 09:30, about 65.5 hours, longer over holidays like this Christmas.
- **Weekend traders**, whose trades make the forecast. Robinhood: *"Our biggest nights are Sunday nights"* ([Yahoo Finance](https://finance.yahoo.com/news/age-trump-sunday-night-monday-174442337.html)). Weekends are only about 5% of tokenized-stock volume, and Kraken keeps 10 of 141 xStocks open at weekends because liquidity gets thin ([DefiLlama](https://defillama.com/research/spotlight/bstocks-after-hours-who-is-capturing-liquidity-when-markets-close)). A market maker that is always the counterparty does not go thin. Nobody can lose more than they paid: no leverage, no liquidations.
- **Weekend prices carry information.** On moves over 100 bps, weekend perp prices called Monday's direction 94.9% of the time ([Blockworks](https://app.blockworks.com/report/weekend-trading-evidence-of-price-discovery-in-hyperliquid-s-weekend-markets)).

## Evidence: the backtest

Before the build we replayed 318 market-weekends (11 stocks and indexes, 29 weekends, May to Dec 2026) with Hyperliquid's weekend perp prices as the signal ([docs/BACKTEST.md](docs/BACKTEST.md)):

- **The weekend price carries information.** As an estimate of Monday's open, the Sunday perp price missed by 1.13% on average, against 1.44% for Friday's close; when it moved more than 0.5% it had the direction right 127 of 164 times.
- **The market maker survives informed traders.** Against a trader using that signal, with the 1% fee the testnet markets use, the house averaged **+$127 per market** (b = $1,000) and lost in 32% of markets, never beyond its **$4,605** cap.

Small sample, one snapshot per weekend, and the backtest settles on Yahoo's open, not Pyth's; the caveats are in the file.

## Accounts and fees

Weekend Bell uses account abstraction on testnet, so a new user needs no crypto and no extension:

- **Smart accounts.** Signing in with Google or email, a passkey or the test wallet gives you an OpenZeppelin smart account (`stellar-accounts` v0.8.0, a C-address) owned by the key you signed in with.
- **Passkeys** (Face ID, fingerprint, device PIN) own the account directly through OpenZeppelin's WebAuthn verifier. **Privy** (Google or email) gives you an embedded Stellar key that owns it.
- **Fee sponsorship.** OpenZeppelin Channels submits each call and pays the network fee; each browser gets its own free testnet key, so no secret ships with the site.
- **Quick trades.** An optional session key in the browser, capped by a spending-limit policy at 100 test dollars and expiring at the next Monday bell.
- **Stellar wallets** (Varial, formerly Freighter, xBull, Lobstr, Albedo, Rabet, Hana) through Stellar Wallets Kit keep a classic account and pay their own small fee in test XLM.

> **Unaudited, testnet only.** The OpenZeppelin smart-account contracts and policies, smart-account-kit and the Channels service are used as published on testnet. We have not audited them, and the Quick trades limit caps the amount but not the recipient. Code: [`web/src/lib/aa/`](web/src/lib/aa).

**Testnet fee spike.** On 22 Dec 2026 testnet Soroban rent rose from about 1 XLM to about 350 XLM per `create_market` within a few hours, past the 429.5 XLM cap on a single transaction's fee. The keeper now wraps such transactions in a fee bump paid by the same account ([proof](https://stellar.expert/explorer/testnet/tx/9a6e29e969f695410c5a2f10519fdf9232f03e65070838dae381472d923e036f)) and tops its accounts up from friendbot. Fees sponsored for web users are unaffected; budget and floors are in [docs/RUNBOOK.md](docs/RUNBOOK.md#fee-budget-testnet-rent-spike).

## On-chain record (testnet)

Every link opens stellar.expert. The full list is in [docs/TESTNET_LOG.md](docs/TESTNET_LOG.md).

| What | Link |
|---|---|
| `weekend_bell` v3 contract (real Pyth verifier) | [`CBY7KWF4…RK2SZ6D`](https://stellar.expert/explorer/testnet/contract/CBY7KWF4AZPOCT2GSEPBWLUMMNUFTRMHEN2DLEFTCWEIOZ6XQRK2SZ6D), [deploy](https://stellar.expert/explorer/testnet/tx/eeefa268e474fb607299c2887aa9adb76ea576b27fde6d5062ad78ff3a6936bf), [`map_asset` wbTSLA](https://stellar.expert/explorer/testnet/tx/933041c029f6f2f028bd24150e22234ab0ebd42615a10c77a5b78d769d14a2fb) |
| v3 `settle` on Pyth's real signed open (TSLA replay, 9 Mar 2026) | [`5e8b861d…`](https://stellar.expert/explorer/testnet/tx/5e8b861d58caeea7088433514319c9e090267961cbff2cd809b47e621bd3ac60) |
| v3 stale-open proof: `settle` refused in simulation (#19 StaleOpen), then `settle_late` with the 09:35:00.000 message (VOO, 13 Apr 2026) | [`927d82f6…`](https://stellar.expert/explorer/testnet/tx/927d82f6f7b56381273c11433b7fa1113a5a69b587494bbc63584386bdd9ba37) |
| Live weekend 1 (18–21 Dec 2026, v2 markets #2–#4), settled on the Monday 09:30:00.000 price | [TSLA](https://stellar.expert/explorer/testnet/tx/bf60afd00694e794d20ce96d3a4c0f66881e7f9c533b778692262c76938b33b8), [QQQ](https://stellar.expert/explorer/testnet/tx/9425fe45e3cc8680d93b2182ac148ec89fc68c92d55b8e8e1175ecd1166cf23d), [VOO](https://stellar.expert/explorer/testnet/tx/adbfa757ce0cda84d7640842fbe93cfeecad84df43fd0df5d687420c66e8730f) |
| Live weekend 2 (24–28 Dec 2026, v3): opens, weekend guard snapshot, capped push, lender borrow on the forecast, settles | TODO-MON |
| Weekend Guard and demo lender | [`CBHKP3SA…VHRBT`](https://stellar.expert/explorer/testnet/contract/CBHKP3SA52PUZVMQOWURMHXOS6VB4XXLMGVF4QXXRS7PFUYJZZTVHRBT), [deploy](https://stellar.expert/explorer/testnet/tx/3f95500281ca1b3b0a1666e5dfb2877332ad032affde8bc727527a8ce7b82a1b), [pointed at v3](https://stellar.expert/explorer/testnet/tx/5de98e1041371b4bc5772069127aa5acd552cec60fab805810cba0c9f0ba6500), [real Pyth refresh](https://stellar.expert/explorer/testnet/tx/e1ba05131fc8eeeb5339eb2f552c37610dfe9bcce36bf2914084a5c6ef8505cb), [`lastprice` read](https://stellar.expert/explorer/testnet/tx/bf30f2a2612c4203368f286033506f2525cdcbaa622d7265b0a6e2fe8b5a43b5), [lender borrow](https://stellar.expert/explorer/testnet/tx/dda81b52e4faac5f3e32e2fc6025840b7968ec33fd0450a56267a6bac3d5c1ca) |
| Practice sandbox (Hyperliquid prices, test-key signer, 30-minute rounds) | [`CDJUCKGK…QZQ3Q`](https://stellar.expert/explorer/testnet/contract/CDJUCKGKD6TI4VAH2C62KZ5N5Q2R634WO5CSZE7GKBO464JLPDFQZQ3Q), [deploy](https://stellar.expert/explorer/testnet/tx/1ef6aaf745a9cd7f741f02ae94e4cb713be3bb06ff79738d2f2882e4fa4de768), [a Tesla round opened on a Hyperliquid price](https://stellar.expert/explorer/testnet/tx/b4409ff1b58e1a389d594151c53c51e46a2c7e50df1684755daca7219afdc584), [a $5 buy from a smart account](https://stellar.expert/explorer/testnet/tx/f79e5f904b80d5322b3c6e7f31d6297c161c86e3c25c3d8b202f0a38ecf1ca5c) |
| Test-USDC faucet (1,000 per address per 24 h) | [`CAKVSSSX…QJEM`](https://stellar.expert/explorer/testnet/contract/CAKVSSSXMTLII76A5T2Z42AHCG2M5XGHA3UKLFLVXAHXO7EFO4DNQJEM), [drip](https://stellar.expert/explorer/testnet/tx/39535c64ed31ee70a7590a93c21529edff78dadff46a74734406404eab47c201) |
| Pyth's own verifier (not ours) | [`CAYFT5JE…MRU52`](https://stellar.expert/explorer/testnet/contract/CAYFT5JE3UQTKT4Q6ZOZK4FXVYVT6RE3MFC7STA4UB6WAEGBT65MRU52) |

Contract ids live in [`deployments/testnet.json`](deployments/testnet.json), [`deployments/sandbox.json`](deployments/sandbox.json) and [`contracts/weekend-guard/deployment.testnet.json`](contracts/weekend-guard/deployment.testnet.json).

## How it runs without a PC

Both modes run on GitHub Actions. [`sandbox-runner.yml`](.github/workflows/sandbox-runner.yml) is one long job that relays itself before GitHub's 6-hour limit, with a watchdog cron that restarts the chain if it breaks:

- **`sandbox` job (practice):** wakes at :00, :25, :30 and :55 UTC, opens each next round on the Hyperliquid 1-minute close, settles the round that just ended, and withdraws. If Hyperliquid is unreachable, practice pauses; no price is invented.
- **`live` job (weekend markets, on since 22 Dec):** runs `live:tick` every 5 minutes, which works out what to do from chain state and the clock (open if missing, guard refresh, bot trades, settle with retries, claims, a status file for the site), plus the timed open at the Thursday close. It runs on its own machine, so the practice job never sees the live keys.
- [`live-weekend.yml`](.github/workflows/live-weekend.yml) is the manual backup. The full timeline is in [docs/RUNBOOK.md](docs/RUNBOOK.md).

The operator keys (testnet only) and the Pyth key are stored as GitHub Actions secrets for this. Nothing secret is in the repo.

## How to run locally

Needs Node 22.18+ (the web lint toolchain requires it); Rust stable only for the contract tests. Commands for agents and CI: [AGENTS.md](AGENTS.md).

```bash
git clone https://github.com/LeonardoRyuta/weekend-bell.git && cd weekend-bell
npm ci                          # root workspace = keeper

npm run demo:synthetic          # ~2.5 min: deploys a fresh contract on testnet, bots trade, settle, claim (synthetic oracle)
PYTH_API_KEY=<your key> npm run demo   # same, with real Pyth messages and Pyth's real verifier
npm test                        # keeper unit tests
npm run status                  # every v3 market with its odds and forecast

cd web && npm ci && npm run dev # http://localhost:5173 (?deployment=sandbox for practice, ?mock=1 offline)

cd ../contracts && cargo test --lib   # all contract crates
# Windows without MSVC: RUSTUP_TOOLCHAIN=stable-x86_64-pc-windows-gnu cargo test --lib
```

Test counts (22 Dec): contracts 101 (`weekend_bell` 58, `weekend_guard` 31, lender 4, faucet 5, mock verifier 3), keeper 41 (1 skips without the private Pyth archive), web 200 in 36 files. CI runs them on every push. Operator commands: [keeper/README.md](keeper/README.md).

## What's real vs mocked

| Part | Real | Mocked or simplified |
|---|---|---|
| Network and money | Soroban contracts on Stellar **testnet** | Test USDC we issue ourselves, worth nothing; no mainnet |
| Weekend markets (TSLA, QQQ, VOO) | Pyth Pro signed prices, verified on chain by **Pyth's verifier** | Need a Pyth Pro key to fetch messages; ours is a trial key |
| Practice (Tesla, US100, US500) | Hyperliquid's `xyz` perp prices (1-minute candle closes, checkable with one `curl`); the same `weekend_bell` Wasm and SEP-40 feed | Perps, not the stocks or ETFs; signed by **our test key** and checked by our mock verifier, so the operator is the oracle here |
| `npm run demo` without a key | Real deployment and transactions | Synthetic oracle, labelled SYNTHETIC |
| Traders | Anyone with a testnet wallet | Weekend 2's bots are ours and labelled (`bots` in `deployments/*.json`): two follow the Sunday perp price, one trades noise |
| Replays | Real signed historical Pyth messages | The outcome is already public; flagged `replay` on chain, never feed the forecast |
| Weekend Guard and lender | Deployed; real Pyth refresh, `lastprice` read and borrow | wbTSLA/wbQQQ/wbVOO are valueless test stocks; the weekend path is tested, and its first live run is scheduled for 25–28 Dec |
| Sign-in and accounts | OpenZeppelin smart accounts owned by a Privy key, a passkey or a test key; Stellar Wallets Kit | The test wallet keeps a throwaway key in the browser |
| Fees | OpenZeppelin Channels pays them on testnet | Free testnet service, not audited by us |
| Offline demo (`?mock=1`) | The real UI | Invented stocks simulated in the browser; nothing is sent to Stellar |

Pyth's 09:30:00.000 price is Pyth's aggregate, not the exchange's official opening-auction print. Pyth's terms do not allow redistributing their data, so this repo contains **no Pyth payloads or prices**; tests run on synthetic signed messages. The internal security review ([docs/REVIEW_CONTRACT.md](docs/REVIEW_CONTRACT.md)) is not a third-party audit, and the admin is a single trusted key.

## Roadmap

1. Weekend 2 (24–28 Dec) is scheduled on v3 with labelled bots and the guard's first weekend snapshots; then a scorecard row per stock every weekend.
2. Pooled liquidity: many funders per market, so deeper markets make the forecast more expensive to move.
3. A kind flag and a `latest_market(symbol)` getter for integrators; a timelock or 2-of-N admin for `set_verifier`; an independent audit before any mainnet use.
4. More stocks with a paid Pyth Pro plan, and a Blend pool pointed at Weekend Guard when tokenized stocks arrive on Stellar.

---

Price data: **[Pyth Network](https://pyth.network)** (Pyth Pro), verified on Stellar with Pyth's Lazer verifier. Practice prices: [Hyperliquid](https://hyperliquid.xyz) (trade.xyz). Built for Stellar Hacks: Full Orbit. [MIT](LICENSE).
