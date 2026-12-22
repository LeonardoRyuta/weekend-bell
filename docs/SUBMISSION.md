# DoraHacks submission: Stellar Hacks: Full Orbit

Deadline: Tue 29 Dec 2026, 20:00 UTC. The only open item is the video link.

## Title

**Weekend Bell**

## Tagline (≤ 140 characters)

> Bet on where a stock opens on Monday, all weekend. No leverage, no liquidations, settled by Pyth on Stellar.

(107 characters)

## Links

- **Repo:** https://github.com/LeonardoRyuta/weekend-bell
- **Live app:** https://leonardoryuta.github.io/weekend-bell/ (lands on the practice rounds; switch to "Real prices" under the header)
- **Demo video:** TODO `<YouTube / Loom URL>`
- **Contract v3 (testnet):** [`CBY7KWF4AZPOCT2GSEPBWLUMMNUFTRMHEN2DLEFTCWEIOZ6XQRK2SZ6D`](https://stellar.expert/explorer/testnet/contract/CBY7KWF4AZPOCT2GSEPBWLUMMNUFTRMHEN2DLEFTCWEIOZ6XQRK2SZ6D)
- **Real-Pyth settle (v3):** [`5e8b861d…`](https://stellar.expert/explorer/testnet/tx/5e8b861d58caeea7088433514319c9e090267961cbff2cd809b47e621bd3ac60); **stale-open `settle_late`:** [`927d82f6…`](https://stellar.expert/explorer/testnet/tx/927d82f6f7b56381273c11433b7fa1113a5a69b587494bbc63584386bdd9ba37)
- **Live weekend 1 settles (18 to 21 Dec):** [TSLA](https://stellar.expert/explorer/testnet/tx/bf60afd00694e794d20ce96d3a4c0f66881e7f9c533b778692262c76938b33b8), [QQQ](https://stellar.expert/explorer/testnet/tx/9425fe45e3cc8680d93b2182ac148ec89fc68c92d55b8e8e1175ecd1166cf23d), [VOO](https://stellar.expert/explorer/testnet/tx/adbfa757ce0cda84d7640842fbe93cfeecad84df43fd0df5d687420c66e8730f)
- **Weekend Guard:** [`CBHKP3SA…VHRBT`](https://stellar.expert/explorer/testnet/contract/CBHKP3SA52PUZVMQOWURMHXOS6VB4XXLMGVF4QXXRS7PFUYJZZTVHRBT), lender borrow [`dda81b52…`](https://stellar.expert/explorer/testnet/tx/dda81b52e4faac5f3e32e2fc6025840b7968ec33fd0450a56267a6bac3d5c1ca)
- **Every transaction:** [`docs/TESTNET_LOG.md`](TESTNET_LOG.md)

## Short description (DoraHacks)

Stocks close Friday at 16:00 New York time and reopen Monday at 09:30, but the news and the trading demand don't stop. Weekend Bell lets anyone trade where a stock will open on Monday, all weekend, on Stellar: pick a price range, pay up front, and a share pays $1 if Monday's open lands in it. No leverage, no liquidations, and the contract itself is always the counterparty (an LMSR market maker with a fixed, prepaid worst-case loss).

Settlement is trustless. The contract verifies Pyth Pro's signed price at exactly Monday 09:30:00.000, regular session, through Pyth's verifier on Stellar. Only one message in the world fits, so anyone can settle. If that price is provably stale (Pyth carried Friday's price forward), the contract accepts only the one fresh message at 09:35:00.000; the settler never picks a price.

The market's forecast of Monday's open is published as a standard SEP-40 price feed. Weekend Guard turns it into a guarded weekend price (move cap, band around Friday's close, Pyth on weekdays) that a lending pool can read; a demo lender borrows against a test stock through it.

Try it in 2 minutes at the live link: practice rounds on made-up prices last 60 minutes and a new one starts every 30, so one is always open. Sign in with Google or email (Privy), a passkey, a test wallet or any Stellar wallet. The first three get an OpenZeppelin smart account and need no XLM: OpenZeppelin Channels pays the fees, and an optional Quick trades session key can buy without prompts up to 100 test dollars. Everything runs on testnet with test USDC; mocks are listed in the README.

## How it uses Stellar

- **Pyth Pro verifier on Stellar.** `weekend_bell` calls Pyth's Lazer verifier (`CAYFT5JE…MRU52` on testnet) for both the Friday reference and the Monday open. The same signer is trusted on mainnet.
- **Soroban.** LMSR pricing in i128 fixed point with pool-favouring rounding and a solvency assert after every trade; settlement, stale-open fallback, claims, voids with refunds at frozen odds, funder withdrawals. 58 contract tests plus 31 for the guard.
- **SEP-40.** Full read surface (`lastprice`, `price`, `prices`, `assets`, `decimals`, …) by symbol or by token address, as Blend asks for it.
- **Stellar Asset Contracts.** Test USDC as collateral; wbTSLA/wbQQQ/wbVOO test stocks for the lender.
- **Account abstraction.** OpenZeppelin smart accounts (C-addresses) owned by a Privy (Google/email) key, a passkey (WebAuthn verifier) or a test key; fees sponsored by OpenZeppelin Channels; Quick trades session keys with an OpenZeppelin spending-limit policy (100 test dollars, expires at the Monday bell). Unaudited by us, testnet only.
- **Wallets.** Stellar Wallets Kit (Varial, formerly Freighter, xBull, Lobstr, Albedo, Rabet, Hana) for classic accounts.
- **Why here.** DTCC plans tokenized stocks on Stellar for 2027; those holders and the lenders who accept them need a weekend price, next to a verifier that can check one stock price at one millisecond.

## Tech

Rust and soroban-sdk 30, Stellar CLI 30.0.1, TypeScript and @stellar/stellar-sdk 17, React 19 and Vite, Privy, OpenZeppelin smart accounts and Channels, Stellar Wallets Kit, Pyth Pro (Lazer), GitHub Actions (CI, Pages, the self-relaying sandbox runner), Python (backtest)

---

# Demo video script (about 2:45)

Record at 1080p in a browser on the live app. Keep the narration plain and keep stellar.expert visible whenever a hash is mentioned. Use the **practice rounds** (or `?mock=1`) for every trading shot (synthetic prices); show real-Pyth markets only through stellar.expert pages and the Scoreboard, with the Pyth credit visible.

**Before recording**
- Open a practice market with at least 15 minutes left to trade.
- Have the stellar.expert pages ready: the v3 real-Pyth settle, the `settle_late` tx, the Weekend Guard lender borrow.
- Optionally run `npm run demo:synthetic` in a terminal with a large font.

| # | Time | Shot | Narration (voice-over) |
|---|---|---|---|
| 1 | 0:00–0:15 | Title card, then the hosted home page (practice hero and countdown). | "Stocks stop trading on Friday at four. People don't stop wanting to trade them: Robinhood says its biggest nights are Sunday nights." |
| 2 | 0:15–0:30 | Markets list; point at the "Where the market thinks it opens" sparkline and the weekend mark column. | "Weekend Bell asks one question per stock per weekend: where will it open on Monday? Each answer range is a fully paid share. No leverage, nobody gets liquidated." |
| 3 | 0:30–1:00 | Open a practice market. Click **Higher than start**, then a single range. The ticket updates: "If it opens between … you receive …". | "I pick a range. The ticket tells me in one sentence what I pay and what I get back. The contract is always the other side, and its worst-case loss is paid in up front." |
| 4 | 1:00–1:20 | **Sign in to buy**, then **Use a passkey** (or **Try it with a test wallet**); one-click setup (smart account, test USDC); buy confirmed, the bet shows under My bets. | "No extension and no crypto needed: a passkey, Google sign-in through Privy, or a test wallet. The fees are covered. Setup and the buy are on Stellar testnet in seconds." |
| 5 | 1:20–1:40 | A settled practice market: winning range and **Collect**. | "A new practice round starts every thirty minutes, so you can watch the whole cycle: the bell, the winning range, the claim." |
| 6 | 1:40–2:05 | stellar.expert: the v3 settle tx calling Pyth's verifier, then the `settle_late` tx. | "Live markets settle on Pyth's signed price at exactly 9:30:00.000, checked on chain by Pyth's verifier. If that price is stale, the contract accepts only the one fresh price at 9:35. Nobody gets to choose." |
| 7 | 2:05–2:25 | Market page weekend-mark panel, then the Weekend Guard README diagram and the lender borrow tx. | "The market's forecast is a standard SEP-40 price feed. Weekend Guard caps how fast it moves and refuses it when it strays too far, so a lending pool can use it at weekends." |
| 8 | 2:25–2:45 | Scoreboard (Pyth credit visible), then the README "What's real vs mocked" table. End card: repo URL and live link. | "Each weekend is scored against the real open. Weekend one had no outside traders, so its mark was just our prior; weekend two adds labelled bots. Everything is on testnet, and the README says what is real and what is mocked." |

**Checks before upload**
- No real Pyth prices in a trading shot; practice markets show the synthetic label.
- Pyth credit visible wherever a Pyth-verified number is shown.
- Every on-screen hash is in `docs/TESTNET_LOG.md`.
- Say "testnet" and "test USDC" at least once. Keep it under 3:00.
