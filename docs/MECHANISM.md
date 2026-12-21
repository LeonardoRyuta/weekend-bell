# Mechanism

This note explains how one market prices trades, how much its funder can lose, how fees work, what happens on a void, how a range pick or a drawing becomes a trade, and how the weekend mark is published (contract v3). The source of truth is the contract (`contracts/weekend-bell/src/lib.rs`, `math.rs`) and [`INTERFACE.md`](../contracts/weekend-bell/INTERFACE.md).

## Units

- Collateral is a SAC token with 7 decimals (test USDC on testnet).
- **Shares are counted in token base units: 10,000,000 units = 1 share, and 1 share pays 1 token if its range wins.**
- LMSR maths runs in i128 fixed point at 1e18, using log-sum-exp for numerical stability.
- `odds` are returned scaled by 1e7. `implied_open` and `lastprice` are prices with 7 decimals.

## Ranges ("buckets")

Each market has 2–16 outcomes (v3), defined by 1–15 strictly increasing edges in basis points of the gap from the reference price. The v2 default, still used by `--edges v2`, is 11 ranges:

```
[-600, -400, -250, -150, -50, 50, 150, 250, 400, 600]
```

| Range | 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Gap | < −6% | −6..−4% | −4..−2.5% | −2.5..−1.5% | −1.5..−0.5% | −0.5..+0.5% | +0.5..+1.5% | +1.5..+2.5% | +2.5..+4% | +4..+6% | ≥ +6% |

At settlement:

```
gap_bps = floor((open − ref) · 10000 / ref)       (i128, rounded toward −∞)
winning = number of edges e with e ≤ gap_bps
```

So range k holds e_{k−1} ≤ gap < e_k. Edges are bounded to ±10000 bps (v2).

**v3 default: 12 ranges with a 0 bps edge.** Live weekend 2 and the practice sandbox use
`[-600, -400, -250, -150, -50, 0, 50, 150, 250, 400, 600]`. The extra edge at 0 splits the middle range into −0.5..0% and 0..+0.5%, so **Higher than Friday** (ranges 6–11) and **Lower than Friday** (ranges 0–5) are exact. Every vector (trade, position, odds, void prices) has one entry per range.

**Example (the synthetic demo).** The reference is $100.00 and the signed open $102.30. That is a gap of +230 bps, so the winner is range 7 (+1.5% to +2.5%).

## LMSR pricing

Notation:

| Symbol | Meaning |
|---|---|
| b | Liquidity parameter, in token units. The demo uses 100 USDC. |
| p | Prior (opening odds), one value per range in bps summing to 10000, each ≥ 1. The keeper uses at least 100 bps (1%). |
| s_i | Outstanding shares of range i (≥ 0). The contract never sells short. |
| q_i | b·ln(p_i) + s_i |

Then:

```
C(q)      = b · ln Σ_i exp(q_i / b)
price_i   = exp(q_i / b) / Σ_j exp(q_j / b)           (the odds)
buy  Δ≥0  costs   C(q + Δ) − C(q)
sell Δ≥0  returns C(q) − C(q − Δ),   with Δ_i ≤ your position in range i
```

- At creation C(q0) = b·ln Σ p_i = 0, and the odds equal the prior.
- Buying a range raises its price and lowers the others. Prices always sum to 1, up to rounding.

**Rounding always favours the pool.**
- A buy costs `ceil(b·ΔLSE) + 1` base units.
- A sell returns `floor(b·ΔLSE) − 1`, never below 0.
- So every round trip loses at least 2 base units plus fees, and splitting a trade into pieces never helps. The property tests `buy_then_sell_never_profits` and `splitting_does_not_help` check both.
- The maths is cross-checked against an f64 reference in the unit tests.

### Funding and maximum loss

When the market is created, the funder deposits:

```
deposit = ceil(b · ln(1 / min_i p_i)) + 1   base units
```

This is the most the market maker can ever lose.
- The pool's collateral is `deposit + Σ (trade costs − trade proceeds)`, excluding fees, which equals `deposit + C(q) − C(q0) = deposit + C(q)`.
- Because `C(q) ≥ q_i = b·ln p_i + s_i` for every i, `collateral ≥ b·ln(1/p_min) + b·ln p_i + s_i ≥ s_i`.
- So the pool can always pay the largest possible winning side.
- The contract still asserts `collateral ≥ max_i s_i` after every trade (error `Insolvent`). The property test `solvency_under_random_trading` drives random trade sequences against it.

**Example.** With b = 100 USDC and a 1% floor, the deposit is 100·ln(100) = 460.517 USDC. The testnet market shows `deposit 460.5170187`.

### Prior

The keeper fits a normal distribution to past weekend gaps of the same symbol. It reads them from the operator's local Pyth archive, which is not in the repo. Without that archive, it falls back to a standard deviation of 150 bps. It floors each range at 1% and rounds to bps summing to 10000.

A sharper prior makes the centre cheap and the tails expensive. The 1% floor fixes the maximum loss at about 4.605·b.

## Fees

- **Rate:** `fee_bps` per market, at most 1000 (10%). The demo and live markets use 100 bps (1%).
- **Buys:** the fee is `ceil(cost · fee_bps / 10000)`, charged on top. `buy` returns the total paid, and `max_cost` caps it.
- **Sells:** the fee is `ceil(proceeds · fee_bps / 10000)`, deducted. `sell` returns the net, and `min_return` floors it.
- **Separate from collateral:** fees go to `fees`, which is not part of the collateral used for solvency. The funder collects them with `withdraw_funder`.
- **Voids:** fees are not refunded on a void.

## Settlement and payout

- `settle` verifies the open message (see [ORACLE.md](ORACLE.md)) and stores `open_price` and `winning`.
- `claim` pays `position[winning]` base units, so 1 token per share, and deletes the position.
- `withdraw_funder` pays `collateral − s_winning + fees` to the funder. It can be called again, and it never touches what winners are owed. The test `withdraw_before_claims_keeps_winners_whole` covers this.

**Testnet example (v1 smoke test, b = 100, fee 1%)**
1. The funder deposited 460.5170187.
2. A trader bought 50 shares of range 7 for 6.3483273, bought 20 shares of range 2 for 1.2521702, and sold 10 of them back for 0.6424482.
3. The market settled on range 7, the trader claimed 50.0000000, and the funder withdrew 417.4750680.
4. The contract's token balance ended at exactly 0.

## Voids: refunds at frozen odds

If a market is still unsettled when `max(open_ts, close_ts) + 72 h` has passed, anyone can call `void_market`. Reasons include no message from Pyth, too few publishers, a verifier change, or nobody holding a key.

**At the void**
- The contract freezes the current odds p_i (1e18). This is the state at close, because nobody can trade after the close.
- It reserves `reserved = min(collateral, ceil(Σ_i s_i · p_i))`.

**Refunds**
- `refund(user)` pays `min(reserved, floor(Σ_i pos_i · p_i))`, the mark-to-market value of the position at the frozen odds, and deletes the position.
- When the last outstanding shares are refunded, the rounding dust goes to the funder.
- `withdraw_funder` after a void pays `collateral − reserved + fees`.
- Because Σ p_i ≤ 1, Σ_i S_i·p_i ≤ max_i S_i ≤ collateral, so refunds can never exceed the pool.

**Why the mark and not "what you paid"**
- v1 refunded per-address net paid. The security review showed that two addresses doing a round trip could turn that into a claim on the deposit and on honest traders' money (finding C1 in [REVIEW_CONTRACT.md](REVIEW_CONTRACT.md)).
- A refund at frozen odds is linear in shares. Splitting a strategy across addresses gains nothing, and refund order does not matter. Both are covered by tests `c1_void_sybil_round_trip_is_unprofitable` and `c1_refund_order_does_not_matter`.
- A trader is refunded at the mark, which can be more or less than they paid.

**Remaining risk (accepted).** If a void can be foreseen, a trader holding a large one-sided position through the close can get up to `b·ln(1/p_min)` of the deposit back at the mark. If the market settles, they carry full outcome risk.

## From a range pick or a drawing to a trade

The web app offers two ways in.

**Pick a price range (default).** You click one or more adjacent ranges, or a preset: Higher than Friday, Lower than Friday, Flat (±0.5%), Big move (beyond ±2.5%). The app buys **equal shares** in every picked range (`web/src/trade/span.ts`), sized in closed form so that cost plus fee fits your budget (buying s shares in a set whose prices sum to P costs b·ln(1 + P·(e^{s/b} − 1)) before the fee). Because exactly one range wins, the payout is the same whichever picked range wins, so the ticket can say it in one sentence: "If X opens between $a and $b on Monday you receive $c. You pay $d now. Max loss $d." It also shows the implied probability (what you pay per $1 you can win) next to the market's chance before your trade. A span is one `buy` call with a share vector, so the contract needs nothing special.

**Draw the odds.**

The web app (`web/src/lib/lmsr.ts`, `draw.ts`) works as follows:

1. Your bars (one per range) are normalised into a belief p.
2. Current odds m come from the market state.
3. The direction of the trade is:
   ```
   Δ_i = max(0, b · ln(p_i / m_i))
   ```
   You buy only where your drawing is above the market.

**What the full trade does.** Buying exactly b·ln(p_i/m_i) multiplies exp(q_i/b) by p_i/m_i. After the trade:
- every bought range has odds p_i / D
- every other range has odds m_i / D
- where D = Σ_j max(p_j, m_j) ≥ 1

The full drawing therefore moves the market towards your drawing without overshooting it, and costs b·ln D before fees.

4. **Scaling to your budget**
   - If the full trade costs (incl. fee) no more than your budget, you buy it and the rest of the budget stays in your wallet. Spending more would push the odds past what you drew.
   - Otherwise the trade is scaled by k in (0, 1], found by bisection so that `cost(k·Δ) + fee ≤ budget`, because cost rises with k.
   - Entries under 0.01 shares are dropped as dust.
5. The share vector is quoted exactly by the contract's `quote_buy` and sent with `max_cost = quote + 1%` as a slippage guard.

The contract only ever sees a non-negative share vector, so the drawing feature adds no on-chain complexity.

## Weekend mark (SEP-40, v3)

```
implied_open = ref_price · (1 + Σ_i odds_i · mid_i / 10000)        (7 decimals, clamped ≥ 0)
mid_i: e0 − 100 for the lowest range, e_last + 100 for the highest, else (e_{i−1} + e_i) / 2
```

The contract implements the full SEP-40 read surface (`sep-40-oracle` 1.4.0): `base()` = `Other("USD")`, `assets()`, `decimals()` = 7, `resolution()` = 1, `price(asset, ts)`, `prices(asset, n)` and `lastprice(asset)`. Assets are `Other(symbol)`, or `Stellar(token)` after the admin maps a token with `map_asset` (that is how Blend asks).

Each symbol keeps its last 32 marks. Only the symbol's current **live** market (not a replay, b ≥ 10 tokens) writes them:
- at creation and after every buy or sell: `implied_open`, stamped with the ledger time;
- at settlement: the verified open price, stamped with the settling message's time.

So `lastprice` is the market's forecast while it trades, and the last settled open once it has settled (until the next live market opens). It returns `None` only before the first live market. Replays never feed it.

**What a mark costs to move.** `mark_cost(id, bps)` returns the cheapest single trade that shifts `implied_open` by `bps`: buying only the outer range in the direction of the move. With the default prior, b = 100 tokens and a 1% fee, moving the mark +1% costs about 15.6 tokens and −3% about 56.2; cost scales linearly with b. Weekend Guard adds a per-update move cap and a band around Friday's close on top, so a single push cannot move a lender's price far (see [`contracts/weekend-guard/README.md`](../contracts/weekend-guard/README.md)).

**Limits.** The mark is coarse: it uses range midpoints, so it can only express what the ranges can. It is only as informed as the trading behind it. In live weekend 1 nobody traded, so the mark stayed at the centre of the prior: a statistical guess, not a crowd forecast.
