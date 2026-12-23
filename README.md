# Weekend Bell

**A weekend stock price for Stellar lenders: it shows how sure it is, what it costs to fake, and how right it was on Monday.**

[![CI](https://github.com/LeonardoRyuta/weekend-bell/actions/workflows/ci.yml/badge.svg)](https://github.com/LeonardoRyuta/weekend-bell/actions/workflows/ci.yml)
&nbsp;**Live app:** https://leonardoryuta.github.io/weekend-bell/ (Stellar **testnet**, free test money)
<!-- TODO-VIDEO: add "· **Video (2:30):** <link>" here after Monday's recording -->

<!-- TODO-GIF: docs/screenshots/v4/demo.gif (20 s: practice bet → forecast moves → For developers → settle tx). Until it exists, keep this comment and no image. -->

## The problem, in three lines

1. **The weekend price is thin, and one trade moves it.** US stocks have traded at weekends since 11 Dec, but only on Bruce ATS. Its first weekend was 179 trades in 28 stocks, about $129k ([Finance Magnates](https://financemagnates.com/forex/brokers/us-stocks-trade-through-a-weekend-for-the-first-time-without-robinhood)). One weekend sell order pushed a Nasdaq-100 perp down about 3.5% ([The Defiant](https://thedefiant.io/news/defi/tradexyz-faces-backlash-after-whale-triggers-weekend-liquidations)).
2. **Stellar lenders have no weekend stock price in the format they read.** Blend pools read SEP-40 `lastprice`. Chainlink's Stellar proxy is not SEP-40, Pyth is pull-only, and Reflector and RedStone carry no stocks ([Stellar oracle list](https://developers.stellar.org/docs/data/oracles/oracle-providers)).
3. **Nobody grades a weekend price against Monday's open.** Chainlink 24/7 and Pyth Indices publish a number, with no range, no cost to move it and no score at the reopen ([Chainlink](https://chain.link/blog/introducing-chainlink-24-7), [Pyth](https://www.pyth.network/blog/24-7-finance-needs-24-7-price-infrastructure-introducing-pyth-indices)).

## The fix, in one picture

```mermaid
flowchart LR
  T[Traders] -->|buy, sell| WB["Weekend Bell market<br/>one per stock per weekend"]
  WB -->|"SEP-40 lastprice:<br/>forecast + range + cost to move"| G["Weekend Guard<br/>3% per step, ±10% band"]
  G -->|lastprice| L["Lender<br/>(Blend-style pool)"]
  P["Pyth Pro signed open<br/>Mon 09:30:00.000 ET"] -->|"settle + grade"| WB
```

- **A market makes the price.** Bets on Monday's open, in 11–12 ranges, give a forecast, a likely range and an on-chain cost to move it (`mark_cost`).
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
4. **See a settle** on Pyth's signed Monday open: [weekend 1, TSLA](https://stellar.expert/explorer/testnet/tx/bf60afd00694e794d20ce96d3a4c0f66881e7f9c533b778692262c76938b33b8) (live) and [v3](https://stellar.expert/explorer/testnet/tx/5e8b861d58caeea7088433514319c9e090267961cbff2cd809b47e621bd3ac60) (replay).
   <!-- TODO-MON: add "Weekend 2's TSLA settle: <link>" -->

Optional, 2.5 minutes, no wallet, CLI or key (Node 22): `git clone https://github.com/LeonardoRyuta/weekend-bell.git && cd weekend-bell && npm ci && npm run demo:synthetic` deploys a fresh contract, trades, rejects three bad settles, then settles and claims, on a labelled synthetic oracle. More: [AGENTS.md](AGENTS.md).

<!-- TODO-ATTACK: when `npm run demo:attack` lands, add one line: "Try to fake it: `npm run demo:attack` pushes a fresh market and shows the guard capping the lender's price (tx links printed)." -->

## Who it's for

- **Stellar lenders and pool creators** taking stock or index-fund collateral: the funds already here, [JQQQ](https://www.janushenderson.com/corporate/press-releases/janus-henderson-and-centrifuge-launch-blockchain-native-fund-tracking-the-nasdaq-100-index-jqqq/) and [SPXUX](https://www.wisdomtree.com/onchain/tokenized-funds/spxux), and [DTCC's](https://stellar.org/case-studies/dtcc) tokenized stocks from H1 2027. RedStone: "To be accepted by vault curators, an asset needs 24/7 pricing" ([blog](https://www.redstone.finance/blog/from-issuance-to-markets-pricing-rwas-on-stellar/)).
- **Weekend traders,** whose bets make the forecast. No leverage: nobody loses more than they paid.
- **Any Soroban contract** that needs a weekend stock price: one `lastprice` call ([INTEGRATE.md](docs/INTEGRATE.md)).

No lender uses it yet. Our QQQ and VOO are **stand-ins for JQQQ- and SPXUX-style collateral** (those funds price at NAV, at Monday's close, so a Monday-close market is on the roadmap).

<!-- TODO-BLEND: if the contracts lane deploys a Blend v2 testnet pool on Guard v2, add a "### On a real Blend pool" subsection here: pool id, factory tx, a weekend borrow priced by the forecast next to one priced by Friday's close, and the capped push. If no-go, add one line: "A real Blend pool was not deployed; the demo lender stands in, and docs/INTEGRATE.md shows how a new Blend pool would plug in." -->

## Business model (planned)

Nothing earns money yet. The plan:

- **Reading the feed is free.**
- **Traders pay a 1% fee** to the funder. In our 318-weekend [backtest](docs/BACKTEST.md), the funder averaged **+$127 per market** (b = $1,000) against a trader using the Sunday perp signal.
- **Lenders sponsor depth,** so their price is expensive to fake. The worst case is fixed up front, like an oracle fee:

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

n = 3, all priors: weekend 1 had no trades, so its forecast was our opening spread, listed because it settled, not as evidence. Weekend 2 is the first with trading (labelled bots that follow the Sunday perp, plus anyone who joins).

<!-- TODO-MON fallback, if weekend 2 does not settle. Replace the three weekend-2 rows with:
| 2 (24–28 Dec, v3) | TSLA, QQQ, VOO | – | not run | not run | <reason, e.g. "no Pyth key after 24 Dec 18:09 UTC"> |
and the paragraph above with:
"Weekend 2 did not run: <reason>. The settlement path is proven by weekend 1's three live settles and by the v3 real-Pyth settle and settle_late below; the guard's weekend path by its tests<, the attack demo> and the lender replay. n stays 3, all priors." -->

<!-- TODO-REPLAY: when docs/BACKTEST.md has the lender replay, add one short subsection here, "### What a lender would have seen (318 past weekends)": a 4-row table (frozen Friday close / raw Sunday perp / Weekend Guard / Monday open) × (wrong liquidations, missed losses), the chart image, and one honest line: the guard bounds manipulation, not news gaps. -->

## The skeptic's table

| Doubt | Answer |
|---|---|
| "It's just a prediction market." | Its output is a price other contracts read: [guard pointed at v3](https://stellar.expert/explorer/testnet/tx/5de98e1041371b4bc5772069127aa5acd552cec60fab805810cba0c9f0ba6500), [`lastprice` read](https://stellar.expert/explorer/testnet/tx/bf30f2a2612c4203368f286033506f2525cdcbaa622d7265b0a6e2fe8b5a43b5), [lender borrow](https://stellar.expert/explorer/testnet/tx/dda81b52e4faac5f3e32e2fc6025840b7968ec33fd0450a56267a6bac3d5c1ca) (weekday, Pyth path). The first weekend snapshot is scheduled for weekend 2. <!-- TODO-MON: refresh_mark tx --> |
| "It's another oracle guard." | Guards pick among existing oracles. No Stellar oracle has a weekend stock price, so a guard there can only freeze. Weekend Bell *makes* the missing price. |
| "A whale can push it." | `mark_cost` prices the push in advance (step 3), and the guard caps what a lender sees. A test pushes the forecast 100× and the attacker gets no more than the band. A live capped push is scheduled for weekend 2. <!-- TODO-MON: capped push tx. TODO-ATTACK: demo:attack link --> |
| "The admin picks the result." | Only Pyth's signed 09:30:00.000 message settles ([v3 settle](https://stellar.expert/explorer/testnet/tx/5e8b861d58caeea7088433514319c9e090267961cbff2cd809b47e621bd3ac60)); if it carries Friday's price, only 09:35:00.000 does ([`settle_late`](https://stellar.expert/explorer/testnet/tx/927d82f6f7b56381273c11433b7fa1113a5a69b587494bbc63584386bdd9ba37)). The admin can swap the verifier, the main trust point: [SECURITY.md](docs/SECURITY.md). In practice, our test key signs, so we are the oracle. |
| "The bots just copy a perp." | Largely. The market adds a range and a price to move it. In our [backtest](docs/BACKTEST.md) (318 weekends) the Sunday perp missed the open by 1.13% on average against 1.44% for Friday's close: a better centre, not thinner tails. |
| "Will Blend read it?" | Blend calls `lastprice(Asset::Stellar(token))`, which the guard answers. But Blend reverts on a missing price or one over 24 h old ([pool.rs](https://github.com/blend-capital/blend-contracts-v2/blob/main/pool/src/pool/pool.rs)), and today's guard has none on weeknights. Guard v2 serves the last price with its true timestamp. Blend fixes a pool's oracle at creation, so this is for **new** pools. <!-- TODO-BLEND: Guard v2 id + pool link --> |

## On-chain record (testnet)

Full list: [docs/TESTNET_LOG.md](docs/TESTNET_LOG.md). Check any hash: `curl -s https://horizon-testnet.stellar.org/transactions/<hash> | grep '"successful"'`.

| What | Link |
|---|---|
| `weekend_bell` v3 (live markets) | [`CBY7KWF4…RK2SZ6D`](https://stellar.expert/explorer/testnet/contract/CBY7KWF4AZPOCT2GSEPBWLUMMNUFTRMHEN2DLEFTCWEIOZ6XQRK2SZ6D) |
| Weekend 1 settles (18–21 Dec, v2) | [TSLA](https://stellar.expert/explorer/testnet/tx/bf60afd00694e794d20ce96d3a4c0f66881e7f9c533b778692262c76938b33b8), [QQQ](https://stellar.expert/explorer/testnet/tx/9425fe45e3cc8680d93b2182ac148ec89fc68c92d55b8e8e1175ecd1166cf23d), [VOO](https://stellar.expert/explorer/testnet/tx/adbfa757ce0cda84d7640842fbe93cfeecad84df43fd0df5d687420c66e8730f) |
| Weekend 2 (24–28 Dec, v3): opens, guard snapshot, capped push, borrow, settles | TODO-MON |
| Weekend Guard | [`CBHKP3SA…VHRBT`](https://stellar.expert/explorer/testnet/contract/CBHKP3SA52PUZVMQOWURMHXOS6VB4XXLMGVF4QXXRS7PFUYJZZTVHRBT), [Pyth refresh](https://stellar.expert/explorer/testnet/tx/e1ba05131fc8eeeb5339eb2f552c37610dfe9bcce36bf2914084a5c6ef8505cb) |
| Practice (test-key signer) | [`CDJUCKGK…QZQ3Q`](https://stellar.expert/explorer/testnet/contract/CDJUCKGKD6TI4VAH2C62KZ5N5Q2R634WO5CSZE7GKBO464JLPDFQZQ3Q), [a smart-account buy](https://stellar.expert/explorer/testnet/tx/f79e5f904b80d5322b3c6e7f31d6297c161c86e3c25c3d8b202f0a38ecf1ca5c) |

Ids: [`deployments/`](deployments/) and [`contracts/weekend-guard/deployment.testnet.json`](contracts/weekend-guard/deployment.testnet.json).

## Screens

<!-- TODO-SHOTS: add a 3×2 table from docs/screenshots/v4/: home.png (hero + weekend price feed panel), ticket.png (Higher/Lower ticket with "moves the forecast"), result.png (Won/Lost banner), developers.png (For developers: forecast, range, cost to move, guard status), lender-lab.png (replay chart / try to fake it), phone.png (375 px). Practice or ?mock=1 only, no live-weekend prices. Then delete the line below. The pre-redesign shots stay in docs/screenshots/ but are no longer shown. -->
New screenshots are on the way; the live app shows the current design.

## What's real vs mocked

- **Real:** Soroban contracts on testnet; Pyth Pro signed prices checked by Pyth's verifier; Hyperliquid's prices in practice.
- **Mocked:** test USDC and test stocks (worthless); QQQ and VOO stand in for JQQQ/SPXUX; practice prices are signed by **our test key**; weekend 2's bots are ours and labelled; the demo and `?mock=1` use synthetic prices.
- **Not audited:** our contracts (internal [review](docs/REVIEW_CONTRACT.md) only) and the OpenZeppelin smart accounts and Channels fee service we use.
- **No Pyth data in the repo** (Pyth's terms); tests use synthetic signed messages. Pyth's 09:30:00.000 price is Pyth's aggregate, not the official opening auction.

## Running it

```bash
npm ci && npm test                   # keeper (root workspace)
cd web && npm ci && npm run dev      # http://localhost:5173 (?deployment=sandbox for practice, ?mock=1 offline)
cd contracts && cargo test --lib     # Windows without MSVC: RUSTUP_TOOLCHAIN=stable-x86_64-pc-windows-gnu
```

Tests on 23 Dec: contracts 101, keeper 41 (one skips without our private Pyth archive), web 220. CI runs them on every push. Practice and live markets run 24/7 on GitHub Actions ([RUNBOOK](docs/RUNBOOK.md)).

**Docs:** [INTEGRATE](docs/INTEGRATE.md) · [SECURITY](docs/SECURITY.md) · [MECHANISM](docs/MECHANISM.md) · [ORACLE](docs/ORACLE.md) · [BACKTEST](docs/BACKTEST.md) · [ARCHITECTURE](docs/ARCHITECTURE.md) · [PRACTICE](docs/PRACTICE.md) · [SPEC](docs/SPEC.md) · [interface](contracts/weekend-bell/INTERFACE.md)

## Roadmap

1. Guard v2 on a real Blend testnet pool; a scorecard row per stock every weekend.
2. Pooled liquidity.
3. Before mainnet: a paid Pyth plan, a timelock or 2-of-N admin, an audit, and a legal check (US range markets on stock prices are regulated, as Kalshi's CFTC registration shows).

---

Price data: **[Pyth Network](https://pyth.network)** (Pyth Pro), verified on Stellar with Pyth's Lazer verifier. Practice prices: [Hyperliquid](https://hyperliquid.xyz) (trade.xyz). Built for Stellar Hacks: Full Orbit. [MIT](LICENSE).
