# wb_grader: the forecast's report card, on chain

Each Monday, anyone can grade the weekend's forecast against Monday's verified open, on chain. The scorecard is a contract you can call, not a table we wrote.

- **Testnet:** `CDVUMOJGEJT666MASY47NQ37NG5CKND4RCSCLLBO5WNBWMWDTEXUCRTH` ([deployment.testnet.json](deployment.testnet.json)).
- **Wasm:** `dist/wb_grader.wasm`; sha256 `77ed7c34…0259` in `dist/wb_grader.wasm.sha256`, the same hash as on chain.
- **No admin.** The constructor fixes the two bells it accepts, Weekend Bell v2 `CB63FPWJ…CAGT` (weekend 1) and v3 `CBY7KWF4…SZ6D` (weekend 2 on). Nothing can be changed or deleted after deploy. A later bell needs a new grader.
- **Read it** (no wallet): `npm run grade -- --read`, or
  ```bash
  stellar contract invoke --network testnet --send=no --source-account GBM42LKQIZN2TOWOM2C4FBU62GKDJAWIKMLOYQ6HVVMPUNUED6HYXFBU \
    --id CDVUMOJGEJT666MASY47NQ37NG5CKND4RCSCLLBO5WNBWMWDTEXUCRTH -- record --symbol TSLA
  ```

## What a grade is
`grade(bell, market_id)` is permissionless and idempotent. It reads the market from the bell and stores one `Grade`, once:

| Field | Meaning |
|---|---|
| `ref_price` | Friday's close: the market's verified reference (7 decimals) |
| `forecast` | The **closing forecast** (below) |
| `open_price` | Monday's verified open, the price the market settled on |
| `forecast_bps`, `gap_bps` | Forecast move and actual move vs Friday's close, bps (floor, as the bell's `gap_bps`) |
| `forecast_err_bps` | `floor(|forecast − open| · 1e4 / ref)` |
| `close_err_bps` | `floor(|ref − open| · 1e4 / ref)`: how far "nothing moves" missed |
| `beat_close` | `|forecast − open| < |ref − open|` on exact prices. A tie is not a win |
| `traded`, `scored` | A market that never traded is graded but **not scored**: its forecast is only the prior it opened with |

Also kept: symbol, the bell's version, the reference/open/close/settle timestamps, the forecast's timestamp and the grading time. One event per new grade: topics `("wbg", "grade", bell, market_id)`, data the scores.

### The closing forecast
The market's **last mark before trading closed**, read from chain state only:
- **Traded market (v3):** the point of the bell's SEP-40 mark history at the market's `last_trade_ts`: `price(Other(symbol), last_trade_ts)`, which must carry exactly that timestamp. Trading stops at `close_ts`, so this is the mark it closed on.
- **Untraded market (v2 or v3):** `implied_open(market_id)`, the mark of the untouched prior. With no positions there are no claims, so it is still the closing mark.

`implied_open` is not used for traded markets: each claim reduces the market's outstanding shares, which moves it after settlement. A final-hour TWAP was considered; the closing mark was picked because it is one exact point in the bell's own state and needs no history window.

**Refusals** (nothing is stored): `1 UnknownBell`, `2 NotFound`, `3 NotSettled` (open or voided), `4 Replay` (demo replays, whose outcome was public), `5 ForecastUnavailable`, `6 BadMarket`.
- `ForecastUnavailable` means the market traded, but its closing mark is not in the bell's history: a v2 bell (no history), a market with `b < 10` tokens (writes no marks), a newer market of the same symbol that took over the history, or more than ~31 newer marks since. The grader refuses rather than guess.
- **Grade before the next weekend trades.** The history keeps 32 points per symbol. After close, the only new point is the settle, so Monday afternoon is safe.

## Running tally
- `record(symbol)` and `scorecard()` (all symbols) return `{graded, scored, wins, sum_forecast_err_bps, sum_close_err_bps, mean_forecast_err_bps, mean_close_err_bps}`. Means are over scored markets only.
- `grades(symbol)`, `grade_of(bell, market_id)`, `symbols()`, `bells()`.

## Grading
`npm run grade` (in [tools/grade.ts](../../tools/grade.ts)) finds every settled, non-replay market of both bells, grades the ones not graded yet from a fresh friendbot account, and prints the tallies. `--bell v3 --market 2` grades one market, `--dry` only simulates.

## Testnet log
| Step | Transaction |
|---|---|
| upload wasm `77ed7c34bef55ef411c3ff780fbb65a64d0306bab7c2f6c248223b95c7500259` | `d4c3be2f798ada3d625f7815b8e711405b17957e9dbb468bbd079e20cd73dfca` |
| deploy, bells = [v2, v3], no admin (fresh friendbot deployer) | `1c4b841d702ea8f642916d7b3277c7b3fca8c8b5ecfb3b1b5326a7eba5083197` |
| grade v2 #2 TSLA, weekend 1: **not scored** (no trades) | `11de9c2b171c1b19a5cac4387e45544d4b3f3038d158777628f3d528a1a63a4f` |
| grade v2 #3 QQQ, weekend 1: **not scored** (no trades) | `f71eb68eae36ac00634fa6bbdc9f85ee6b1c8eac13653a65a6e856e81c3d5442` |
| grade v2 #4 VOO, weekend 1: **not scored** (no trades) | `01d74bfce21201f94b4e531cdd7fe6e2b1fc105fd1ed26c446a11e9ec91782ba` |

Weekend 1's markets had no trades, so the scorecard reads `graded 3, scored 0`. Weekend 2 is graded after Monday 28 Dec 16:00 UTC; its trades come from three house bots run by us.

## Tests
`cargo test -p wb_grader --lib` runs against the committed Weekend Bell builds: v3 (`../weekend-bell/dist/weekend_bell.wasm`) and v2 (`testdata/weekend_bell_v2.wasm`, from git at the v2 commit; its sha256 matches the live v2 contract). Covered: an untraded market graded but not scored; a traded market graded on its closing mark after a claim has moved `implied_open`; a forecast that loses to Friday's close; double grading is a no-op with no event; open, voided, replay, missing and unknown-bell refusals; v2 untraded graded, v2 traded refused; a history rolled past, or taken over by a newer market, refused; tallies across symbols; the constructor's checks; `gap_bps` equal to the bell's formula for both signs; error symmetry over 10,000 pseudo-random cases; exact comparison for exponents finer than 7 decimals.

Build: `stellar contract build --optimize --package wb_grader`, then compare with `dist/wb_grader.wasm.sha256`.
