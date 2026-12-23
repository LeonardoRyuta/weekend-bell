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
- **Rows:** each market-weekend's gap, Sunday signal and fitted values are in `backtest/rows.json`; the lender replay's path extremes are in `backtest/paths.json` (derived, no prices).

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

## Lender replay (23 Dec 2026)

> **Read this first.** The replay tests **Weekend Guard's rules on a perp stand-in**, not a real Weekend Bell market. We have no forecast history for these weekends, so the guard's input is the Hyperliquid perp until Sunday 18:00 ET, then frozen. It shows what the guard's caps do to a weekend price. It does not show that the market's forecast is better than the perp (it is not: see the average misses below). What the market adds is a price that lives on Stellar in SEP-40 form, a range, the capital it takes to move it, and a Monday grade.

**Question.** A lender holds tokenized stocks as collateral over the weekend. Which weekend price should it use, and what does each choice cost? `backtest/replay.py` replays the same 318 stock-weekends.

**The lender**
- Borrow limit 75% of the collateral value, liquidation at 85%, liquidation bonus 5%. A liquidation repays the whole debt (simplified).
- 70 borrowers per stock-weekend, with Friday-close LTVs spread evenly from 50% to 84.5%, and $1M lent in total. That is 22,260 borrower-weekends.
- It liquidates as soon as the price it reads puts a borrower over 85%.

**Four weekend prices**
1. **Frozen:** Friday's close all weekend.
2. **Raw perp:** the Hyperliquid perp, read every hour from Friday 16:00 to Monday 09:00 ET.
3. **Guard:** Weekend Guard with its testnet settings: at most 3% per update, updates at least 5 minutes apart, and a ±10% band around Friday's close with `Refuse`.
   - **Assumption:** we have no forecast history for these weekends, so the forecast is approximated by the perp until the market stops trading on Sunday at 18:00 ET. It is then frozen until the open.
   - `guard_to_open` uses the same rules on a forecast that keeps trading until the open. It separates the effect of the guard's rules from the effect of the Sunday close.
4. **Truth:** the real Monday open (Yahoo). This is the yardstick.

**Definitions**
- A **wrong liquidation** is a borrower liquidated over the weekend whom the Monday open shows was healthy. Its cost is the 5% bonus, paid by that borrower.
- A **missed liquidation** is a borrower who was never flagged over the weekend but was over 85% at the open.

**Results on real weekends**

| Weekend price | Wrong liquidations | Caught before the open | Missed | Borrower cost of wrong liquidations, per $1M lent | Debt over the threshold at the open, unflagged, per $1M |
|---|---|---|---|---|---|
| Frozen Friday close | 0 | 0 | **191** | $0 | **$8,580** |
| Raw perp | **187** | 170 | 21 | **$420** | $943 |
| Weekend Guard rules on a perp stand-in (stops Sunday 18:00 ET) | 132 | 77 | 114 | $297 | $5,121 |
| Same rules, stand-in trading until the open | 187 | 170 | 21 | $420 | $943 |
| Monday open (truth) | 0 | 191 | 0 | $0 | $0 |

- **No policy produced bad debt.** No real weekend moved far enough to push an 84.5% borrower under water.
- **The frozen close is blind.** All 191 positions that were unhealthy at the open went unflagged all weekend.
- **The raw perp catches most of them, but over-liquidates.** 187 of its 357 weekend liquidations (52%) hit borrowers whom the open showed were healthy. Its worst weekend cost borrowers $6,429 per $1M.
- **The guard's rules cost nothing on real weekends.** With a forecast that trades until the open, it matches the raw perp exactly.
  - The largest one-hour perp move was 17.6%, while the cap allows 43% an hour.
  - No path left ±10% before Sunday's close.
- **Where the guard does worse:** the market closes on Sunday at 18:00 ET, so the guard misses news that arrives later. It caught 77 positions before the open, against 170 for the perp. TSLA on 4 Dec is an example: the perp was down 9.5% by Monday morning, while the forecast had closed at +0.7%.
- **Average miss against the open:** frozen 1.44%, guard (at Sunday 18:00) 1.27%, perp (at Monday 09:00) 0.39%.

**A push on Sunday 14:00 ET, on top of the real path**

The push is applied to the price source, like the XYZ100 perp's −3.5% push. It is synthetic, applied to every one of the 318 weekends. There are two kinds:
- a **flash** push lasts one read, shorter than the guard's 5-minute update interval;
- a **sustained** push is held for an hour.

| Push down | Raw perp: wrong liquidations (cost per $1M) | Guard, flash | Guard, sustained 1 h |
|---|---|---|---|
| −3.5% | 1,425 ($3,201) | 1,167 ($2,621) | 1,421 ($3,192) |
| −10% | 4,899 ($11,004) | 1,167 ($2,621) | 4,629 ($10,398) |
| −20% | 10,322 ($23,185) | 1,167 ($2,621) | 4,271 ($9,593) |
| −50% | 22,069 ($49,571) | 1,167 ($2,621) | 4,271 ($9,593) |

Then the opposite attack: push the price up, borrow 75% against $1M of collateral, and walk away. The lender's loss is the debt minus the collateral's value at the Monday open.

| Push up | Raw price: average loss per $1M (weekends with a loss) | Guard: largest borrow, loss |
|---|---|---|
| +20% | $19 (1 of 318) | $825k, $0 |
| +50% | $123,543 (317 of 318) | $825k, $0 |
| +100% | $499,317 (318 of 318) | $825k, $0 |
| 100× (YieldBlox-style) | $74.2M (318 of 318) | $825k, $0 |

What this says:
- A one-read push of **any size** moves the guard by one 3% step. At −3.5% the guard has 18% fewer wrong liquidations than the raw perp; at −10%, 4.2× fewer; at −50%, 19× fewer.
- **Where the guard does not help:** a push held for an hour within the band passes through the guard. At −3.5% for an hour it does as much damage as on the raw perp. The guard bounds how fast and how far the price moves, not a sustained push inside the band, so a sustained push costs the attacker a trade every 5 minutes.
- A push beyond the band stops at about −9% (three steps), and then the guard refuses. While it refuses, liquidations are paused too. On a real crash of more than 10%, `Refuse` would also delay correct liquidations; that never happened in this sample.
- A borrower can never take out more than 82.5% of Friday's value (75% × 110%), whatever the size of the push. That covered the real Monday open on all 318 weekends.
- With the live ranges, the forecast itself cannot move more than about ±7% from Friday's close (the outer ranges' midpoints). So on a live Weekend Bell market the ±10% band never binds, and the "+20%" and larger rows apply only to a raw perp or another price with no ceiling. The attack demo below uses wider outer ranges (edges at ±20%) on purpose, so the band can be shown.
- A **flash push** in the replay lasts one read. On chain the cheapest flash push is buy, `refresh_mark`, sell in one transaction, which costs only the fees (about $3.34 per 3% step at b = 300). Since 23 Dec the live Guard v2 runs v2.1, which stores the forecast's 5-minute time-weighted average, so a one-transaction push never reaches it ([testnet proof](https://stellar.expert/explorer/testnet/tx/75016f52687be074703e916a828378c96159fdd731e019cb333d1a937a4514df): v2 stored $103.00, v2.1 $100.00). The replay's one-read push now stands for Guard v1, or for a push held for one 5-minute read.

**The same attack on testnet:** `npm run demo:attack` deploys a fresh forecast market, Weekend Guard and two lenders (one reading the raw forecast, one reading the guard), pushes the forecast +20% and prints every transaction. The guard's capped steps and band refusal show only between Friday 00:00 and Monday 23:59 UTC, the widest weekend window the guard allows. On other days the guard refuses the weekend price outright. `npm run demo:attack -- --closure` shows the steps on any day: it deploys Weekend Guard v2 with the live weekend window plus a 2-hour market closure set to now, the same `set_closures` call the live v2 guard uses for Christmas and New Year, and 60 s between updates (`--interval`; the live guard uses 300 s). The contract is the committed v2 build, with no test-only override. A run on Wed 23 Dec matched the replay's rule: [$103.00](https://stellar.expert/explorer/testnet/tx/403deab829e28aa0fad873f50b927b3a29105f697e8566f3915e1705b4adc47d), $106.09, $109.27, then [refused at $112.55](https://stellar.expert/explorer/testnet/tx/79acec84302b9a37620abb675b3f42de3d639a614775c8ba00cf716785665b8c). The guarded lender lent 772.50, 23.18 and 23.87 USDC, [819.55 in all](https://stellar.expert/explorer/testnet/tx/44751351544cd6c5c561eac206bfda37e278ce66b75cc270d835937f2ebc6eb3), against the raw lender's 900. A second run at the live 300 s spacing gave the same steps ([log](TESTNET_LOG.md)).

**Reproducing**
- From committed data: `cd backtest && python replay.py`. It prints the tables and writes `replay.json`, which holds aggregates only.
- `paths.json` holds the per-weekend path extremes that the replay needs. These are derived values: log-% moves from the Friday perp price, with no prices.
- Rebuild it from the raw downloads (`python fetch.py`, not committed) with `python replay.py --build`.
- **Caveats:**
  - Hourly candles hide moves within the hour.
  - The guard's forecast is the perp, not a real Weekend Bell market.
  - The borrower spread and the liquidation rules are a simple model, not Blend's.

## What a lender gains (23 Dec 2026)

> Same caveat: the "Weekend Guard" row is the guard's rules applied to a perp stand-in, not a real Weekend Bell market.

**Question.** A Stellar pool taking JQQQ- or SPXUX-style collateral can do one of five things at weekends today. What does each cost, per $1M lent per stock-weekend? Same 318 stock-weekends and same lender as above, but with 700 borrowers 0.05% apart, so a haircut can be tuned smoothly. `python replay.py` prints this table and writes it to `replay.json` (`lender_gains`).

| Weekend strategy | Loan limit open | Bad debt | At-risk debt left unflagged at the open | Wrongful liquidations (borrower cost) | Largest $0-loss loan limit if pushed +50% |
|---|---|---|---|---|---|
| 1. Freeze Friday's close | 75% | $0 | $10,615 | $0 | 90.3% (it can't be pushed) |
| 2. Pause borrowing and liquidations | **0%** | $0 | $10,615 | $0 | no borrowing |
| 3. Frozen close with a 0.95% haircut | 74.3% | $0 | $5,202 | $872 | 90.3% (frozen) |
| 4. Raw 24/7 perp | 75% | $0 | **$997** | $582 | **59.6%** (0% for a big enough push) |
| 5. Weekend Guard rules (on a perp stand-in) | 75% | $0 | $5,350 | $445 | 82.1% (any push) |

- **Bad debt was $0 for all five.** No real weekend fell far enough (worst open −9.7%, TSLA 4 Dec). The guard saves no dollars of bad debt on this sample. "At-risk debt" is debt over the 85% threshold at Monday's open; it is what becomes bad debt on a bigger gap.
- The haircut values collateral at 99.05% of Friday's close all weekend: the smallest haircut that flags as much at-risk debt as the guard.
- **Headline:** to flag as much at-risk debt as the guard on a frozen price, a pool needs a weekend haircut that costs borrowers **about twice as much** in wrongful liquidations ($872 against $445; the ratio stays 1.9–2.0× for other borrower spreads). Against a raw perp, the guard lets a pool lend **26% more** at the same $0 loss to a +50% push (75% against 59.6%).
- Pausing (what a Blend pool does when its price passes 24 h old) closes the loan limit for the weekend and flags nothing.
- **Where the guard loses:**
  - The raw perp flags far more at-risk debt ($997 left against $5,350; it catches 91% against 50%), because the forecast stops at Sunday's 18:00 ET close.
  - A frozen price can't be pushed at all and never liquidates wrongly. Its safe loan limit (90.3%) is above the guard's (82.1%), and a push held for an hour inside the band still reaches the guard (see above).
  - The guard's forecast here is the perp, not a real Weekend Bell market, and the borrower model is simple, not Blend's.
- **Self-check:** `python replay.py --check` recomputes everything, asserts these comparisons (including the ones the guard loses) and fails if `replay.json` is stale.

## Capacity: how much depth a pool needs (23 Dec 2026)

Guard v2.2 (demo instances; the live guard runs v2.1) stores a weekend step only if moving the forecast one 3% step costs at least what that step could extract: `mark_cost(3%) ≥ secured × LTV × 3% × safety`. Turned round, **`capacity` = mark_cost(3%) / (3% × safety)**: the most borrowing the forecast can back now ([guard README](../contracts/weekend-guard/README.md#v22-a-cost-of-corruption-check-and-capacity-demo-instances-only)). `python backtest/capacity.py` replays the 318 weekends at the live ranges in two states, and writes `capacity.json` (aggregates only); `--check` asserts the closed form against the contract test and that the file is current.

| Depth `b` | `capacity` at 1×, untraded prior | Traded to the Sunday perp: median / 95% of weekends at least |
|---|---|---|
| $300 (weekend 2) | $5,652 | $5,152 / $3,446 |
| $1,000 | $18,840 | $17,173 / $11,485 |
| $3,000 | $56,521 | $51,518 / $34,456 |
| $10,000 | $188,404 | $171,727 / $114,853 |

- Capacity is linear in `b`: about $18.8 of borrowing per $1 of depth for an untraded market, $17.2 typical once it has traded, $11.5 at the 5th percentile (a forecast already off-centre is cheaper to push one way).
- **A $1M pool needs b ≈ $53k** (untraded), **$58k** on a typical traded weekend, **$87k** to pass on 95% of weekends, at 1×; double at 2×.
- Limits: one-step granularity; a downward push that extracts through liquidation bonuses is not modelled separately; the quote token is taken as $1; the forecast states are modelled (prior, or the perp), not real Weekend Bell markets.

## Fee model (fixed 21 Dec 2026)

An earlier version of `bt2.py` built the informed and perfect traders' target state directly as `q = b·ln(belief)`, whose cost function is always 0, so their trade cost and fees came out as zero. Trades are now buy-only moves to the target prices, as the contract's `buy` works. The pre-fee house P&L did not change (+$83, +$270, −$1,827); the fee rows are new and real.

## Caveats

- **Small sample.** Only 29 weekends, and the November weekends (with the NVDA +28.6% open) dominate the results.
- **One snapshot.** The informed trader trades once at Sunday 20:00 ET, with no Sunday-night updates. On chain, trading closes at Sunday 18:00 ET, so the real signal available would be older.
- **Invented casual flow.** The casual traders are random and made up.
- **Overlapping history.** Opening odds use 60 weekends of Yahoo history, which overlap the test period for later weekends.
- **Different settlement price.** The Yahoo open is used as the settlement price. On chain we settle on Pyth's 09:30:00.000 price, which can differ slightly from the official open (see ORACLE.md).
- **Not the deployed setup.** The stocks in the backtest are not all available on our Pyth trial key, which has TSLA, QQQ and VOO. The testnet markets use b = 100, not 1,000.
