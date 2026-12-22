# DoraHacks submission: Stellar Hacks: Full Orbit

Deadline: Tue 29 Dec 2026, 20:00 UTC. The only open item is the video link.

## Title

**Weekend Bell**

## Tagline (≤ 140 characters)

> The weekend price for US stocks on Stellar: a fully paid market forecasts Monday's open, serves it as SEP-40, and settles on Pyth.

(130 characters)

## Links

- **Repo:** https://github.com/LeonardoRyuta/weekend-bell
- **Live app:** https://leonardoryuta.github.io/weekend-bell/ (lands on the practice rounds; the Practice / Live switch in the header goes to real prices)
- **Demo video:** TODO `<YouTube / Loom URL>`
- **Contract v3 (testnet):** [`CBY7KWF4AZPOCT2GSEPBWLUMMNUFTRMHEN2DLEFTCWEIOZ6XQRK2SZ6D`](https://stellar.expert/explorer/testnet/contract/CBY7KWF4AZPOCT2GSEPBWLUMMNUFTRMHEN2DLEFTCWEIOZ6XQRK2SZ6D)
- **Real-Pyth settle (v3):** [`5e8b861d…`](https://stellar.expert/explorer/testnet/tx/5e8b861d58caeea7088433514319c9e090267961cbff2cd809b47e621bd3ac60); **stale-open `settle_late`:** [`927d82f6…`](https://stellar.expert/explorer/testnet/tx/927d82f6f7b56381273c11433b7fa1113a5a69b587494bbc63584386bdd9ba37)
- **Live weekend 1 settles (18 to 21 Dec):** [TSLA](https://stellar.expert/explorer/testnet/tx/bf60afd00694e794d20ce96d3a4c0f66881e7f9c533b778692262c76938b33b8), [QQQ](https://stellar.expert/explorer/testnet/tx/9425fe45e3cc8680d93b2182ac148ec89fc68c92d55b8e8e1175ecd1166cf23d), [VOO](https://stellar.expert/explorer/testnet/tx/adbfa757ce0cda84d7640842fbe93cfeecad84df43fd0df5d687420c66e8730f)
- **Weekend Guard:** [`CBHKP3SA…VHRBT`](https://stellar.expert/explorer/testnet/contract/CBHKP3SA52PUZVMQOWURMHXOS6VB4XXLMGVF4QXXRS7PFUYJZZTVHRBT), mark oracle set to v3 [`5de98e10…`](https://stellar.expert/explorer/testnet/tx/5de98e1041371b4bc5772069127aa5acd552cec60fab805810cba0c9f0ba6500), lender borrow [`dda81b52…`](https://stellar.expert/explorer/testnet/tx/dda81b52e4faac5f3e32e2fc6025840b7968ec33fd0450a56267a6bac3d5c1ca)
- **Every transaction:** [`docs/TESTNET_LOG.md`](TESTNET_LOG.md)

## Short description (DoraHacks)

US stocks stop trading on Friday at 16:00 New York time and reopen on Monday at 09:30: about 65.5 hours with no price, while news keeps coming and tokenized stocks trade 24/7. A lender or vault holding them at the weekend can freeze Friday's close or read a thin on-chain market that one trade can push. Weekend Bell gives them a weekend price.

Each stock gets one market per weekend on where Monday opens, split into price ranges. Shares are fully paid (a share pays $1 if Monday opens in its range) and the contract quotes every trade with an LMSR market maker whose worst-case loss is paid in up front. The odds imply an expected Monday open, the **weekend mark**. The contract publishes it after every trade as a standard SEP-40 feed (`lastprice`, `price`, `prices`, by symbol or token address). **Weekend Guard** reads it at weekends, caps each step at 3% and refuses it outside ±10% of Friday's close, and a demo lender values collateral through the guard.

Every Monday the mark meets reality. The contract settles on Pyth Pro's signed price at exactly 09:30:00.000, regular session, verified on chain by Pyth's verifier: only one message fits, so anyone can settle and nobody chooses the result. If that message provably carries Friday's price forward (we found 8 such VOO opens in real Pyth data), the contract accepts only the one fresh message at 09:35:00.000.

Try it in 2 minutes at the live link: practice rounds on made-up prices last 60 minutes and a new one starts every 30. Sign in with Google or email (Privy), a passkey, a test wallet or any Stellar wallet; the first three get an OpenZeppelin smart account and need no XLM. Buy a range and watch the expected open, the feed, move. Everything runs on testnet with test USDC; mocks are listed in the README.

## Answers by judging criterion

### Working product (30)

- **Judges can run all of it.** `npm ci && npm run demo:synthetic` deploys a fresh contract on testnet, trades, shows three rejected settle attempts, settles, claims and prints a stellar.expert link for every transaction, with no wallet, no Stellar CLI and no Pyth key (about 2.5 min). With a Pyth Pro key, `npm run demo` does the same on real signed messages and Pyth's real verifier.
- **The hosted app always has an open market.** A self-relaying GitHub Actions job opens and settles practice rounds every 30 minutes, so the full cycle (trade, mark moves, bell, settle, collect) can be seen at any hour.
- **Real Pyth on chain.** v3 settled a fresh open with `settle` and a stale open with `settle_late`, both on Pyth's real verifier; live weekend 1 settled TSLA, QQQ and VOO on their 09:30:00.000 messages. Links above, full list in [TESTNET_LOG.md](TESTNET_LOG.md).
- **The consumer side is deployed.** Weekend Guard and the demo lender are on testnet with a real Pyth refresh, a `lastprice` read and a borrow. Those ran on a weekday, so they used the guard's Pyth path; the weekend `refresh_mark` path is covered by tests and has its first live run from Fri 25 Dec 20:00 UTC.
- **Honest limits.** Live weekend 1 had no outside traders, so its mark was the opening prior; weekend 2 adds labelled bots. The README's "What's real vs mocked" table lists every mock.

### Innovation (25)

- **The market's product is a price, not a payout.** A typical prediction market ends when winners are paid. Here the running forecast of Monday's open is the output: a SEP-40 feed that any Soroban contract reads with the same call it uses for any other Stellar oracle.
- **Settlement needs no vote and no written fallback.** Many prediction markets resolve by token-holder vote or by written rules with a manual fallback. Weekend Bell resolves on one signed Pyth message picked by exact timestamp on Pyth's 200 ms grid, plus channel, feed, session, publisher count and freshness, all checked on chain. No challenge window, no trusted reporter.
- **A provable stale-open rule.** Pyth equity feeds carry the last price forward while the market is closed. We measured it in real data (8 VOO opens whose `feedUpdateTimestamp` was 65.5 to 89.5 hours old; all fresh by +300 s) and built the rule from it: `settle` refuses a stale open (#19), and `settle_late` accepts only the 09:35:00.000 message. The settler never gets a choice between prices.
- **Manipulation has a price and a ceiling.** `mark_cost` returns the cheapest single trade that moves the mark by a given amount (+1% costs about 15.6 test USDC at b = 100, linear in `b`); the guard bounds what any push can do to a lender (a 100x push lets an attacker borrow at most what +10% allows, then the pool refuses).

### Market fit (25)

- **Lenders need a weekend price.** Chainlink calls off-hours pricing a "DeFi solvency risk" for tokenized-stock collateral ([Chainlink 24/7](https://chain.link/blog/introducing-chainlink-24-7)). In Feb 2026 about $10M left a Blend-based pool through an oracle that read a thin market ([Bankless](https://www.bankless.com/read/news/lending-market-blend-suffers-10m-exploit)). Weekend Guard is built to sit in front of exactly that kind of pool.
- **Stocks are coming to Stellar.** DTCC and SDF plan DTC-tokenized stocks, ETFs and Treasuries on Stellar in H1 2027 ([DTCC](https://www.dtcc.com/news/2026/may/27/tokenization-service-to-connect-with-stellar-public-blockchain-as-dtc-advances-multi-chain-strategy)). Their lenders need a weekend price next to Pyth's weekday one, and Pyth Pro's verifier is already live on Stellar.
- **There is weekend demand to make the mark.** Robinhood: *"Our biggest nights are Sunday nights"* ([Yahoo Finance](https://finance.yahoo.com/news/age-trump-sunday-night-monday-174442337.html)). Binance bStocks traded $2B in one weekend, yet weekends are about 5% of tokenized-stock volume and Kraken keeps 10 of 141 xStocks open at weekends because liquidity gets thin ([DefiLlama](https://defillama.com/research/spotlight/bstocks-after-hours-who-is-capturing-liquidity-when-markets-close)). A fully paid market with an always-on counterparty works where an order book goes thin.
- **Weekend prices carry information.** On moves over 100 bps, weekend perp prices called Monday's direction 94.9% of the time ([Blockworks](https://app.blockworks.com/report/weekend-trading-evidence-of-price-discovery-in-hyperliquid-s-weekend-markets)). Our backtest over 318 market-weekends ([BACKTEST.md](BACKTEST.md)) agrees: the Sunday perp price missed Monday's open by 1.13% on average against 1.44% for Friday's close. Against a trader using that signal, with a 1% fee, the market maker averaged +$127 per market (b = $1,000), lost in 32% of markets, and never lost beyond its $4,605 cap.

### Code quality (20)

- 101 contract tests (`weekend_bell` 58 with property, settlement, stale-open, SEP-40 and budget tests; guard 31; lender 4; faucet 5; mock verifier 3), 19 keeper tests, 162 web tests; CI on every push.
- The repo carries no Pyth data: tests run on synthetic messages signed in Pyth's exact format, and also settle every real archived open when the private archive is present.
- LMSR in i128 fixed point with pool-favouring rounding and a solvency assert after every trade; prebuilt Wasm with sha256 checked by CI and the demo.
- An internal security review with fixes and regression tests ([REVIEW_CONTRACT.md](REVIEW_CONTRACT.md)); not a third-party audit.

## How it uses Stellar

- **Pyth Pro verifier on Stellar.** `weekend_bell` calls Pyth's Lazer verifier (`CAYFT5JE…MRU52` on testnet) for both the Friday reference and the Monday open, and Weekend Guard calls it for weekday prices. The same signer is trusted on mainnet.
- **SEP-40.** Full read surface (`lastprice`, `price`, `prices`, `assets`, `decimals`, `resolution`) on both the market contract and the guard, by symbol or by token address, as Blend asks for it.
- **Soroban.** LMSR pricing, settlement, stale-open fallback, claims, voids with refunds at frozen odds, funder withdrawals, the guard's routing and caps, the demo lender.
- **Stellar Asset Contracts.** Test USDC as collateral; wbTSLA/wbQQQ/wbVOO test stocks for the lender.
- **Account abstraction.** OpenZeppelin smart accounts (C-addresses) owned by a Privy (Google/email) key, a passkey (WebAuthn verifier) or a test key; fees sponsored by OpenZeppelin Channels; Quick trades session keys with an OpenZeppelin spending-limit policy (100 test dollars, expires at the Monday bell). Unaudited by us, testnet only.
- **Wallets.** Stellar Wallets Kit (Varial, formerly Freighter, xBull, Lobstr, Albedo, Rabet, Hana) for classic accounts.

## Tech

Rust and soroban-sdk 30, Stellar CLI 30.0.1, TypeScript and @stellar/stellar-sdk 17, React 19 and Vite, Privy, OpenZeppelin smart accounts and Channels, Stellar Wallets Kit, Pyth Pro (Lazer), GitHub Actions (CI, Pages, the self-relaying sandbox runner), Python (backtest)

---

# Demo video script (about 2:45)

Record at 1080p in a browser on the live app. Keep the narration plain and keep stellar.expert visible whenever a hash is mentioned. Use the **practice rounds** (or `?mock=1`) for every trading shot (synthetic prices); show real-Pyth markets only through stellar.expert pages and the Leaderboard, with the Pyth credit visible.

**Before recording**
- Open a practice market with at least 15 minutes left to trade, and note which practice stock it is.
- A terminal with a large font and the `lastprice` command from the README ready for that stock (`SYNTH_A`, `SYNTH_B` or `SYNTH_C`).
- stellar.expert tabs: the v3 real-Pyth settle, the `settle_late` tx, the guard's mark-oracle tx and the lender borrow.

| # | Time | Shot | Narration (voice-over) |
|---|---|---|---|
| 1 | 0:00–0:15 | Home page, the **Weekend marks** strip: each stock's expected Monday open next to Friday's close. | "This is a weekend price for stocks. US markets close Friday at four and reopen Monday at nine thirty: sixty-five hours with no price, while tokenized stocks keep trading." |
| 2 | 0:15–0:30 | Stay on home; slow scroll over the market cards. | "Lenders holding those stocks either freeze Friday's close or read a thin market one trade can push. Weekend Bell makes the price with a fully paid market on where Monday opens." |
| 3 | 0:30–1:00 | Open the practice market. Point at **Expected open**. Sign in with the test wallet (fees covered), pick **Up**, buy $10. The expected open moves. | "Every range is a fully paid share, and the contract is always the other side, with its worst-case loss paid in up front. The odds imply an expected open: that's the weekend mark. I buy, and the mark moves." |
| 4 | 1:00–1:20 | The market page panel **This price feeds other apps**, then the terminal: `stellar contract invoke … lastprice`, showing the same number. | "The contract publishes that number as a standard SEP-40 feed. Any Stellar contract reads it with lastprice, the same call it makes to any oracle. Here it is, straight from testnet." |
| 5 | 1:20–1:50 | Weekend Guard README rules table, then stellar.expert: the mark-oracle tx and the lender borrow. | "Weekend Guard is the consumer: Pyth on weekdays, the weekend mark at weekends, capped at three percent a step and refused outside ten percent of Friday's close. A demo lender borrows through it. In our tests a hundred-times push on the mark gets an attacker no more than the band allows." |
| 6 | 1:50–2:25 | A settled practice market with the **Verified on-chain** badge; then stellar.expert: the v3 settle tx calling Pyth's verifier, then the `settle_late` tx. | "On Monday the mark meets reality. The contract settles on Pyth's signed price at exactly nine thirty, checked on chain by Pyth's verifier. Only one message fits, so anyone can settle. When Pyth's open still carries Friday's price, as it did on eight real VOO weekends, the contract takes only the fresh price at nine thirty-five." |
| 7 | 2:25–2:45 | Leaderboard (Pyth credit visible), then the README "What's real vs mocked" table. End card: repo URL and live link. | "Each weekend the mark is scored against the real open. Weekend one had no outside traders, so its mark was our prior; weekend two adds labelled bots. It's all on testnet with test USDC, and the README says what is real and what is mocked." |

**Checks before upload**
- No real Pyth prices in a trading shot; practice markets show the synthetic label.
- Pyth credit visible wherever a Pyth-verified number is shown.
- Every on-screen hash is in `docs/TESTNET_LOG.md`.
- Say "testnet" and "test USDC" at least once. Keep it under 3:00.
- If the Weekend marks strip, the "This price feeds other apps" panel or the Verified on-chain badge is not on the live site yet, use the market page's expected open and the settled market's result panel instead.
