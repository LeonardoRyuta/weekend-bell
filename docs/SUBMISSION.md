# DoraHacks submission: Stellar Hacks: Full Orbit

Deadline: Tue 29 Dec 2026, 20:00 UTC. Open items, all marked TODO: the video link, and the weekend 2 results (scorecard rows and proof transactions) after the Mon 28 Dec settle.

## Title

**Weekend Bell**

## Tagline (≤ 140 characters)

> A weekend stock price for Stellar that costs money to fake and gets graded every Monday.

(88 characters)

## One-liner

> Pyth and Chainlink tell you the weekend price. Weekend Bell tells you how sure it is, what it costs to fake, and how right it was on Monday.

## Links

- **Repo:** https://github.com/LeonardoRyuta/weekend-bell
- **Live app:** https://leonardoryuta.github.io/weekend-bell/ (practice on real Hyperliquid prices at any hour; weekend markets from Thu 24 Dec 13:00 ET to Mon 28 Dec 09:30 ET; **For developers** in the header shows the feed)
- **Integration guide:** [`docs/INTEGRATE.md`](INTEGRATE.md)
- **Demo video:** TODO `<YouTube / Loom URL>`
- **Contract v3 (testnet):** [`CBY7KWF4AZPOCT2GSEPBWLUMMNUFTRMHEN2DLEFTCWEIOZ6XQRK2SZ6D`](https://stellar.expert/explorer/testnet/contract/CBY7KWF4AZPOCT2GSEPBWLUMMNUFTRMHEN2DLEFTCWEIOZ6XQRK2SZ6D)
- **Real-Pyth settle (v3):** [`5e8b861d…`](https://stellar.expert/explorer/testnet/tx/5e8b861d58caeea7088433514319c9e090267961cbff2cd809b47e621bd3ac60); **stale-open `settle_late`:** [`927d82f6…`](https://stellar.expert/explorer/testnet/tx/927d82f6f7b56381273c11433b7fa1113a5a69b587494bbc63584386bdd9ba37)
- **Live weekend 1 settles (18–21 Dec):** [TSLA](https://stellar.expert/explorer/testnet/tx/bf60afd00694e794d20ce96d3a4c0f66881e7f9c533b778692262c76938b33b8), [QQQ](https://stellar.expert/explorer/testnet/tx/9425fe45e3cc8680d93b2182ac148ec89fc68c92d55b8e8e1175ecd1166cf23d), [VOO](https://stellar.expert/explorer/testnet/tx/adbfa757ce0cda84d7640842fbe93cfeecad84df43fd0df5d687420c66e8730f)
- **Live weekend 2 (24–28 Dec):** TODO-MON: settles, the weekend guard snapshot, the capped push, the lender borrow on the forecast
- **Weekend Guard:** [`CBHKP3SA…VHRBT`](https://stellar.expert/explorer/testnet/contract/CBHKP3SA52PUZVMQOWURMHXOS6VB4XXLMGVF4QXXRS7PFUYJZZTVHRBT), pointed at v3 [`5de98e10…`](https://stellar.expert/explorer/testnet/tx/5de98e1041371b4bc5772069127aa5acd552cec60fab805810cba0c9f0ba6500), lender borrow [`dda81b52…`](https://stellar.expert/explorer/testnet/tx/dda81b52e4faac5f3e32e2fc6025840b7968ec33fd0450a56267a6bac3d5c1ca)
- **Every transaction:** [`docs/TESTNET_LOG.md`](TESTNET_LOG.md)

## Short description (DoraHacks)

24/7 stock prices exist now: Chainlink, Pyth and Hyperliquid's perps all quote Tesla on a Sunday. None of them publishes how uncertain that weekend number is, what it would cost to push it, or how far it was from the real Monday open. A lender holding tokenized stocks over a weekend needs all three.

Weekend Bell makes that price on Stellar with a market. Each stock gets one market per weekend on where Monday opens, split into price ranges. Shares are fully paid and the contract is always the counterparty, so the odds always exist: they give a forecast of Monday's open, a likely range, and an exact on-chain cost to move it (`mark_cost`). The forecast is published after every trade as a standard SEP-40 feed. **Weekend Guard**, a SEP-40 router a Blend-style pool can point at, serves Pyth on weekdays and the forecast at weekends, capped at 3% per step and refused beyond ±10% of Friday's close.

Every Monday the forecast is graded. The contract settles on Pyth Pro's signed price at exactly 09:30:00.000, verified on chain by Pyth's verifier, so only one message fits and nobody picks the result. The score rule was fixed before weekend 2: |forecast − open| against |Friday close − open|, always with n.

Try it in 30 seconds: the site opens on a 30-minute Tesla round priced by Hyperliquid's 24/7 perp. Press Higher or Lower and buy $10 of free test money; the ticket shows how far your bet moves the forecast. Practice prices are signed by our test key and labelled as such. Everything is on testnet.

## Answers by judging criterion

### Working product (30)

- **It ran on real data.** Live weekend 1 (18–21 Dec) settled TSLA, QQQ and VOO on their 09:30:00.000 Pyth messages; v3 settled a fresh open with `settle` and a stale one with `settle_late`, all through Pyth's real verifier. Weekend 2 (24–28 Dec) is scheduled on v3 with the guard's first weekend snapshots: TODO-MON links.
- **Something to try at any hour.** Practice runs back-to-back 30-minute rounds on Tesla, US100 and US500 using Hyperliquid's 1-minute closes; anyone can check a result with one `curl`. Three taps from landing to a trade, no sign-up, fees sponsored.
- **No PC in the loop.** One self-relaying GitHub Actions job runs both the practice rounds and the live weekend tick (open, guard snapshots, bot trades, settle with retries, claims), with a watchdog and a manual backup workflow. The keeper wraps transactions in a fee bump since testnet rent spiked on 22 Dec.
- **Judges can run all of it.** `npm ci && npm run demo:synthetic` deploys a fresh contract on testnet, trades, shows three rejected settle attempts, settles and claims in about 2.5 minutes with no wallet, CLI or key.
- **Honest limits.** Weekend 1 had no trades, so its forecast was our prior. Weekend 2's traders are labelled bots plus anyone who joins. Practice is signed by our test key. The README's "What's real vs mocked" table lists every mock.

### Innovation (25)

- **We concede the weekend price exists, and publish what nobody else does:** a likely range (from the market's odds), a cost to move it (`mark_cost`, a lower bound for any single trade, on chain), and a weekly grade against the signed open.
- **An oracle with a market inside, not a betting app with an oracle bolted on.** The running forecast is the product: a SEP-40 feed any Soroban contract reads with the call it already makes, by symbol or by token address.
- **Settlement with no vote, no reporter and no choice.** One signed Pyth message, picked by exact timestamp on Pyth's 200 ms grid plus channel, feed, session, publisher count and freshness. When Pyth's open provably carries Friday's price forward (8 real VOO weekends in our archive), only the 09:35:00.000 message is accepted.
- **Bounded manipulation.** Even if someone pays `mark_cost`, the guard moves a lender's price at most 3% per 5-minute snapshot and never beyond ±10% of Friday's close; a test pushes the forecast 100× and the attacker gains no more than the band allows.
- **If the bots just follow a perp, what does the market add?** A range instead of a point, and a known price to move it. A weekend perp can be pushed by one large trade: a Nasdaq-100 perp fell about 4% on a roughly $10M weekend TWAP in Dec 2025 ([The Defiant](https://thedefiant.io/news/defi/tradexyz-faces-backlash-after-whale-triggers-weekend-liquidations)).

### Market fit (25)

- **Lenders are the customer.** Chainlink calls off-hours pricing a "DeFi solvency risk" for tokenized-stock collateral ([Chainlink 24/7](https://chain.link/blog/introducing-chainlink-24-7)). Weekend Guard answers `lastprice(Asset::Stellar(token))`, the call Blend pools make, so a pool can adopt it by changing one address.
- **Stellar knows what a pushable price costs.** In Feb 2026 about $10M left a Blend-based YieldBlox pool whose collateral was priced from a thin DEX market ([Bankless](https://www.bankless.com/read/news/lending-market-blend-suffers-10m-exploit)). That was not a weekend problem, but it is the failure the guard's caps are built against.
- **Stocks are coming to Stellar.** DTCC plans DTC-tokenized stocks and ETFs on Stellar in H1 2027 ([DTCC](https://www.dtcc.com/news/2026/may/27/tokenization-service-to-connect-with-stellar-public-blockchain-as-dtc-advances-multi-chain-strategy)), and Pyth Pro's verifier is already live here.
- **The weekend is the gap that is left.** Weekday nights already trade on overnight venues and the SEC approved Nasdaq's 23/5 night session in Apr 2026 ([Troutman](https://www.troutman.com/insights/nasdaq-23-hour-equity-trading-proposal-approved-by-sec/)); the weekend (about 65.5 hours, longer over holidays like this Christmas) does not. Weekends are only about 5% of tokenized-stock volume, and Kraken keeps 10 of 141 xStocks open at weekends ([DefiLlama](https://defillama.com/research/spotlight/bstocks-after-hours-who-is-capturing-liquidity-when-markets-close)); a market maker that is always the counterparty does not go thin.
- **The signal is real.** Our backtest of 318 market-weekends ([BACKTEST.md](BACKTEST.md)): the Sunday perp missed Monday's open by 1.13% on average against 1.44% for Friday's close, and against a trader using it, with a 1% fee, the market maker averaged +$127 per market (b = $1,000), never losing beyond its $4,605 cap.

### Code quality (20)

- 101 contract tests (`weekend_bell` 58 with property, settlement, stale-open, SEP-40, `mark_cost` and budget tests; guard 31; lender 4; faucet 5; mock verifier 3), 41 keeper tests, 200 web tests in 36 files; CI on every push.
- No Pyth data in the repo: tests run on synthetic messages signed in Pyth's exact format, and also settle every real archived open when the private archive is present.
- LMSR in i128 fixed point with pool-favouring rounding and a solvency check after every trade; prebuilt Wasm with sha256 checked by CI and the demo.
- The live tick is idempotent: it decides from chain state and the clock, so a rerun never opens a duplicate or settles twice.
- An internal security review with fixes and regression tests ([REVIEW_CONTRACT.md](REVIEW_CONTRACT.md)); not a third-party audit.

## How it uses Stellar

- **Pyth Pro verifier on Stellar.** `weekend_bell` calls Pyth's Lazer verifier (`CAYFT5JE…MRU52` on testnet) for the Friday reference and the Monday open; Weekend Guard calls it for weekday prices.
- **SEP-40.** Full read surface (`lastprice`, `price`, `prices`, `assets`, `decimals`, `resolution`) on the market contract and the guard, by symbol or by token address (`map_asset`), as Blend asks for it.
- **Soroban.** LMSR pricing, `mark_cost`, settlement, stale-open fallback, claims, voids with refunds at frozen odds, funder withdrawals, the guard's routing and caps, the demo lender.
- **Stellar Asset Contracts.** Test USDC as collateral; wbTSLA/wbQQQ/wbVOO test stocks for the lender.
- **Account abstraction.** OpenZeppelin smart accounts owned by a Privy (Google/email) key, a passkey or a test key; fees sponsored by OpenZeppelin Channels; Quick trades session keys under a spending-limit policy. Unaudited by us, testnet only.
- **Fee bumps.** Keeper transactions above the 429.5 XLM single-transaction fee cap go out as fee bumps.

## Tech

Rust and soroban-sdk 30, Stellar CLI 30.0.1, TypeScript and @stellar/stellar-sdk 17, React 19 and Vite, Privy, OpenZeppelin smart accounts and Channels, Stellar Wallets Kit, Pyth Pro (Lazer), Hyperliquid info API and WebSocket (practice prices), GitHub Actions (CI, Pages, the self-relaying runner), Python (backtest).

---

# Demo video script (2:30)

Record on **Mon 28 Dec after the settle** (from about 15:00 UTC), at 1080p on the live app. Use practice for every trading shot; show live-weekend numbers only through the For developers page, stellar.expert and the scorecard, with the Pyth credit visible.

**Before recording**
- A practice Tesla round with at least 10 minutes of trading left.
- A terminal with a large font and the README's "Verify it yourself" lines ready.
- stellar.expert tabs: a weekend 2 settle (TODO-MON), the weekend guard snapshot and the capped push (TODO-MON), the lender borrow on the forecast (TODO-MON), and the v3 stale-open `settle_late`.

| # | Time | Shot | Narration (voice-over) |
|---|---|---|---|
| 1 | 0:00–0:15 | The practice hero: "Tesla in 30 minutes: higher or lower?", the live Tesla price ticking, the countdown. | "Stock prices on a Sunday exist now: Chainlink, Pyth and Hyperliquid all have one. What none of them tells you is how sure that number is, what it costs to fake, or how right it was on Monday. Weekend Bell does." |
| 2 | 0:15–0:45 | Tap **Higher**: the ticket opens with $10, "You get … if right", "Your bet moves the forecast …". Tap **Buy $10: free**; the steps run; the confirmation "You moved Tesla's forecast …". | "This is practice, on Hyperliquid's real Tesla price, any time of day. Every range is a fully paid share and the contract is always the other side, so the odds always exist. They make a forecast, and my ten test dollars just moved it, by an amount the contract can price in advance." |
| 3 | 0:45–1:15 | **For developers**: the TSLA tile (forecast or verified open, likely range, cost to move ±1%), then the CLI box; paste `lastprice` in the terminal and show the same number. | "That forecast is a standard Stellar price feed, SEP-40. Any Soroban contract reads it with lastprice, by symbol or by token address, the call Blend makes. Next to it: the likely range, and what it costs to move it one percent." |
| 4 | 1:15–1:45 | Guard status on the page, then stellar.expert: the weekend snapshot tx, the capped push, the lender borrow priced from the forecast. | "Weekend Guard is the consumer. On weekdays it serves Pyth; this weekend it served our forecast, and when we pushed the market hard, it moved the lender's price by three percent, no more. Outside ten percent of Friday's close it refuses, and borrowing pauses." |
| 5 | 1:45–2:15 | stellar.expert: this morning's settle calling Pyth's verifier; then the `settle_late` tx; then the scorecard with n. | "This morning at nine thirty the markets settled on Pyth's signed opening price, checked on chain by Pyth's verifier. Only one message fits, so nobody picks the result; when Pyth's open still carries Friday's price, only the fresh one at nine thirty-five counts. Then the score, with the rule we fixed beforehand and the sample size: [read the weekend 2 numbers honestly]." |
| 6 | 2:15–2:30 | The README "What's real vs mocked" table; end card with the repo and live link. | "It's all on testnet with free test money. Weekend one had no trades, weekend two had labelled bots, and practice prices are signed by our test key. The README says exactly what's real." |

**Checks before upload**
- Say "testnet" and "test money" at least once; keep it under 2:45.
- Pyth credit visible wherever a Pyth-verified number is shown; no live-weekend prices in a trading shot.
- Every on-screen hash is in `docs/TESTNET_LOG.md`.
- If weekend 2 did not settle, cut shot 4 to the weekday guard txs and use the weekend 1 settles and the stale-open proof in shot 5; say so in the narration.
