# Risk page

Weekend Bell's risks, laid out under the headings of SDF's [Stellar DeFi security standards and best practices](https://stellar.org/blog/ecosystem/stellar-defi-security-standards-and-best-practices). Everything runs on Stellar **testnet** with worthless test money. Keys and every admin function: [SECURITY.md](SECURITY.md).

## Summary

| | |
|---|---|
| What it holds | Test USDC only: each market's depth deposit and traders' payments; a Blend testnet pool lent against our test stock |
| Who can move funds | Only the contract rules: `claim`, `refund` to traders, `withdraw_funder` to the funder. No admin can take traders' money from `weekend_bell` |
| Biggest trust point | The `weekend_bell` admin can swap the signature verifier, including for open markets. The Guard v2 admin sets the Blend pool's price |
| Biggest economic risk | A push on the weekend forecast. The guard bounds what a lender sees; the market's depth alone does not |
| Audit | None. Internal review ([REVIEW_CONTRACT.md](REVIEW_CONTRACT.md)) and automated checks ([AUDIT.md](AUDIT.md)) |

## Security audits

No third-party audit. An internal review of `weekend_bell` found a critical void-refund bug (C1) and others; each fix has a regression test ([REVIEW_CONTRACT.md](REVIEW_CONTRACT.md)). Property tests, fuzzing and static analysis of the contracts, with each finding triaged: [AUDIT.md](AUDIT.md). Tests on 23 Dec: contracts 156 (172 since 24 Dec), keeper 129, web 385; line coverage about 96%, 82% and 68%. CI runs them on every push. An audit comes before any mainnet use.

## Disclosure

Open a GitHub issue, or open one asking for a private contact ([SECURITY.md](SECURITY.md#reporting-a-problem)). No bug bounty: nothing here has real value.

## Risk posture scaled to what we hold

Testnet only, so the posture is "disclose everything, fix what affects the demo". Each live market is capped by its depth: the funder's worst case is `b · ln(1/p_min)`, about $1,382 at b = 300 test USDC. The Blend pool has 1,000 test USDC supplied.

## Economic risk

### Oracle design

| Layer | Rule |
|---|---|
| Source on weekdays | Pyth Pro signed price, checked on chain by Pyth's Lazer verifier: regular session, at least 3 publishers, at most 5 min old |
| Source at weekends | The market's forecast (`lastprice`), snapshotted into the guard by a permissionless `refresh_mark` |
| Step limit | At most 3% per snapshot, snapshots at least 5 min apart |
| Band | ±10% of Friday's close; outside it the guard refuses (`Diverged`) |
| Ceiling | Live forecasts cannot leave about ±7% of Friday's close (outer range midpoints), so the band never binds on live markets |
| Staleness | A snapshot older than 1 h is not served. Guard v2 in `Hold` mode serves the last good price with its true timestamp; Blend v2 accepts it up to 24 h |
| Closures | Holidays and early closes set with `set_closures` (Christmas, New Year) |
| Settlement | Only Pyth's signed message at exactly 09:30:00.000 ET; if it carries Friday's price, only 09:35:00.000. Otherwise the market voids after 72 h with refunds |

### Cost of attack

`mark_cost` gives the **capital** one trade needs to move the forecast. For a forecast centred on Friday's close, buying only the top range:

  **capital to move by Δ bps = b · ln(700 / (700 − Δ)) × 1.01**

| Push | Capital, b = 300 | Capital, b = 1,000 | Flash push (buy, `refresh_mark`, sell in one transaction), b = 300 | Held to Monday's settle, expected loss, b = 300 |
|---|---|---|---|---|
| +1% | $46.71 | $155.69 | $0.92 | $38 |
| +3% (one guard step) | $169.56 | $565.21 | $3.34 | $157 |
| +5% | $379.59 | $1,265 | $7.48 | $363 |
| +6.9% (near the ceiling) | $1,287 | $4,291 | $25.36 | $1,261 |
| beyond ±7% | not reachable | | | |

The expected loss assumes the opening odds are right. The flash column is only the 1% fee each way: the market ends where it started. It moves Guard v1 (and v2 before 23 Dec); Guard v2.1 gives it zero weight (below).

**What a push buys** (the 318-weekend replay's lender: 75% loan limit, liquidation at 85%, 5% bonus, $1M lent):
- **Down push → wrongful liquidations.** A −7% read liquidates every borrower above about 79.4% LTV: about 15% of the book, about $150k of debt, about **$7.4k of liquidation bonus per $1M**.
- **Up push → over-borrowing.** No profit while collateral factor × liability factor × 1.07 < 1. Our Blend pool: 0.50 × 0.95 × 1.07 = 0.51.

**So:** the gain from a down push (about $7.4k per $1M) was far above the cost of a flash push ($10–25 for three steps at b = 300), which is why Guard v2.1 ignores flash pushes. Even held to settlement (about $1,261) it is about 6×. Depth alone would need b ≳ $1.7k per $1M of at-risk debt just for the held case. **Depth is not the defence. The guard is:** one 3% step per 5 minutes, never past ±10%, and a lender should keep weekend headroom of at least 7% between its loan limit and its liquidation line.

**Since 23 Dec 2026 the live Guard v2 runs v2.1** ([upgrade tx](https://stellar.expert/explorer/testnet/tx/688cbdf29845cc32a944ff79d65aef1537140369414ef0a4d55a1ee20ce7ce28), same address, so the Blend pool's oracle is unchanged; test `atomic_buy_refresh_sell_on_the_real_bell_is_ignored`). `refresh_mark` stores the forecast's 5-minute time-weighted average, and a trade in the same transaction has zero weight, so a flash push never reaches a lender. On testnet, [one attacker transaction](https://stellar.expert/explorer/testnet/tx/75016f52687be074703e916a828378c96159fdd731e019cb333d1a937a4514df) bought (forecast $100 → $106 mid-transaction), called `refresh_mark` on a Guard v2 and a Guard v2.1 and sold back: v2 stored $103.00, v2.1 $100.00, and the attacker paid 11.68 USDC in fees (`npm run demo:attack:atomic`). A push must now stay on the market, where anyone can trade against it, and moves the average only for the share of the 5 minutes it is held: the "held" column applies. Limits that remain are listed under [Known limitations](#known-limitations). The live Guard v1 (`CBHKP3SA…`) still reads the forecast at call time; lenders should use v2.1.

**Capacity: depth as a number (Guard v2.2, demo instances only; the live guard runs v2.1).** v2.2 adds an optional per-token check: a weekend step is stored only if one 3% step costs at least what it could extract, `mark_cost(3%) ≥ secured × LTV × 3% × safety`; otherwise `refresh_mark` fails with `#15 Unaffordable` and the last good price is kept. `capacity(asset)` returns the most borrowing the forecast can back now. At the live ranges, 1×: b = 300 ≈ $5.6k, 1k ≈ $18.8k, 3k ≈ $56.5k, 10k ≈ $188k; a $1M pool needs b ≈ $53k untraded, $58k typical, $87k on 95% of weekends, double at 2× ([BACKTEST.md](BACKTEST.md#capacity-how-much-depth-a-pool-needs-23-dec-2026)). On testnet (`npm run demo:attack:blend`), two Blend v2 pools on Blend's own Wasm took one +20% push (922.49 USDC of capital): the raw-forecast pool [lent 10,259 USDC](https://stellar.expert/explorer/testnet/tx/54498a034a6bf4a1b75f5b5daedcdc8745c21d52f8a9ebe58882ec9fcb2cf8a4) on $10,000 of collateral (honest limit 8,550); the guarded pool refused the same borrow with Blend's `#1205` and [lent 8,549](https://stellar.expert/explorer/testnet/tx/399cf9d632bb448ae36fd7d0beb8f84af8a0a9b94e1b04fe2327069761053ede) at the real price. The attacker's net cost was 18.27 USDC of fees ([TESTNET_LOG](TESTNET_LOG.md#attack-real-blend-two-blend-v2-pools-one-push-23-dec-2026)). Limits: the demo uses ±20% ranges and a 60 s average; one-step granularity; downward pushes through liquidation bonuses are not modelled separately; the quote token is taken as $1.

### Parameter governance

One admin key per contract sets the guard's step, band, windows and closures (`set_config` accepts up to 50% / 50%). No timelock yet. Roadmap: a timelock with events, so a pool's depositors can see a change before it lands.

## Stress tests

| Test | Result | Where |
|---|---|---|
| 318 past stock-weekends, guard rules on a **perp stand-in** (not a real Weekend Bell market) | One-read −10% push: 4,899 wrongful liquidations on the raw perp, 1,167 through the guard. +50% push: $123,543 lost per $1M on the raw perp, $0 through the guard. No attack: the guard misses more (114 vs 21), because the forecast stops at Sunday 18:00 ET | [BACKTEST.md](BACKTEST.md#lender-replay-23-dec-2026) |
| Held +20% push on testnet (demo market with wider ranges, so the band can bind) | Guard served $103.00, $106.09, $109.27, refused $112.55; guarded lender 819.55 USDC against the raw lender's 900 | [TESTNET_LOG.md](TESTNET_LOG.md) |
| 100× push in a contract test | The attacker borrows no more than the band allows | `weekend_mark_keeps_the_pool_open_and_bounds_an_attack` |
| Market-maker solvency | Property tests over random trade sequences; buying then selling never profits | [SPEC.md](SPEC.md) |
| Funder against one simulated informed strategy | Average +$127 per market at b = $1k; worst market −$4.6k | [BACKTEST.md](BACKTEST.md) |

## Financial resilience

Each market's worst loss is fixed at creation (`b · ln(1/p_min)`), and a solvency check runs after every trade. A missed settle voids the market after 72 h, with refunds at the frozen odds. No pool of shared funds exists to drain.

## Infrastructure

| Dependency | If it fails |
|---|---|
| Pyth Pro API key (our trial key) | No new reference and no settle. Markets void after 72 h with refunds. The guard's Pyth path goes stale; Guard v2 holds the last good price |
| GitHub Actions (keeper, house bots, guard snapshots) | No snapshots: after 1 h the guard serves nothing (v1) or the last good price (v2). `settle` is permissionless: anyone with a Pyth Pro key and a funded testnet account can submit the one valid message |
| Testnet RPC | Settle retries for 3 h; the 72 h void covers the rest |
| Hyperliquid (practice and house-bot signal) | No practice round opens; no price is invented. The house bots lose their signal |
| Stellar testnet reset | Every proof link breaks; [TESTNET_LOG.md](TESTNET_LOG.md) keeps the hashes and results |

Secrets live only in GitHub Actions, except the Guard v2 admin, kept offline. Wasm on chain matches the committed `dist/` sha256, checked by CI and the demo.

## Governance and upgrade controls

| Contract | Upgradeable | Most powerful call | Event |
|---|---|---|---|
| `weekend_bell` v3 | No | `set_verifier` (affects open markets) | `VerifierSet` |
| Weekend Guard v1 | Yes (`upgrade`) | `set_verifier`, `set_mark_oracle` | none |
| Weekend Guard v2 (Blend pool's oracle) | Yes (`upgrade`) | `remove_asset` + `set_fixed_price` sets any price for the collateral, so the admin could borrow the pool's test USDC | `FixedSet`; since v2.1 ([23 Dec](https://stellar.expert/explorer/testnet/tx/688cbdf29845cc32a944ff79d65aef1537140369414ef0a4d55a1ee20ce7ce28)) also `AdminSet`, `VerifierSet`, `MarkOracleSet`, `Upgraded` |

No multisig, no timelock. Before mainnet: a timelock with events on every admin call, each market keeping the verifier it was created with, and 2-of-N keys. Full table: [SECURITY.md](SECURITY.md#admin-powers).

## Incident response

| Event | What we do |
|---|---|
| A push on a live market | Nothing on chain is needed: the guard caps it. We log the transactions in TESTNET_LOG and say so in the scorecard notes |
| Wrong price served to the Blend pool | Guard v2 admin sets `set_mode` or removes the asset; the pool's own admin can freeze the pool under Blend's rules |
| Keeper stops | The no-secrets watchdog workflow flags it; we re-dispatch the workflow or run the keeper step by hand ([RUNBOOK.md](RUNBOOK.md)) |
| No valid Pyth open | Nobody can settle; the market voids after 72 h and refunds open |
| Key leak | Rotate with `set_admin`; on testnet, redeploy if needed. Report it in the README |

## Monitoring and user transparency

- The site reads every price, verdict and market state from chain; `live-status.json` shows the keeper's last run.
- Every weekend is graded in public by a rule fixed in advance, always with n ([README scorecard](../README.md#scorecard), [MONDAY.md](MONDAY.md)).
- Weekend trades come from **house bots run by us** (`wb-alice`, `wb-bob`, `wb-carol`), labelled in the app and in `deployments/testnet.json`.

## Known limitations

- **Flash push**: fixed in Guard v2.1, which gives a trade in the same transaction zero weight ([Cost of attack](#cost-of-attack), [testnet proof](https://stellar.expert/explorer/testnet/tx/75016f52687be074703e916a828378c96159fdd731e019cb333d1a937a4514df)). Guard v1 still reads the forecast at call time.
- **Held push**: still counts in v2.1 for the time it is held, at most one 3% step per 5 minutes, inside ±10%. After trading closes on Sunday evening the forecast is frozen, so a push placed before the close must be held to settlement.
- **Trade flood**: more than 31 trades in one 5-minute period make `refresh_mark` fail (`MarkUnavailable`), because the forecast keeps 32 points. The guard then freezes on its last good price (`Hold`); the flood cannot move it.
- **Old forecast at the start of a weekend.** Before this weekend's market exists, the forecast feed still shows last weekend's settled open. A guard snapshot taken then would carry it. Our keeper skips any snapshot whose forecast is stamped before the weekend window and alerts if that lasts 30 minutes after the close (commit `2249b0c`). Since v2.1 the contract refuses it too: if the forecast in force at the start of the averaging period predates the window by more than `mark_max_age`, `refresh_mark` fails with `#14 MarkBeforeWindow`. Guard v1 has no such check, and `refresh_mark` is permissionless, so on v1 someone else could still take that snapshot.
- **The forecast stops at Sunday 18:00 ET**, so news after that reaches lenders only at Monday's open.
- **Down moves** are capped like up moves; a slower cap for down moves is on the roadmap.
- **Pull model on weekdays**: a Pyth price up to 1 h old can be served as `Held`. Integrators should push a fresh Pyth message in the same transaction before borrowing or liquidating.
- **Stand-in tickers**: QQQ and VOO stand in for JQQQ- and SPXUX-style collateral, which price at NAV at Monday's close.
- **Practice prices** are signed by our test key: in practice, we are the oracle.
