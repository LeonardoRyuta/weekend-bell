# Demo video (2:30): shot list and voice-over

Record on **Mon 28 Dec after the settle**, from about 15:00 UTC, at 1080p on the live app. The video follows the pitch deck: the same three problems, in the same order. Use practice for every trading shot. Show live-weekend numbers only on For developers, stellar.expert and the scorecard, with the Pyth credit in view.

Slots marked **[W2: …]** are filled after Monday's settle (TODO-MON). If weekend 2 did not settle, use the fallback at the end.

## Before recording

- A practice Tesla round with at least 10 minutes left.
- A terminal with a large font and the README's verify command ready.
- stellar.expert tabs:
  - a weekend 2 settle, the guard's weekend snapshot and the capped push **[W2: links]**;
  - the v3 `settle_late`;
  - the Blend pool and its borrow at the limit.
- The app's Lender lab (`#/lab`) and Try to fake it (`#/fake`) open in tabs.
- End card: `docs/brand/banner-1200x630.png`.

## Shots

| # | Time | On screen | Voice-over |
|---|---|---|---|
| 1 | 0:00–0:08 | Banner: logo, name, one line. | "This is Weekend Bell: a weekend stock price that Stellar lenders can read." |
| 2 | 0:08–0:20 | Card: **179 trades**. Then the perp chart, −3.5%. | "Stocks trade at weekends now, but thinly. The first weekend was 179 trades. One sell order pushed a Nasdaq perp down three and a half percent." |
| 3 | 0:20–0:30 | Card: **No SEP-40 stock price on Stellar**. | "Stellar lenders read prices through SEP-40. No oracle there serves a weekend stock price in that format." |
| 4 | 0:30–0:38 | Card: **Nobody grades it**. | "And nobody checks a weekend price against Monday's open." |
| 5 | 0:38–1:00 | Practice hero. Tap **Higher**, the ticket shows how far it moves the forecast, **Buy $10**, the confirmation. | "So we make the price with a market. This is practice, on Tesla's 24/7 price. Each range is a fully paid share. The contract is always the other side, so there are always odds. My ten test dollars just moved the forecast." |
| 6 | 1:00–1:15 | **For developers**: forecast, range and cost to move 1%. Then the terminal runs the verify command. | "The forecast is a SEP-40 feed: one `lastprice` call. Next to it, the likely range, and what it costs to move it one percent, straight from the contract." |
| 7 | 1:15–1:35 | **Try to fake it**: a push and the guard's capped steps. Then stellar.expert: the guard's weekend snapshot and the capped push **[W2: links]**. | "Weekend Guard hands it to lenders. It moves at most three percent per step, and never past ten percent of Friday's close. This weekend we pushed the market hard. The lender's price moved three percent." |
| 8 | 1:35–1:50 | stellar.expert: the Blend pool, then the borrow at the exact limit. | "This is a real Blend pool on testnet, running Blend's own code, with the guard as its oracle. It lent right up to its limit and refused one dollar more." |
| 9 | 1:50–2:05 | **Lender lab**: raw price against the guard, −10% push. | "We replayed 318 past stock-weekends. A one-read ten percent push wrongly liquidates 4,899 borrowers on a raw price. Through the guard, 1,167. The guard is not free: with no attack, it misses more." |
| 10 | 2:05–2:20 | stellar.expert: this morning's settle calling Pyth's verifier. Then the README scorecard with n. | "This morning the markets settled on Pyth's signed 9:30 price, checked on chain. Nobody picks the result. Then the grade, by a rule we fixed in advance: **[W2: forecast miss against Friday-close miss, per stock, with n]**." |
| 11 | 2:20–2:30 | End card: banner, repo and live link. | "It's for Stellar lenders taking tokenized stocks and funds. Everything is on testnet with test money. Try it at the link." |

## Checks before upload

- Say "testnet" and "test money" at least once. Keep it under 2:45.
- Show the Pyth credit wherever a Pyth-verified number appears. No live-weekend prices in a trading shot.
- Every hash on screen is in `docs/TESTNET_LOG.md`.
- Read the weekend 2 numbers as they are, good or bad, always with n.

## Fallback if weekend 2 did not settle

- **Shot 7:** use Try to fake it and the `demo:attack -- --closure` run in `docs/TESTNET_LOG.md` (steps $103.00, $106.09, $109.27, then refused).
- **Shot 10:** use weekend 1's settles and the v3 `settle_late`. Say "Weekend 2 did not run, because …".
