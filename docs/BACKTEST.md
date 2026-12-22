# Backtest

**Question.** Weekend Bell's contract is always the other side of every trade. Can it survive traders who watch weekend perp prices? And how good is a weekend price at predicting Monday's open?

This is research done before the build (17 Dec 2026). It is not a forecast of profits. Read the caveats.

## Data

- **Weekend prices:** Hyperliquid trade.xyz stock and index perps, hourly candles, from the public Hyperliquid API (`backtest/fetch.py`). The history starts on 23 May 2026.
- **Friday close and Monday open:** Yahoo Finance daily data (`backtest/y_*.json`, downloaded by `fetch.py`, not committed).
- **Markets (11):** NVDA, TSLA, AAPL, MSFT, AMZN, GOOGL, META, AVGO, AMD, Nasdaq 100, S&P 500.
- **Sample:** **318 market-weekends** over **29 weekends**, Fridays from 29 May to 11 Dec 2026. AVGO has 28 weekends, the others 29.
- **Times:**
  - The Friday perp price is the close of the 15:00–16:00 ET hourly candle.
  - The Sunday perp price is the close of the 19:00–20:00 ET candle, so Sunday 20:00 ET.
  - The gap is log(Monday open / Friday close), in %.
- **Rows:** each market-weekend's gap, Sunday signal and fitted values are in `backtest/rows.json`.

## Method

`backtest/bt.py` builds the rows and measures the signal. `backtest/bt2.py` simulates the market maker.

- **Market maker**
  - An LMSR with 11 ranges, using the same edges as the contract (−6, −4, −2.5, −1.5, −0.5, +0.5, +1.5, +2.5, +4, +6 %).
  - Budget b = **$1,000** per stock per weekend.
- **Opening odds**
  - A normal distribution with the spread of the previous 60 weekend gaps for that stock (at least 20 needed), mixed with a 1% floor per range.
  - The worst possible loss is therefore b·ln(1/0.01) = **$4,605** per market.
- **Traders**
  - **Perfect foresight** (impossible worst case): moves the odds to 99.9% on the range that actually wins.
  - **Informed trader:**
    - Believes the gap is normal, with mean β·(Sunday perp move) and the residual spread.
    - β and the spread are fitted on the *other* weekends (leave this weekend out).
    - Moves the market all the way to that belief.
  - **Informed + casual:** first, 6 casual traders with random views each move the odds 20% towards their view. Then the informed trader trades.
- **Trades are buy-only**, as the contract's `buy` works: each trader buys the ranges needed to move the odds to their target.
- **Fees** are charged on every buy, as the contract does, at 0%, 1% (the testnet setting) and 2%.
- **House P&L** = money taken in + fees − payout on the winning range.

## Results

**How good is the weekend perp price?**

| Estimate of Monday's open | Average miss vs the real open | Median miss |
|---|---|---|
| Friday close (no weekend information) | 1.44% | 0.83% |
| Sunday perp price | 1.13% | 0.67% |
| Sunday perp move scaled by β fitted on other weekends | 1.24% | 0.72% |

- The average absolute Monday gap was 1.44%.
- **Direction:** when the Sunday perp moved more than 0.5%, it had the direction right **127 of 164 times (77%)**.
- **Correlation:** the Sunday move's correlation with the gap was 0.64.
- **Size:** Monday's open moved about **1.5×** the Sunday move (regression slope 1.52; 0.93–1.62 across leave-one-out fits).
- **Big misses**
  - NVDA, weekend of 20 Nov: the Sunday move was +6.2%, and the open was +28.6% (log; about +6.4% and +33% as simple returns on Friday's close).
  - TSLA, weekend of 4 Dec: the Sunday move was +0.2%, and the open was −10.2%.

**Contract as counterparty (b = $1,000 per market, 318 markets)**

House average per market, with the share of markets the house lost in brackets:

| Trader facing the contract | Fee 0% | Fee 1% | Fee 2% | Worst market (0% → 2%) |
|---|---|---|---|---|
| Perfect foresight (impossible worst case) | −$1,827 (100%) | −$1,750 (100%) | −$1,673 (100%) | −$4,604 → −$4,446 |
| Informed (Sunday perp, scaled on other weekends) | **+$83** (33%) | **+$127** (32%) | **+$170** (31%) | −$3,752 → −$3,529 |
| Informed + 6 casual traders | +$270 (29%) | +$350 (26%) | +$429 (25%) | −$3,797 → −$3,509 |

What this says:
- The loss cap holds. Even a trader who knows the outcome every single weekend never takes more than the $4,605 deposit.
- Against a trader using the best public weekend signal we tested, the market maker made a small average gain, which the fee widens (+$127 per market at the 1% fee the testnet markets use). It still lost in about a third of markets.
- The casual flow helped, but that flow is made up (see caveats).

**Reproducing**
- The table comes from the committed `rows.json`: run `cd backtest && python bt2.py` (prints the 0/1/2% fee rows).
- The raw third-party price downloads (`y_*.json` from Yahoo, `hl_*.json` from Hyperliquid) are **not committed**. Regenerate them with `python fetch.py`, then run `python bt.py` to rebuild `rows.json`.
- Hyperliquid's API serves a limited window of hourly candles, so a fresh fetch may no longer reach back to May 2026.

## Fee model (fixed 21 Dec 2026)

An earlier version of `bt2.py` built the informed and perfect traders' target state directly as `q = b·ln(belief)`, whose cost function is always 0, so their trade cost and fees came out as zero. Trades are now buy-only moves to the target prices, as the contract's `buy` works. The pre-fee house P&L did not change (+$83, +$270, −$1,827); the fee rows are new and real.

## Caveats

- **Small sample.** Only 29 weekends, and the November weekends (with the NVDA +28.6% open) dominate the results.
- **One snapshot.** The informed trader trades once at Sunday 20:00 ET, with no Sunday-night updates. On chain, trading closes at Sunday 18:00 ET, so the real signal available would be older.
- **Invented casual flow.** The casual traders are random and made up.
- **Overlapping history.** Opening odds use 60 weekends of Yahoo history, which overlap the test period for later weekends.
- **Different settlement price.** The Yahoo open is used as the settlement price. On chain we settle on Pyth's 09:30:00.000 price, which can differ slightly from the official open (see ORACLE.md).
- **Not the deployed setup.** The stocks in the backtest are not all available on our Pyth trial key, which has TSLA, QQQ and VOO. The testnet markets use b = 100, not 1,000.
