# DoraHacks submission: Stellar Hacks: Full Orbit

Deadline: Tue 29 Dec 2026, 20:00 UTC (submit by 16:00). Open items, all marked TODO: the video link (TODO-VIDEO), the weekend 2 results and proof transactions after the Mon 28 Dec settle (TODO-MON), the attack demo's weekend run (TODO-ATTACK, scheduled Fri 25 Dec) and a square logo for the BUIDL card (TODO-LOGO: `web/public/apple-touch-icon.png` or `web/public/bell.svg` can serve).

## Title

**Weekend Bell**

## Tagline (≤ 140 characters)

> A weekend stock price for Stellar lenders that costs money to fake and gets graded every Monday.

(96 characters)

## Vision (a few lines)

> Stocks now trade at weekends, but thinly, and one trade can move the price. Stellar lenders can't read a weekend stock price at all. Weekend Bell turns a market into a SEP-40 price feed with a range and an on-chain cost to fake it, guards it for lenders, and grades it against Pyth's signed Monday open.

## Links

- **Repo:** https://github.com/LeonardoRyuta/weekend-bell
- **Live app:** https://leonardoryuta.github.io/weekend-bell/ (practice at any hour; **For developers** in the header shows the feed)
- **Demo video:** TODO-VIDEO
- **Security and admin powers:** [`docs/SECURITY.md`](SECURITY.md); **integration guide:** [`docs/INTEGRATE.md`](INTEGRATE.md)
- **Contract v3 (testnet):** [`CBY7KWF4AZPOCT2GSEPBWLUMMNUFTRMHEN2DLEFTCWEIOZ6XQRK2SZ6D`](https://stellar.expert/explorer/testnet/contract/CBY7KWF4AZPOCT2GSEPBWLUMMNUFTRMHEN2DLEFTCWEIOZ6XQRK2SZ6D)
- **Real-Pyth settle (v3):** [`5e8b861d…`](https://stellar.expert/explorer/testnet/tx/5e8b861d58caeea7088433514319c9e090267961cbff2cd809b47e621bd3ac60); **stale-open `settle_late`:** [`927d82f6…`](https://stellar.expert/explorer/testnet/tx/927d82f6f7b56381273c11433b7fa1113a5a69b587494bbc63584386bdd9ba37)
- **Live weekend 1 settles (18–21 Dec):** [TSLA](https://stellar.expert/explorer/testnet/tx/bf60afd00694e794d20ce96d3a4c0f66881e7f9c533b778692262c76938b33b8), [QQQ](https://stellar.expert/explorer/testnet/tx/9425fe45e3cc8680d93b2182ac148ec89fc68c92d55b8e8e1175ecd1166cf23d), [VOO](https://stellar.expert/explorer/testnet/tx/adbfa757ce0cda84d7640842fbe93cfeecad84df43fd0df5d687420c66e8730f)
- **Live weekend 2 (24–28 Dec):** TODO-MON (settles, guard weekend snapshot, capped push, borrow on the forecast)
- **Blend v2 pool priced by Weekend Guard v2:** pool [`CDSZ2MMA…3HTZ`](https://stellar.expert/explorer/testnet/contract/CDSZ2MMAW4TR2XCOGRCZ4D3XQ7Q74UPOV3VOSIX4CY3NHYJOI2T43HTZ), Guard v2 [`CCIMYFD6…JXQV5`](https://stellar.expert/explorer/testnet/contract/CCIMYFD65BWZUU7W3J74MAHGOQDZZ4CKVREPF725S3CE2F3IUZ5JXQV5), weeknight borrow [`f7b26490…`](https://stellar.expert/explorer/testnet/tx/f7b26490ede55cc303dcbc31355e399f00fd5e49117ffa704279c5bf0de9739e), borrow at the exact limit [`ef6016ac…`](https://stellar.expert/explorer/testnet/tx/ef6016ace9fb0f40cd07ae20e01bd2d908e8e11f980794ce32a9a295dc419caa)
- **Lender lab and Try to fake it:** https://leonardoryuta.github.io/weekend-bell/#/lab and [#/fake](https://leonardoryuta.github.io/weekend-bell/#/fake)
- **Weekend Guard:** [`CBHKP3SA…VHRBT`](https://stellar.expert/explorer/testnet/contract/CBHKP3SA52PUZVMQOWURMHXOS6VB4XXLMGVF4QXXRS7PFUYJZZTVHRBT), pointed at v3 [`5de98e10…`](https://stellar.expert/explorer/testnet/tx/5de98e1041371b4bc5772069127aa5acd552cec60fab805810cba0c9f0ba6500), lender borrow [`dda81b52…`](https://stellar.expert/explorer/testnet/tx/dda81b52e4faac5f3e32e2fc6025840b7968ec33fd0450a56267a6bac3d5c1ca)
- **Every transaction:** [`docs/TESTNET_LOG.md`](TESTNET_LOG.md)

## Short description (DoraHacks)

**Three problems.**
1. **The weekend price is thin, and one trade moves it.** US stocks have traded at weekends since 11 Dec, but only on Bruce ATS, whose first weekend was 179 trades in 28 stocks, about $129k ([Finance Magnates](https://financemagnates.com/forex/brokers/us-stocks-trade-through-a-weekend-for-the-first-time-without-robinhood)). One weekend sell order pushed a Nasdaq-100 perp down about 3.5% ([The Defiant](https://thedefiant.io/news/defi/tradexyz-faces-backlash-after-whale-triggers-weekend-liquidations)).
2. **Stellar lenders have no weekend stock price in the format they read.** Blend reads SEP-40 `lastprice`; Chainlink's Stellar proxy is not SEP-40, Pyth is pull-only, and Reflector and RedStone carry no stocks ([Stellar docs](https://developers.stellar.org/docs/data/oracles/oracle-providers)).
3. **Nobody grades a weekend price against Monday's open.** Chainlink 24/7 and Pyth Indices publish a number, without a range, a cost to move it or a score.

**The fix.** Each stock gets one market per weekend on where Monday opens, split into price ranges. The contract is always the counterparty, so the odds always exist. They give a forecast, a likely range and an exact on-chain cost to move it (`mark_cost`), published after every trade as a SEP-40 feed. **Weekend Guard**, a SEP-40 router a lending pool points at, serves it at weekends, at most 3% per step and never beyond ±10% of Friday's close. On Monday the contract settles on Pyth Pro's signed price at exactly 09:30:00.000, checked by Pyth's verifier on chain, so nobody picks the result. Then the forecast is scored by a rule fixed in advance, always with n.

**Try it:** open the site, press Higher or Lower on the Tesla practice round, and buy $10 of free test money. Everything is on testnet.

## Who it's for

- **Stellar lenders and pool creators** that want stock or index-fund collateral without freezing at weekends. That means the funds already issued on Stellar, Janus Henderson's JQQQ and WisdomTree's SPXUX, and DTCC's tokenized stocks and ETFs from H1 2027. Our QQQ and VOO markets are stand-ins for that collateral.
- **Weekend traders,** whose bets make the forecast. They can never lose more than they paid.
- **Any Soroban contract** that needs a weekend stock price, with one `lastprice` call.

No lender uses it yet, and we say so.

## Business model (planned)

- Reading the feed is free.
- Traders pay a 1% fee to the market's funder. In our 318-weekend backtest, the funder averaged +$127 per market at depth b = $1,000 against a trader using the Sunday perp signal.
- Lenders sponsor depth, so their price is expensive to fake. The worst case is fixed up front, like an oracle fee: at b = $1,000, moving the forecast +1% costs about $156 and the funder's worst case is about $4,600 a weekend. Both scale linearly with b.
- Later, pooled liquidity lets many funders share each market.

## Answers by judging criterion

### Working product (30)

- **It ran on real data.** Live weekend 1 (18–21 Dec) settled TSLA, QQQ and VOO on their 09:30:00.000 Pyth messages. v3 settled a fresh open with `settle` and a stale one with `settle_late`, all through Pyth's real verifier. Weekend 2 (24–28 Dec) is the first with trading and the guard's first weekend snapshots: TODO-MON.
- **Something to try at any hour.** Practice runs back-to-back 30-minute rounds on Tesla, US100 and US500, priced by Hyperliquid's 1-minute closes. Three taps from landing to a trade, no sign-up, fees sponsored.
- **No PC in the loop.** One self-relaying GitHub Actions job runs both practice and the live weekend tick, with a watchdog and manual backups.
- **Judges can run it all.** `npm ci && npm run demo:synthetic` deploys a fresh contract on testnet, trades, shows three rejected settle attempts, settles and claims in about 2.5 minutes, with no wallet, CLI or key.
- **Honest limits.** Weekend 1 had no trades, so its forecast was our prior. Weekend 2's traders are labelled bots plus anyone who joins. Practice prices are signed by our test key. The README lists every mock.

### Innovation (25)

- **An oracle with a market inside.** The running forecast is the product: a SEP-40 feed any Soroban contract reads, by symbol or by token address, with a likely range and an on-chain price to move it.
- **Not another oracle guard.** Guards choose among existing oracles. No Stellar oracle has a weekend stock price, so a guard there can only freeze. Weekend Bell makes the missing price.
- **Settlement with no vote, no reporter and no choice.** One signed Pyth message, picked by exact timestamp on Pyth's 200 ms grid plus channel, feed, session, publisher count and freshness. When Pyth's open provably carries Friday's price forward, only the 09:35:00.000 message is accepted.
- **Bounded manipulation.** Even if someone pays `mark_cost`, the guard moves a lender's price at most 3% per 5-minute step and never beyond ±10% of Friday's close. A test pushes the forecast 100×, and the attacker gains no more than the band allows. Judges can try it: `npm run demo:attack` deploys a fresh market, guard and two lenders on testnet (synthetic oracle) and pushes the forecast +20%. On a weekday run (23 Dec) the lender reading the raw forecast [lent 900 USDC on $1,000 of collateral](https://stellar.expert/explorer/testnet/tx/f07ff32cc6d08b7efefbf9af9b6e8c310d61acba7a786f60a51b03895fde1687) and the guarded lender lent nothing, because the guard refuses weekend prices outside Friday to Monday. The capped 3% steps show from Friday 00:00 UTC: TODO-ATTACK (weekend run scheduled Fri 25 Dec).
- **A public grade.** Range markets on index levels are proven: Kalshi runs them, and its CFTC filing names Pyth as a price source. What is new is joining a range market to an on-chain oracle with a manipulation cost and a weekly score.

### Market fit (25)

- **The customer, named:** Stellar lenders taking JQQQ-, SPXUX- or DTCC-style collateral. RedStone: "To be accepted by vault curators, an asset needs 24/7 pricing" ([RedStone](https://www.redstone.finance/blog/from-issuance-to-markets-pricing-rwas-on-stellar/)).
- **Blend, honestly.** Blend calls `lastprice(Asset::Stellar(token))`, which the guard answers. Blend also reverts on a missing price or one older than 24 h, and the first guard has none on weeknights. Guard v2 serves the last good price with its true timestamp. A pool's oracle is fixed at creation, so this is for new pools. **A real Blend v2 pool on testnet** (Blend's own Wasm, our own backstop because the shared testnet backstop needs about 168k BLND of LP to activate a pool) uses Guard v2 as its oracle. On a weeknight, when the v1 guard returned `None`, it lent 500 USDC on 10 wbTSLA, and a second borrower got exactly the $186 limit priced from the guard; $187 was refused (`#1205`). Weekend snapshots into the pool are scheduled for weekend 2.
- **What a lender buys** is a range, a manipulation cost and a public grade, not a higher LTV. Our backtest shows a weekend price narrows the centre (1.13% average miss against 1.44% for Friday's close) but not the tails, which were news after Sunday trading. Our lender replay over the same 318 stock-weekends ([BACKTEST.md](BACKTEST.md#lender-replay-23-dec-2026), interactive at [#/lab](https://leonardoryuta.github.io/weekend-bell/#/lab)): a one-read −10% push wrongly liquidates 4,899 healthy borrowers through a raw 24/7 price against 1,167 through the guard; a +50% push lets a borrower walk away with $123,543 per $1M from a raw price against $0 through the guard. With no attack the guard costs something: 132 wrong liquidations against 187, but 114 missed against 21, because the forecast stops at Sunday's close. A push held for an hour inside the band passes through.
- **Stellar knows what a pushable price costs.** In Feb 2026 about $10M left a Blend-based YieldBlox pool whose collateral was priced from a thin DEX market ([Bankless](https://www.bankless.com/read/news/lending-market-blend-suffers-10m-exploit)).
- **Business model:** see above.

### Code quality (20)

- 114 contract tests (`weekend_bell` 58, guard 44, lender 4, faucet 5, mock verifier 3), 57 keeper tests and 250 web tests in 47 files (23 Dec). CI runs them on every push.
- No Pyth data in the repo: tests run on synthetic messages signed in Pyth's exact format.
- LMSR in i128 fixed point with pool-favouring rounding and a solvency check after every trade. Prebuilt Wasm whose sha256 is checked by CI and the demo, and matches the code on chain.
- The live tick is idempotent: it decides from chain state and the clock, so a rerun never opens a duplicate or settles twice.
- Every admin power is listed in [SECURITY.md](SECURITY.md). `weekend_bell` has no upgrade function. The internal review ([REVIEW_CONTRACT.md](REVIEW_CONTRACT.md)) is not a third-party audit.

## How it uses Stellar

- **Pyth Pro verifier on Stellar:** for the Friday reference and the Monday open, and the guard's weekday prices.
- **SEP-40:** the full read surface on the market contract and the guard, by symbol or by token address, the form Blend asks for.
- **Soroban:** LMSR pricing, `mark_cost`, settlement, the stale-open fallback, claims, voids with refunds, the guard's caps and the demo lender.
- **Account abstraction:** OpenZeppelin smart accounts owned by a Privy key, a passkey or a test key, fees sponsored by OpenZeppelin Channels, and session keys under a spending limit. Unaudited by us, testnet only.
- **Fee bumps:** keeper transactions above the single-transaction fee cap go out as fee bumps. That path was needed during the 22 Dec testnet rent spike; fees were back to normal by 23 Dec.

## Tech

Rust and soroban-sdk 30, Stellar CLI 30.0.1, TypeScript and @stellar/stellar-sdk 17, React 19 and Vite, Privy, OpenZeppelin smart accounts and Channels, Stellar Wallets Kit, Pyth Pro (Lazer), the Hyperliquid API (practice prices), GitHub Actions, Python (backtest).

---

# Demo video script (2:30)

Record on **Mon 28 Dec after the settle**, from about 15:00 UTC, at 1080p on the live app. Use practice for every trading shot. Show live-weekend numbers only through the For developers page, stellar.expert and the scorecard, with the Pyth credit visible. The pitch deck uses the same three problems in the same order.

**Before recording**
- A practice Tesla round with at least 10 minutes of trading left.
- A terminal with a large font and the README's verify command ready.
- stellar.expert tabs: a weekend 2 settle, the guard's weekend snapshot, the capped push and the borrow on the forecast (all TODO-MON); the v3 `settle_late`; the Blend pool and its weeknight borrow.

| # | Time | Shot | Narration (voice-over) |
|---|---|---|---|
| 1 | 0:00–0:20 | Title card, then three short cards: "179 trades", "no SEP-40 stock price", "no grade". | "Stocks trade at weekends now, but thinly: the first weekend was 179 trades, and one sell order pushed a Nasdaq perp three and a half percent. Stellar lenders can't read a weekend stock price at all. And nobody checks a weekend price against Monday's open." |
| 2 | 0:20–0:50 | Practice hero. Tap **Higher**; the ticket shows "moves the forecast"; **Buy $10**; the confirmation. | "Weekend Bell makes that price with a market. This is practice, on Hyperliquid's real Tesla price. Every range is a fully paid share and the contract is always the other side, so the odds always exist. They make a forecast, and my ten test dollars just moved it, by an amount the contract prices in advance." |
| 3 | 0:50–1:15 | **For developers**: forecast, range and cost to move 1%; then the terminal running the verify command. | "The forecast is a standard Stellar price feed, SEP-40, the call Blend makes. Next to it is the likely range, and what it costs to move it one percent, straight from the contract." |
| 4 | 1:15–1:45 | stellar.expert: the guard's weekend snapshot, the capped push, the borrow on the forecast (or the Blend pool). | "Weekend Guard hands it to lenders. This weekend it served our forecast, and when we pushed the market hard, the lender's price moved three percent, no more. Beyond ten percent of Friday's close it refuses." |
| 5 | 1:45–2:15 | stellar.expert: this morning's settle calling Pyth's verifier; the scorecard with n. | "This morning at nine thirty the markets settled on Pyth's signed opening price, checked on chain. Only one message fits, so nobody picks the result. Then the grade, by a rule we fixed beforehand, with the sample size: [read the weekend 2 numbers honestly]." |
| 6 | 2:15–2:30 | "Who it's for" and the business model line; end card with the repo and the live link. | "It's for Stellar lenders taking funds like JQQQ and SPXUX, and the tokenized stocks DTCC brings next year. It's all on testnet with test money, and the README says exactly what's real." |

**Checks before upload**
- Say "testnet" and "test money" at least once, and keep it under 2:45.
- Show the Pyth credit wherever a Pyth-verified number appears, and no live-weekend prices in a trading shot.
- Every hash on screen is in `docs/TESTNET_LOG.md`.
- If weekend 2 did not settle: in shot 4 use the weekday guard transactions and the attack demo (TODO-ATTACK); in shot 5 use the weekend 1 settles and the `settle_late` proof, and say "weekend 2 did not run, because …".
