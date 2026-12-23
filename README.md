<img src="docs/brand/logo.svg" alt="Weekend Bell logo" width="72">

# Weekend Bell

**A weekend stock price for Stellar lenders: it shows how sure it is, what it costs to fake, and how right it was on Monday.**

[![CI](https://github.com/LeonardoRyuta/weekend-bell/actions/workflows/ci.yml/badge.svg)](https://github.com/LeonardoRyuta/weekend-bell/actions/workflows/ci.yml)
&nbsp;**Live app:** https://leonardoryuta.github.io/weekend-bell/ (Stellar **testnet**, free test money)
<!-- TODO-VIDEO: add "· **Video (2:30):** <link>" here after Monday's recording -->

![20 s demo: a practice bet on testnet moves the forecast, then For developers and a settle transaction](docs/screenshots/v4/demo.gif)

## The problem, in three lines

1. **A weekend stock price exists, but no contract can use it.** Weekend volume on Bruce ATS reportedly went to $470M in one week (company-reported by Apex's CEO, [Finance Magnates](https://www.financemagnates.com/forex/trading-on-christmas-night-apex-ceo-says-bruce-weekend-volume-hit-470m/)). That price lives off-chain: no Soroban contract can read it, nobody publishes what it costs to move, and nobody grades it against Monday's open. The weekend prices that are on chain (perps, AMM pools) can be pushed: one sell order moved a Nasdaq-100 perp down about 3.5% ([The Defiant](https://thedefiant.io/news/defi/tradexyz-faces-backlash-after-whale-triggers-weekend-liquidations)).
2. **Stellar lenders have no weekend stock price in the format they read** (as of 23 Dec 2026). Blend pools read SEP-40 `lastprice`. Chainlink's Stellar proxy is not SEP-40, Pyth is pull-only, and Reflector and RedStone carry no stocks ([Stellar oracle list](https://developers.stellar.org/docs/data/oracles/oracle-providers)).
3. **Nobody grades a weekend price against Monday's open.** Chainlink 24/7 and Pyth Indices publish a price, and Pyth adds a confidence range, but neither publishes an on-chain cost to move it or a public score at the reopen ([Chainlink](https://chain.link/blog/introducing-chainlink-24-7), [Pyth](https://www.pyth.network/blog/24-7-finance-needs-24-7-price-infrastructure-introducing-pyth-indices)).

## The fix, in one picture

```mermaid
flowchart LR
  T[Traders] -->|buy, sell| WB["Weekend Bell market<br/>one per stock per weekend"]
  WB -->|"SEP-40 lastprice:<br/>forecast + range + cost to move"| G["Weekend Guard<br/>3% per step, ±10% band"]
  G -->|lastprice| L["Lender<br/>(Blend-style pool)"]
  P["Pyth Pro signed open<br/>Mon 09:30:00.000 ET"] -->|"settle + grade"| WB
```

- **A market makes the price.** Trades on Monday's open, in 11–12 ranges, give a forecast, a likely range and the capital one trade needs to move it (`mark_cost`). Live forecasts cannot leave about ±7% of Friday's close.
- **A guard serves it to lenders** ([Weekend Guard](contracts/weekend-guard/README.md)): at most 3% per 5-minute step, never beyond ±10% of Friday's close.
- **Monday grades it.** Only Pyth's signed 09:30:00.000 price, checked by Pyth's verifier on chain, can settle.

## For judges: 3 minutes

1. **Open** https://leonardoryuta.github.io/weekend-bell/. No sign-up, fees paid for you.
2. **Place a practice bet:** **Higher** or **Lower** on Tesla, then **Buy $10**. Practice runs any hour, in 30-minute rounds on Hyperliquid's 24/7 prices.
3. **Run one verify command** ([Stellar CLI](https://developers.stellar.org/docs/tools/cli), no wallet or key). It prints the cheapest trade that moves the newest practice forecast by 1%:
   ```bash
   C=CDJUCKGKD6TI4VAH2C62KZ5N5Q2R634WO5CSZE7GKBO464JLPDFQZQ3Q   # practice contract
   inv() { stellar contract invoke --network testnet --send=no \
     --source-account GBM42LKQIZN2TOWOM2C4FBU62GKDJAWIKMLOYQ6HVVMPUNUED6HYXFBU --id "$@"; }
   inv $C -- mark_cost --market_id $(( $(inv $C -- market_count) - 1 )) --target_bps 100
   ```
   Amounts have 7 decimals: for example `"cost":"2184076755"` is $218.41 of test USDC, and `mark_before`/`mark_after` are the forecast before and after that trade.
4. **See a settle** on Pyth's signed Monday open: [weekend 1, TSLA](https://stellar.expert/explorer/testnet/tx/bf60afd00694e794d20ce96d3a4c0f66881e7f9c533b778692262c76938b33b8) (live) and [v3](https://stellar.expert/explorer/testnet/tx/5e8b861d58caeea7088433514319c9e090267961cbff2cd809b47e621bd3ac60) (replay).
   <!-- TODO-MON: add "Weekend 2's TSLA settle: <link>" -->

Optional, 2.5 minutes, no wallet, CLI or key (Node 22): `git clone https://github.com/LeonardoRyuta/weekend-bell.git && cd weekend-bell && npm ci && npm run demo:synthetic` deploys a fresh contract, trades, rejects three bad settles, then settles and claims, on a labelled synthetic oracle. More: [AGENTS.md](AGENTS.md).

**Try to fake it** (same setup, about 3 minutes): `npm run demo:attack` deploys a fresh market, Weekend Guard and two lenders on a labelled synthetic oracle, pushes the forecast +20% and prints every transaction. The lender reading the raw forecast pays out at the pushed price. From Friday 00:00 to Monday 23:59 UTC the guard moves 3% per step and refuses past ±10%; on other days it refuses the weekend price outright, so the guarded lender lends nothing. To see the steps on any day, run `npm run demo:attack:closure` (about 7 minutes; 424 s on 23 Dec). It deploys Weekend Guard v2 with a market closure set to now, the same `set_closures` call the live guard uses for Christmas, and 60 s between updates instead of the live 300 s. A weekday run on 23 Dec: [push +20%](https://stellar.expert/explorer/testnet/tx/31d6910072d5c09aa49578693059b9ece085eb47529860a7a686a7687de8baa8), [raw lender lends 900 USDC on $1,000 of collateral](https://stellar.expert/explorer/testnet/tx/f07ff32cc6d08b7efefbf9af9b6e8c310d61acba7a786f60a51b03895fde1687), guarded lender refused (`PriceUnavailable`, in simulation). In the browser: [Try to fake it](https://leonardoryuta.github.io/weekend-bell/#/fake).
A closure run on 23 Dec: the guard served [$103.00](https://stellar.expert/explorer/testnet/tx/403deab829e28aa0fad873f50b927b3a29105f697e8566f3915e1705b4adc47d), then $106.09 and $109.27 at 3% per step, and [refused at $112.55](https://stellar.expert/explorer/testnet/tx/79acec84302b9a37620abb675b3f42de3d639a614775c8ba00cf716785665b8c) (`Diverged`, past ±10%). The guarded lender lent [772.50 USDC](https://stellar.expert/explorer/testnet/tx/942c4e86eeade29f5d09ea414b24be7ea0ac9f4f5e646910cb2e0212ce5324e3) at the first step and 819.55 in all, under its 825 USDC cap; the raw lender [lent 900](https://stellar.expert/explorer/testnet/tx/00b5b742ba7f36c2ee3fc8720c58529b9f052c646b571c3f5e4c1c8d040f7eb6).

## Who it's for

- **Stellar lenders and pool creators** taking stock or index-fund collateral: the funds already here, [JQQQ](https://www.janushenderson.com/corporate/press-releases/janus-henderson-and-centrifuge-launch-blockchain-native-fund-tracking-the-nasdaq-100-index-jqqq/) and [SPXUX](https://www.wisdomtree.com/onchain/tokenized-funds/spxux), and [DTCC's](https://stellar.org/case-studies/dtcc) tokenized stocks from H1 2027. RedStone: "To be accepted by vault curators, an asset needs 24/7 pricing" ([blog](https://www.redstone.finance/blog/from-issuance-to-markets-pricing-rwas-on-stellar/)).
- **Weekend traders,** whose trades would make the forecast. Today there are none: weekend 2's trades come from our house bots. No leverage: nobody loses more than they paid.
- **Any Soroban contract** that needs a weekend stock price: one `lastprice` call ([INTEGRATE.md](docs/INTEGRATE.md)).

No lender uses it yet. Our QQQ and VOO are **stand-ins for JQQQ- and SPXUX-style collateral** (those funds price at NAV once a day, at Monday's close, not the open, so they would need a Monday-close market, on the roadmap).

**What a lender gains** (318 past stock-weekends, per $1M lent per weekend, [BACKTEST.md](docs/BACKTEST.md#what-a-lender-gains-23-dec-2026)). No option had bad debt on these weekends, so the gain is in borrowers and loan limits, not dollars saved:

| Weekend option | Loan limit open | At-risk debt unflagged | Wrongful liquidations | Safe limit if pushed +50% |
|---|---|---|---|---|
| Pause | 0% | $10,615 | $0 | – |
| Frozen close + 0.95% haircut | 74.3% | $5,202 | $872 | 90.3% |
| Raw 24/7 perp | 75% | $997 | $582 | 59.6% |
| Weekend Guard rules, on a perp stand-in | 75% | $5,350 | **$445** | **82.1%** |

At the same risk flagged, half the wrongful liquidations of a haircut; at the same $0 loss to a push, 26% more lending than a raw perp. The perp flags more risk, and a plain frozen close can't be pushed at all.

### On a real Blend pool

A Blend v2 lending pool on testnet uses **Weekend Guard v2** as its oracle: test wbTSLA as collateral, test USDC to borrow. It runs Blend's own Wasm, deployed from the code hashes Blend uploaded to testnet, not a fork. Details: [BLEND.md](contracts/weekend-guard/BLEND.md).

| | |
|---|---|
| Blend pool `WeekendGuard` | [`CDSZ2MMA…3HTZ`](https://stellar.expert/explorer/testnet/contract/CDSZ2MMAW4TR2XCOGRCZ4D3XQ7Q74UPOV3VOSIX4CY3NHYJOI2T43HTZ) ([deployed by the pool factory](https://stellar.expert/explorer/testnet/tx/b7672f5a52e979473374f0dc7e8dcaebbf6cd96bf19d5c6b98aed3994adee323)) |
| Its oracle, Weekend Guard v2 | [`CCIMYFD6…JXQV5`](https://stellar.expert/explorer/testnet/contract/CCIMYFD65BWZUU7W3J74MAHGOQDZZ4CKVREPF725S3CE2F3IUZ5JXQV5) |
| Borrow 500 USDC on 10 wbTSLA, on a weeknight | [tx](https://stellar.expert/explorer/testnet/tx/f7b26490ede55cc303dcbc31355e399f00fd5e49117ffa704279c5bf0de9739e) |
| Borrow exactly at the limit: 1 wbTSLA × $392.11 × 0.50 × 0.95 = $186.25 | [186 USDC passes](https://stellar.expert/explorer/testnet/tx/ef6016ace9fb0f40cd07ae20e01bd2d908e8e11f980794ce32a9a295dc419caa); 187 is refused (`#1205`, in simulation) |

- **What it proves:** Blend's own code priced a loan from the guard. At the same moment (Wed 23 Dec, 02:05 UTC) the v1 guard returned `None`, which makes Blend revert. Guard v2 served Tuesday's Pyth close with its true timestamp, and Blend's own 24 h rule accepted it.
- **Honest notes:** we run our own backstop, because activating a pool on Blend's shared testnet backstop takes about 168k BLND of LP, and Blend's faucet pays 5k per account. Blend fixes a pool's oracle at creation, so this is for **new** pools. The weekend path (forecast snapshots into the pool) is scheduled for weekend 2.

## Business model (planned)

Nothing earns money yet. The plan:

- **Reading the feed is free.**
- **Traders pay a 1% fee** to the funder. In our 318-weekend [backtest](docs/BACKTEST.md), the funder averaged **+$127 per market** (b = $1,000) against a trader using the Sunday perp signal.
- **Lenders sponsor depth,** so a push ties up more capital and is harder to hold. The worst case is fixed up front, like an oracle fee:

  | Depth `b` | Cost to move the forecast +1% | Worst-case funder loss per weekend |
  |---|---|---|
  | $1,000 | about $156 | about $4,600 |
  | $3,000 | about $470 | about $13,800 |

  (Default ranges, 1% fee; both columns scale with `b`.)
- **Later, pooled liquidity:** many funders share each market.

## Scorecard

**The rule**, fixed on 22 Dec before weekend 2: per settled live market, **|forecast − open|** against **|Friday close − open|**, as a share of the open. The forecast is the last `lastprice` before trading closed; the open is Pyth's verified 09:30:00.000 price. Always with n, never an "accuracy %".

| Weekend | Stock | Trades | \|forecast − open\| | \|Friday close − open\| | Settle |
|---|---|---|---|---|---|
| 1 (18–21 Dec, v2) | TSLA | 0 (prior only) | 2.01% | 2.02% | [tx](https://stellar.expert/explorer/testnet/tx/bf60afd00694e794d20ce96d3a4c0f66881e7f9c533b778692262c76938b33b8) |
| 1 | QQQ | 0 (prior only) | 0.07% | 0.33% | [tx](https://stellar.expert/explorer/testnet/tx/9425fe45e3cc8680d93b2182ac148ec89fc68c92d55b8e8e1175ecd1166cf23d) |
| 1 | VOO | 0 (prior only) | 0.05% | 0.30% | [tx](https://stellar.expert/explorer/testnet/tx/adbfa757ce0cda84d7640842fbe93cfeecad84df43fd0df5d687420c66e8730f) |
| 2 (24–28 Dec, v3) | TSLA | TODO-MON | TODO-MON | TODO-MON | TODO-MON |
| 2 | QQQ | TODO-MON | TODO-MON | TODO-MON | TODO-MON |
| 2 | VOO | TODO-MON | TODO-MON | TODO-MON | TODO-MON |

n = 3, all priors: weekend 1 had no trades, so its forecast was our opening spread, listed because it settled, not as evidence. Weekend 2 is the first with trades, all from three house bots run by us (`wb-alice`, `wb-bob` follow the Sunday perp; `wb-carol` is noise). They are not users.

<!-- TODO-MON fallback, if weekend 2 does not settle. Replace the three weekend-2 rows with:
| 2 (24–28 Dec, v3) | TSLA, QQQ, VOO | – | not run | not run | <reason, e.g. "no Pyth key after 24 Dec 18:09 UTC"> |
and the paragraph above with:
"Weekend 2 did not run: <reason>. The settlement path is proven by weekend 1's three live settles and by the v3 real-Pyth settle and settle_late below; the guard's weekend path by its tests<, the attack demo> and the lender replay. n stays 3, all priors." -->

### What a lender would have seen (318 past stock-weekends)

A 75% / 85% lender, $1M lent per stock-weekend, 29 real weekends from May to Dec 2026, replayed with a push on Sunday afternoon ([BACKTEST.md](docs/BACKTEST.md#lender-replay-23-dec-2026), interactive in the app's [Lender lab](https://leonardoryuta.github.io/weekend-bell/#/lab)):

| Someone fakes the weekend price | Lender reads the raw 24/7 price | Lender reads Weekend Guard's rules on a perp stand-in |
|---|---|---|
| −10% for one read | 4,899 healthy borrowers liquidated | 1,167 |
| −50% for one read | 22,069 | 1,167 |
| +50%, then borrow and walk away | $123,543 lost per $1M | $0 (largest borrow $825k) |
| No attack at all | 187 wrong liquidations, 21 missed | 132 wrong, **114 missed** |

These replays apply the guard's rules to a Hyperliquid perp standing in for the forecast; they are not a real Weekend Bell market. The guard bounds how fast and how far the price moves; it does not see news after the market's Sunday close, so with no attack it misses more. A push held for an hour inside the ±10% band passes through it, and on live markets the whole reachable range (about ±7%) is inside the band.

## The skeptic's table

| Doubt | Answer |
|---|---|
| "It's just a prediction market." | Its output is a price other contracts read: [guard pointed at v3](https://stellar.expert/explorer/testnet/tx/5de98e1041371b4bc5772069127aa5acd552cec60fab805810cba0c9f0ba6500), [`lastprice` read](https://stellar.expert/explorer/testnet/tx/bf30f2a2612c4203368f286033506f2525cdcbaa622d7265b0a6e2fe8b5a43b5), [lender borrow](https://stellar.expert/explorer/testnet/tx/dda81b52e4faac5f3e32e2fc6025840b7968ec33fd0450a56267a6bac3d5c1ca) (weekday, Pyth path). The first weekend snapshot is scheduled for weekend 2. <!-- TODO-MON: refresh_mark tx --> |
| "It's another oracle guard." | Guards pick among existing oracles. No Stellar oracle has a weekend stock price, so a guard there can only freeze. Weekend Bell *makes* the missing price. |
| "A whale can push it." | Yes, and cheaply if it buys and sells back in one transaction: `mark_cost` is the capital a push needs, not a loss, and a flash push costs only the fees (about $3 per 3% at b = 300). <!-- TODO-GUARDFIX --> What bounds a lender is the guard: one 3% step per 5 minutes, never past ±10% of Friday's close, and live forecasts can't leave about ±7%. A test pushes the forecast 100× and the attacker gets no more than the band. Over 318 past stock-weekends a one-read −10% push wrongly liquidates 4,899 borrowers on a raw price, 1,167 through the guard ([above](#what-a-lender-would-have-seen-318-past-stock-weekends)). On testnet, `npm run demo:attack` shows it end to end ([above](#for-judges-3-minutes)): in a closure run the guarded lender [lent 819.55 USDC](https://stellar.expert/explorer/testnet/tx/44751351544cd6c5c561eac206bfda37e278ce66b75cc270d835937f2ebc6eb3) on $1,000 of collateral, the raw lender 900. A live capped push is scheduled for weekend 2. <!-- TODO-MON: capped push tx. --> |
| "The admin picks the result." | Only Pyth's signed 09:30:00.000 message settles ([v3 settle](https://stellar.expert/explorer/testnet/tx/5e8b861d58caeea7088433514319c9e090267961cbff2cd809b47e621bd3ac60)); if it carries Friday's price, only 09:35:00.000 does ([`settle_late`](https://stellar.expert/explorer/testnet/tx/927d82f6f7b56381273c11433b7fa1113a5a69b587494bbc63584386bdd9ba37)). The admin can swap the verifier, the main trust point: [SECURITY.md](docs/SECURITY.md). In practice, our test key signs, so we are the oracle. |
| "Your house bots just copy a perp." | Largely. The market adds a range and a price to move it. In our [backtest](docs/BACKTEST.md) (318 weekends) the Sunday perp missed the open by 1.13% on average against 1.44% for Friday's close: a better centre, not thinner tails. |
| "Will Blend read it?" | Blend calls `lastprice(Asset::Stellar(token))`, which the guard answers. But Blend reverts on a missing price or one over 24 h old ([pool.rs](https://github.com/blend-capital/blend-contracts-v2/blob/main/pool/src/pool/pool.rs)), and the first guard has none on weeknights. Guard v2 serves the last price with its true timestamp, and a [Blend testnet pool](https://stellar.expert/explorer/testnet/contract/CDSZ2MMAW4TR2XCOGRCZ4D3XQ7Q74UPOV3VOSIX4CY3NHYJOI2T43HTZ) on it [lent on a weeknight](https://stellar.expert/explorer/testnet/tx/f7b26490ede55cc303dcbc31355e399f00fd5e49117ffa704279c5bf0de9739e), refusing $1 over its limit ([above](#on-a-real-blend-pool)). Blend fixes a pool's oracle at creation, so this is for **new** pools. |

## On-chain record (testnet)

Full list: [docs/TESTNET_LOG.md](docs/TESTNET_LOG.md). Check any hash: `curl -s https://horizon-testnet.stellar.org/transactions/<hash> | grep '"successful"'`.

| What | Link |
|---|---|
| `weekend_bell` v3 (live markets) | [`CBY7KWF4…RK2SZ6D`](https://stellar.expert/explorer/testnet/contract/CBY7KWF4AZPOCT2GSEPBWLUMMNUFTRMHEN2DLEFTCWEIOZ6XQRK2SZ6D) |
| Weekend 1 settles (18–21 Dec, v2) | [TSLA](https://stellar.expert/explorer/testnet/tx/bf60afd00694e794d20ce96d3a4c0f66881e7f9c533b778692262c76938b33b8), [QQQ](https://stellar.expert/explorer/testnet/tx/9425fe45e3cc8680d93b2182ac148ec89fc68c92d55b8e8e1175ecd1166cf23d), [VOO](https://stellar.expert/explorer/testnet/tx/adbfa757ce0cda84d7640842fbe93cfeecad84df43fd0df5d687420c66e8730f) |
| Weekend 2 (24–28 Dec, v3): opens, guard snapshot, capped push, borrow, settles | TODO-MON |
| Weekend Guard | [`CBHKP3SA…VHRBT`](https://stellar.expert/explorer/testnet/contract/CBHKP3SA52PUZVMQOWURMHXOS6VB4XXLMGVF4QXXRS7PFUYJZZTVHRBT), [Pyth refresh](https://stellar.expert/explorer/testnet/tx/e1ba05131fc8eeeb5339eb2f552c37610dfe9bcce36bf2914084a5c6ef8505cb) |
| Weekend Guard v2 and its Blend pool | [`CCIMYFD6…JXQV5`](https://stellar.expert/explorer/testnet/contract/CCIMYFD65BWZUU7W3J74MAHGOQDZZ4CKVREPF725S3CE2F3IUZ5JXQV5), [Pyth refresh](https://stellar.expert/explorer/testnet/tx/c8ce77dded16918520fbc41ef8acfba05d3c3e243760e79f2fed7f26c49248e8); pool [`CDSZ2MMA…3HTZ`](https://stellar.expert/explorer/testnet/contract/CDSZ2MMAW4TR2XCOGRCZ4D3XQ7Q74UPOV3VOSIX4CY3NHYJOI2T43HTZ), [borrow](https://stellar.expert/explorer/testnet/tx/f7b26490ede55cc303dcbc31355e399f00fd5e49117ffa704279c5bf0de9739e) |
| Practice (test-key signer) | [`CDJUCKGK…QZQ3Q`](https://stellar.expert/explorer/testnet/contract/CDJUCKGKD6TI4VAH2C62KZ5N5Q2R634WO5CSZE7GKBO464JLPDFQZQ3Q), [a smart-account buy](https://stellar.expert/explorer/testnet/tx/f79e5f904b80d5322b3c6e7f31d6297c161c86e3c25c3d8b202f0a38ecf1ca5c) |

Ids: [`deployments/`](deployments/), [`contracts/weekend-guard/deployment.testnet.json`](contracts/weekend-guard/deployment.testnet.json) and [`deployment.v2.testnet.json`](contracts/weekend-guard/deployment.v2.testnet.json) (Guard v2 and the Blend pool).

## Screens

| Home: practice round and weekend price feed | A market: ticket and forecast | Phone |
|---|---|---|
| <img src="docs/screenshots/v4/hero-desktop.png" alt="Home page with the practice round and the weekend price feed" width="360"> | <img src="docs/screenshots/v4/market-desktop.png" alt="A market page with the Higher or Lower ticket" width="360"> | <img src="docs/screenshots/v4/hero-phone.png" alt="Home page on a phone" width="150"> |
| **Home on a weekend (`?weekend=1` previews it): the price lenders read** | | **Weekend home on a phone** |
| <img src="docs/screenshots/v4/weekend-hero-desktop.png" alt="Home while stocks are shut: Friday close, forecast, Monday open and what lenders get now, per stock" width="360"> | | <img src="docs/screenshots/v4/weekend-hero-phone.png" alt="Weekend home on a phone" width="150"> |
| **Lender lab: 318 past stock-weekends** | **Try to fake it: cost of a push, what the guard lets through** | **Lender lab on a phone** |
| <img src="docs/screenshots/v4/lab-desktop.png" alt="Lender lab comparing the raw 24/7 price with Weekend Guard" width="360"> | <img src="docs/screenshots/v4/fake-desktop.png" alt="Try to fake it: a push, its on-chain cost and the guard's capped steps" width="360"> | <img src="docs/screenshots/v4/lab-phone.png" alt="Lender lab on a phone" width="150"> |

The live testnet app on 23 Dec. Practice prices come from Hyperliquid; the weekend price feed and Try to fake it show Pyth-derived prices (data: Pyth Network).

## What's real vs mocked

- **Real:** Soroban contracts on testnet; Pyth Pro signed prices checked by Pyth's verifier; Hyperliquid's prices in practice.
- **Mocked:** test USDC and test stocks (worthless); QQQ and VOO stand in for JQQQ/SPXUX; practice prices are signed by **our test key**; weekend 2's trades come from our house bots (`wb-alice`, `wb-bob`, `wb-carol`), not users; the demo and `?mock=1` use synthetic prices.
- **Not audited:** our contracts (internal [review](docs/REVIEW_CONTRACT.md) only) and the OpenZeppelin smart accounts and Channels fee service we use.
- **No Pyth data in the repo** (Pyth's terms); tests use synthetic signed messages. Pyth's 09:30:00.000 price is Pyth's aggregate, not the official opening auction.

## Running it

```bash
npm ci && npm test                   # keeper (root workspace)
cd web && npm ci && npm run dev      # http://localhost:5173 (?deployment=sandbox for practice, ?mock=1 offline)
cd contracts && cargo test --lib     # Windows without MSVC: RUSTUP_TOOLCHAIN=stable-x86_64-pc-windows-gnu
```

Tests on 23 Dec: contracts 114, keeper 125 (one skips without our private Pyth archive), web 364. CI runs them on every push and posts line coverage for all three in the run summary; `npm run check` runs the same gates locally. Practice and live markets run 24/7 on GitHub Actions ([RUNBOOK](docs/RUNBOOK.md)).

**Docs:** [INTEGRATE](docs/INTEGRATE.md) · [SECURITY](docs/SECURITY.md) · [MECHANISM](docs/MECHANISM.md) · [ORACLE](docs/ORACLE.md) · [BACKTEST](docs/BACKTEST.md) · [ARCHITECTURE](docs/ARCHITECTURE.md) · [PRACTICE](docs/PRACTICE.md) · [SPEC](docs/SPEC.md) · [interface](contracts/weekend-bell/INTERFACE.md)

## Roadmap

1. The Blend pool on Blend's shared backstop, fed weekend forecasts; a scorecard row per stock every weekend.
2. Pooled liquidity.
3. Before mainnet: a paid Pyth plan, a timelock or 2-of-N admin, an audit, and a legal check (US range markets on stock prices are regulated, as Kalshi's CFTC registration shows).

---

Price data: **[Pyth Network](https://pyth.network)** (Pyth Pro), verified on Stellar with Pyth's Lazer verifier. Practice prices: [Hyperliquid](https://hyperliquid.xyz) (trade.xyz). Built for Stellar Hacks: Full Orbit. [MIT](LICENSE).
