# DoraHacks submission: Stellar Hacks: Full Orbit

Deadline: Tue 29 Dec 2026, 20:00 UTC. Fill the TODO links before submitting.

---

## Title

**Weekend Bell**

## Tagline (≤ 140 characters)

> Trade where a stock opens on Monday, all weekend. Fully paid, no liquidations, settled on Pyth's signed 09:30:00.000 price on Stellar.

(134 characters)

## Links

- **Repo:** https://github.com/LeonardoRyuta/weekend-bell
- **Demo video:** TODO `<YouTube / Loom URL>`
- **Contract (testnet):** [`CB63FPWJMWA27CRFL6463L7GLXI6ABTI5LN444VS4RHDU3QOHO35CAGT`](https://stellar.expert/explorer/testnet/contract/CB63FPWJMWA27CRFL6463L7GLXI6ABTI5LN444VS4RHDU3QOHO35CAGT)
- **Settle tx with the real Pyth-signed open:** [`3ce19d67…94ab4c`](https://stellar.expert/explorer/testnet/tx/3ce19d67adda8a5c0093fd7c6e64ee5379602033e7ab80421f2d631d3894ab4c)
- **Oracle proof tx:** [`8018b904…1421e`](https://stellar.expert/explorer/testnet/tx/8018b904e7fdb592dec3936f17783952274619fe815791d4e69cd648fcf1421e)
- **Browser sandbox (synthetic oracle, `SYNTH_A/B/C`, trading until about 15 Jan 2027 23:13 UTC):** contract [`CD25AXV332BTH76O6CRBCST5TJNMB74F2S7WGAQPUCOHBO7BVYZMXU5B`](https://stellar.expert/explorer/testnet/contract/CD25AXV332BTH76O6CRBCST5TJNMB74F2S7WGAQPUCOHBO7BVYZMXU5B), mock verifier [`CDSAKIXTB56DN6THDFFKWLKKMG7KWEWTB7EDTMI6HBXGFVKO3WX6K4D4`](https://stellar.expert/explorer/testnet/contract/CDSAKIXTB56DN6THDFFKWLKKMG7KWEWTB7EDTMI6HBXGFVKO3WX6K4D4). Open the web app with `?deployment=sandbox`. Hosted URL: TODO
- **Faucet:** [`CAKVSSSXMTLII76A5T2Z42AHCG2M5XGHA3UKLFLVXAHXO7EFO4DNQJEM`](https://stellar.expert/explorer/testnet/contract/CAKVSSSXMTLII76A5T2Z42AHCG2M5XGHA3UKLFLVXAHXO7EFO4DNQJEM)
- **Live weekend 18–21 Dec (markets #2 TSLA, #3 QQQ, #4 VOO), settle txs:** TSLA `bf60afd00694e794d20ce96d3a4c0f66881e7f9c533b778692262c76938b33b8`, QQQ `9425fe45e3cc8680d93b2182ac148ec89fc68c92d55b8e8e1175ecd1166cf23d`, VOO `adbfa757ce0cda84d7640842fbe93cfeecad84df43fd0df5d687420c66e8730f` (full table in `docs/TESTNET_LOG.md`)

## Description

**The problem.** Stocks stop trading on Friday at 16:00 New York time, but news and crypto perps don't stop.
- In November 2026, Hyperliquid's stock, index, commodity and FX perps traded $123.6B, of which $69.2B was single stocks and $39.4B indexes (Hyperdash).
- Weekend perp prices are thin and can be far off. NVDA traded around $135 on Sunday and opened at $167 on Monday 23 Nov.
- Leverage on thin weekend books leads to forced selling: *"TradeXYZ faces backlash after whale triggers weekend liquidations"* (The Defiant).

**What Weekend Bell does.** For each stock, each weekend, it runs one question: *where will it open on Monday?*
- The answer is split into 11 ranges of the gap from Friday's close.
- **Fully paid.** A share pays 1 USDC if Monday's open lands in its range. No leverage, no liquidations; you can only lose what you paid.
- **Always liquid.** The contract is the market maker (an LMSR). Its funder's maximum loss is fixed and paid in up front: 460.5 USDC for a b = 100 market.
- **Draw your prediction.** Drag 11 bars to draw where you think the stock opens. The app buys exactly the ranges where your drawing is above the market, scaled to your budget, and the contract quotes it.
- **Trustless settlement.** The market settles on Pyth Pro's signed price at exactly Monday 09:30:00.000 New York time, regular session.
  - The contract verifies the signature through Pyth's verifier on Stellar.
  - It requires the exact timestamp, the 200 ms channel, the feed, the regular-session flag and at least 3 publishers.
  - On the 200 ms grid, exactly one message can match. The 09:29:59.800 tick is flagged pre-market and is rejected. So anyone can settle, and no challenge window or trusted reporter is needed.
- **Weekend mark.** The market's implied Monday open is published through `lastprice` in the SEP-40 shape. Other Stellar protocols could read it instead of Friday's stale close.

**What works today (testnet).**
- A Soroban contract with 47 tests, plus a faucet and a mock verifier. The tests include property tests for solvency and no-arbitrage, and every settlement rejection case on signed messages in Pyth's exact format.
- Full lifecycles settled on testnet through the **real** Pyth verifier, with every tx hash in the repo.
- A one-command judge demo, `npm install && npm run demo`. In about 3 minutes, with no wallet and no Stellar CLI, it deploys a fresh contract and test USDC and runs a full weekend: it creates a market, bots trade, the pre-market message is rejected, then it settles, claims and withdraws.
  - With your own free Pyth trial key, it uses real Pyth data and Pyth's real verifier.
  - Without one, it uses a clearly labelled synthetic oracle (a local test signer and invented prices).
- A React web app with Freighter, the draw-your-prediction canvas, an odds ladder, and a settlement view that links to the verified open.
- An internal security review, with every finding fixed in v2 and covered by regression tests. Remaining risks are documented.
- A backtest over 318 market-weekends. Against a trader using the Sunday perp price, the market maker averaged +$83 per market (b = $1,000) before fees, with a worst case of −$3,752 under its $4,605 cap. The sample is small, and the README lists the caveats.

**Disclosed mocks.**
- Testnet only, with test USDC.
- The default demo uses a **synthetic oracle**: invented prices signed by a local test key and checked by our mock verifier, labelled SYNTHETIC throughout. The repo contains no Pyth data, because Pyth's terms allow using it on chain but not redistributing it.
- Replay markets reuse past weekends, so their outcome is public. They are flagged on chain, labelled in the UI, and excluded from `lastprice`. The keeper's labelled "demo hindsight trade" makes sure the claim path always runs.
- The shared browser sandbox (`?deployment=sandbox`) also uses the synthetic oracle, with a mock verifier and the symbols `SYNTH_A/B/C`.
- The web app's `?mock=1` mode is synthetic and offline.
- A Pyth Pro key is only needed to fetch new messages for live weekends.

## How it uses Stellar

- **Pyth Pro verifier on Stellar.** `weekend_bell` makes a cross-contract call to Pyth's Lazer verifier (`CAYFT5JE…RU52` on testnet). Pyth's verifier checks the secp256k1 signature of Pyth's signed `leEcdsa` messages on chain, for both the Friday reference and the Monday open. The same signer is trusted on mainnet (`CACZ3GBA…3HCH`).
- **Soroban contract.** LMSR pricing in i128 fixed point, with rounding that favours the pool and an on-chain solvency check after every trade. Settlement, claims, voids with refunds at frozen odds, and the funder's withdrawal are all handled by the contract. A buy costs about 5.3M CPU instructions and a settle about 4.1M.
- **Stellar Asset Contract.** Collateral is a SAC token (test USDC), so real USDC on mainnet needs no wrapping.
- **SEP-40.** `decimals()` and `lastprice(Asset::Other(symbol))` expose the weekend mark in the standard oracle shape.
- **Freighter.** Browser signing on testnet.
- **Why here.** DTCC tokenized stocks are planned for Stellar in H1 2027. A weekend price and a weekend risk tool for those holders belong on the same chain, next to the Pyth verifier that can check a single stock price at a single millisecond.

## Tech

Rust and soroban-sdk 30 · Stellar CLI 30.0.1 · TypeScript and @stellar/stellar-sdk 17 · React 19 and Vite · Freighter · Pyth Pro (Lazer) · Python (backtest)

---

# Demo video script (about 2:45)

Record at 1080p. Use a terminal with a large font and the web app in a browser with Freighter on testnet. Keep the narration plain and keep stellar.expert visible whenever a hash is mentioned.

**Before recording**
- Run `PYTH_API_KEY=<key> npm run demo` once to warm npm and friendbot. Record the keyed (real Pyth) run; if you record a synthetic run, say so on screen.
- Open three tabs: the settled TSLA replay market in the web app, the settle tx [`3ce19d67…`](https://stellar.expert/explorer/testnet/tx/3ce19d67adda8a5c0093fd7c6e64ee5379602033e7ab80421f2d631d3894ab4c) on stellar.expert, and the Pyth verifier contract page.
- Have a Freighter testnet account with test USDC (Get test USDC → friendbot → trustline → drip) and an Open market to trade on: a live weekend market, the sandbox (`?deployment=sandbox`), or your own demo with `npm run demo -- --close 900` opened with `?deployment=demo` (the demo deploys its own faucet).

| # | Time | Shot | Narration (voice-over) |
|---|---|---|---|
| 1 | 0:00–0:15 | Title card: "Weekend Bell: trade Monday's open, all weekend." Then the Hyperdash numbers on screen: $123.6B, $69.2B stocks, $39.4B indexes. | "Stocks close on Friday, but people keep trading them all weekend through crypto perps: $123.6 billion on Hyperliquid in November alone." |
| 2 | 0:15–0:30 | The NVDA example: "~$135 Sunday → $167 Monday open". The Defiant headline. | "Those weekend prices are thin. NVDA traded near 135 on a Sunday and opened at 167 on Monday. With leverage, one whale can liquidate everyone on a quiet Sunday." |
| 3 | 0:30–0:45 | Web app, Markets page. Then a TSLA market detail: odds ladder, "Market maker can lose at most $461". | "Weekend Bell keeps the weekend view and drops the leverage. One question per stock: where will it open on Monday? Eleven ranges, fully paid shares, and the contract is always the other side, with a fixed maximum loss." |
| 4 | 0:45–1:15 | Draw your prediction: drag the bars towards +1.5% to +2.5%, set a budget of 25, show the brass "you buy" areas and the payout row. Click **Buy shares** and confirm in Freighter. A toast appears and the position panel updates. | "I think TSLA gaps up about two percent. I draw that. The app buys only the ranges where my drawing beats the market, sized to my budget, and the contract gives the exact quote. The most I can lose is what I pay. Nobody can liquidate me." |
| 5 | 1:15–1:40 | Terminal: `npm run demo` output scrolling. Highlight the oracle line ("LIVE Pyth Pro (your key) + real Pyth Lazer verifier"), the wasm sha256 check, the bots' trades, and the pre-market rejection. | "Judges can run the whole lifecycle with one command. With a free Pyth trial key, it fetches the real signed Friday and Monday messages and settles through Pyth's verifier. Without a key, it runs a labelled synthetic oracle. Watch the pre-market message from 200 milliseconds before the bell get rejected." |
| 6 | 1:40–2:05 | Terminal: the settle and claim lines, and the list of stellar.expert links. Cut to the settled market in the web app (verified open, winning range, Pyth attribution). Click "Settlement is in the contract's history on stellar.expert". | "Settlement uses one message: Pyth's signed price at exactly 9:30:00.000, regular session. Pyth's verifier on Stellar checks the signature inside our contract, so anyone can settle and nobody is trusted." |
| 7 | 2:05–2:20 | Oracle view panel, or stellar.expert showing the settle tx calling `CAYFT5JE…` `verify_update`. | "Only one message in the world fits: the exact timestamp, the 200 ms channel, the feed, the regular session. No challenge window, no oracle committee." |
| 8 | 2:20–2:35 | README backtest table, then the security table. | "We backtested 318 market-weekends: against a trader using the Sunday perp price, the market maker roughly broke even before fees, and never lost more than its cap. An internal security review found five serious issues; all are fixed in v2 with regression tests." |
| 9 | 2:35–2:45 | End card: repo URL, the contract ID, and "Testnet · test USDC · synthetic oracle without a Pyth key". | "Weekend Bell: a weekend price for tokenized stocks on Stellar, without the weekend liquidations. Everything is on testnet, and the repo explains what is real and what is mocked." |

**Checks before upload**
- The mock-mode banner must not be visible unless it is narrated as mock mode.
- Every on-screen hash must be a real one from `docs/TESTNET_LOG.md` or the recorded demo run.
- No Pyth price tables on screen. Pyth attribution must be visible wherever a Pyth-verified price is shown.
- Say "testnet" and "test USDC" at least once.
- Keep the video under 3:00.
