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

- **A market makes the price.** Each weekend market splits Monday's move into 11–12 price ranges. The contract is always the counterparty, so the odds always exist. They give a forecast of Monday's open, a likely range and an on-chain cost to move it (`mark_cost`).
- **A guard serves it to lenders.** [Weekend Guard](contracts/weekend-guard/README.md) answers the call a Blend pool makes. It moves the lender's price at most 3% per 5-minute step and refuses anything beyond ±10% of Friday's close.
- **Monday grades it.** Settlement accepts exactly one message: Pyth Pro's signed 09:30:00.000 price, checked on chain by Pyth's own verifier. The score rule was fixed in advance.

## For judges: 3 minutes

1. **Open** https://leonardoryuta.github.io/weekend-bell/. No sign-up: a test wallet is made in the background and fees are paid for you.
2. **Place a practice bet.** Press **Higher** or **Lower** on the Tesla round, then **Buy $10**. The ticket shows what you'd win and how far your bet moves the forecast. Practice runs any hour, in 30-minute rounds on Hyperliquid's 24/7 prices.
3. **Run one verify command.** It needs the [Stellar CLI](https://developers.stellar.org/docs/tools/cli), but no wallet and no key. It prints the cheapest single trade that would move the newest practice forecast by 1%:
   ```bash
   C=CDJUCKGKD6TI4VAH2C62KZ5N5Q2R634WO5CSZE7GKBO464JLPDFQZQ3Q   # practice contract
   inv() { stellar contract invoke --network testnet --send=no \
     --source-account GBM42LKQIZN2TOWOM2C4FBU62GKDJAWIKMLOYQ6HVVMPUNUED6HYXFBU --id "$@"; }
   inv $C -- mark_cost --market_id $(( $(inv $C -- market_count) - 1 )) --target_bps 100
   ```
4. **See a settle.** [This transaction](https://stellar.expert/explorer/testnet/tx/5e8b861d58caeea7088433514319c9e090267961cbff2cd809b47e621bd3ac60) settles a v3 market on Pyth's real signed open, through Pyth's verifier. [Weekend 1's TSLA settle](https://stellar.expert/explorer/testnet/tx/bf60afd00694e794d20ce96d3a4c0f66881e7f9c533b778692262c76938b33b8) is a live Monday open.
   <!-- TODO-MON: add "Weekend 2's TSLA settle: <link>" -->

Optional, about 2.5 minutes from a fresh clone, with no wallet, CLI or key:

```bash
git clone https://github.com/LeonardoRyuta/weekend-bell.git && cd weekend-bell && npm ci && npm run demo:synthetic
```

It deploys a fresh contract, has bots trade, shows three rejected settle attempts, then settles and claims. The oracle is synthetic and labelled so. Node 22.x runs the demo; only the web lint needs 22.18+. More commands are in [AGENTS.md](AGENTS.md).

<!-- TODO-ATTACK: when `npm run demo:attack` lands, add one line: "Try to fake it: `npm run demo:attack` pushes a fresh market and shows the guard capping the lender's price (tx links printed)." -->

## Who it's for

- **Lenders and pool creators on Stellar** who want to accept stock or index-fund collateral without freezing at weekends. That means the index funds already issued here, Janus Henderson's [JQQQ](https://www.janushenderson.com/corporate/press-releases/janus-henderson-and-centrifuge-launch-blockchain-native-fund-tracking-the-nasdaq-100-index-jqqq/) and WisdomTree's [SPXUX](https://www.wisdomtree.com/onchain/tokenized-funds/spxux), and DTCC's tokenized stocks and ETFs, planned on Stellar for H1 2027 ([DTCC](https://stellar.org/case-studies/dtcc)). RedStone puts it plainly: "To be accepted by vault curators, an asset needs 24/7 pricing" ([RedStone](https://www.redstone.finance/blog/from-issuance-to-markets-pricing-rwas-on-stellar/)).
- **Weekend traders,** whose bets make the forecast. Nobody can lose more than they paid: there is no leverage and no liquidation.
- **Any Soroban contract** that wants a weekend stock price. It reads it with `lastprice`, by symbol or by token address ([INTEGRATE.md](docs/INTEGRATE.md)).

Today no lender uses it. QQQ and VOO in our markets are **stand-ins for JQQQ- and SPXUX-style collateral**. (Both funds are priced at NAV, which is struck at Monday's close rather than the 09:30 open, so a "Monday close" market is on the roadmap.)

<!-- TODO-BLEND: if the contracts lane deploys a Blend v2 testnet pool on Guard v2, add a "### On a real Blend pool" subsection here: pool id, factory tx, a weekend borrow priced by the forecast next to one priced by Friday's close, and the capped push. If no-go, add one line: "A real Blend pool was not deployed; the demo lender stands in, and docs/INTEGRATE.md shows how a new Blend pool would plug in." -->

## Business model (planned)

Nothing here earns money yet. This is the plan:

- **Reading the feed is free.** Any contract can call `lastprice`.
- **Traders pay a 1% fee** to the market's funder. In our 318-weekend [backtest](docs/BACKTEST.md), a funder facing a trader who used the Sunday perp signal averaged **+$127 per market** at depth b = $1,000.
- **Lenders sponsor depth.** A pool that wants its price to be expensive to fake funds the market's depth. That worst-case cost is fixed up front, like an oracle fee or an insurance premium:

  | Depth `b` | Cost to move the forecast +1% | Worst-case funder loss per weekend |
  |---|---|---|
  | $1,000 | about $156 | about $4,600 |
  | $3,000 | about $470 | about $13,800 |

  (Default ranges and a 1% fee. Both columns scale linearly with `b`; the backtest's average was a gain, not a loss.)
- **Later, pooled liquidity:** many funders per market, so deeper markets cost each of them less.

## Scorecard

**The rule**, fixed on 22 Dec 2026 before weekend 2: for each settled live market, compare **|forecast − open|** with **|Friday close − open|**, both as a share of the open. The forecast is the last `lastprice` before trading closed; the open is Pyth's verified 09:30:00.000 price. We always show n and never an "accuracy %". The same rows are on the site, under For developers → Track record.

| Weekend | Stock | Trades | \|forecast − open\| | \|Friday close − open\| | Settle |
|---|---|---|---|---|---|
| 1 (18–21 Dec, v2) | TSLA | 0 (prior only) | 2.01% | 2.02% | [tx](https://stellar.expert/explorer/testnet/tx/bf60afd00694e794d20ce96d3a4c0f66881e7f9c533b778692262c76938b33b8) |
| 1 | QQQ | 0 (prior only) | 0.07% | 0.33% | [tx](https://stellar.expert/explorer/testnet/tx/9425fe45e3cc8680d93b2182ac148ec89fc68c92d55b8e8e1175ecd1166cf23d) |
| 1 | VOO | 0 (prior only) | 0.05% | 0.30% | [tx](https://stellar.expert/explorer/testnet/tx/adbfa757ce0cda84d7640842fbe93cfeecad84df43fd0df5d687420c66e8730f) |
| 2 (24–28 Dec, v3) | TSLA | TODO-MON | TODO-MON | TODO-MON | TODO-MON |
| 2 | QQQ | TODO-MON | TODO-MON | TODO-MON | TODO-MON |
| 2 | VOO | TODO-MON | TODO-MON | TODO-MON | TODO-MON |

So far n = 3, and all three were priors. Weekend 1 had no trades, so its "forecast" was the opening spread we set from past gaps. We list it because it settled, not as evidence. Weekend 2 is the first with trading, by labelled bots that follow the Sunday perp price, plus anyone who joins.

<!-- TODO-MON fallback, if weekend 2 does not settle. Replace the three weekend-2 rows with:
| 2 (24–28 Dec, v3) | TSLA, QQQ, VOO | – | not run | not run | <reason, e.g. "no Pyth key after 24 Dec 18:09 UTC"> |
and the paragraph above with:
"Weekend 2 did not run: <reason>. The settlement path is proven by weekend 1's three live settles and by the v3 real-Pyth settle and settle_late below; the guard's weekend path by its tests<, the attack demo> and the lender replay. n stays 3, all priors." -->

<!-- TODO-REPLAY: when docs/BACKTEST.md has the lender replay, add one short subsection here, "### What a lender would have seen (318 past weekends)": a 4-row table (frozen Friday close / raw Sunday perp / Weekend Guard / Monday open) × (wrong liquidations, missed losses), the chart image, and one honest line: the guard bounds manipulation, not news gaps. -->

## The skeptic's table

| Doubt | Answer |
|---|---|
| "It's just a prediction market." | Its output is a price another contract reads. Weekend Guard reads Weekend Bell's `lastprice` by token address, and a demo lender values collateral through the guard: [guard pointed at v3](https://stellar.expert/explorer/testnet/tx/5de98e1041371b4bc5772069127aa5acd552cec60fab805810cba0c9f0ba6500), [a `lastprice` read](https://stellar.expert/explorer/testnet/tx/bf30f2a2612c4203368f286033506f2525cdcbaa622d7265b0a6e2fe8b5a43b5), [a borrow](https://stellar.expert/explorer/testnet/tx/dda81b52e4faac5f3e32e2fc6025840b7968ec33fd0450a56267a6bac3d5c1ca). These ran on a weekday, on the Pyth path. A weekend snapshot of a live forecast is scheduled for weekend 2. <!-- TODO-MON: refresh_mark tx --> |
| "It's another oracle guard." | Price guards choose among existing oracles and refuse when they disagree. No Stellar oracle has a stock price at the weekend, so a guard there can only freeze. Weekend Bell *makes* the missing price, with a range and a cost to move it. |
| "A whale can push it." | `mark_cost` prices that push before anyone trades (step 3 above). The guard then caps what a lender sees at 3% per step and ±10% of Friday's close. A lender test pushes the forecast 100×, and the attacker gets no more than the band allows. A live capped push is scheduled for weekend 2. <!-- TODO-MON: capped push tx. TODO-ATTACK: demo:attack link --> |
| "The admin picks the result." | Only Pyth's signed message at exactly 09:30:00.000 can settle a live market: [a v3 settle](https://stellar.expert/explorer/testnet/tx/5e8b861d58caeea7088433514319c9e090267961cbff2cd809b47e621bd3ac60). If that message still carries Friday's price, only the 09:35:00.000 message works: [`settle_late`](https://stellar.expert/explorer/testnet/tx/927d82f6f7b56381273c11433b7fa1113a5a69b587494bbc63584386bdd9ba37). The admin can still swap the verifier, and that is the main trust point. [SECURITY.md](docs/SECURITY.md) lists every admin power. In practice mode our test key signs the prices, so there we are the oracle. |
| "The bots just copy a perp." | Largely, yes. What the market adds is a range instead of a point, and a known price to move it. Our [backtest](docs/BACKTEST.md) of 318 market-weekends has the Sunday perp missing Monday's open by 1.13% on average, against 1.44% for Friday's close. It narrows the centre, not the tails: the biggest misses came from news after Sunday trading. |
| "Will Blend read it?" | Blend calls `lastprice(Asset::Stellar(token))`, and Weekend Guard answers that call ([`map_asset` wbTSLA](https://stellar.expert/explorer/testnet/tx/933041c029f6f2f028bd24150e22234ab0ebd42615a10c77a5b78d769d14a2fb)). But Blend reverts on a missing price or one older than 24 h ([pool.rs](https://github.com/blend-capital/blend-contracts-v2/blob/main/pool/src/pool/pool.rs)), and today's guard returns none on weeknights. So it suits the demo lender, not Blend yet. Guard v2 holds the last price with its true timestamp, so Blend's own 24 h rule decides. Blend sets its oracle when a pool is created, so this is for **new** pools. <!-- TODO-BLEND: Guard v2 id + pool link --> |

## On-chain record (testnet)

Every link opens stellar.expert. The full list is in [docs/TESTNET_LOG.md](docs/TESTNET_LOG.md).

| What | Link |
|---|---|
| `weekend_bell` v3 (live weekend markets, real Pyth verifier) | [`CBY7KWF4…RK2SZ6D`](https://stellar.expert/explorer/testnet/contract/CBY7KWF4AZPOCT2GSEPBWLUMMNUFTRMHEN2DLEFTCWEIOZ6XQRK2SZ6D), [deploy](https://stellar.expert/explorer/testnet/tx/eeefa268e474fb607299c2887aa9adb76ea576b27fde6d5062ad78ff3a6936bf) |
| v3 settle on Pyth's signed open (TSLA replay) and stale-open `settle_late` (VOO replay) | [`5e8b861d…`](https://stellar.expert/explorer/testnet/tx/5e8b861d58caeea7088433514319c9e090267961cbff2cd809b47e621bd3ac60), [`927d82f6…`](https://stellar.expert/explorer/testnet/tx/927d82f6f7b56381273c11433b7fa1113a5a69b587494bbc63584386bdd9ba37) |
| Live weekend 1 (18–21 Dec, v2), settled on the Monday 09:30:00.000 price | [TSLA](https://stellar.expert/explorer/testnet/tx/bf60afd00694e794d20ce96d3a4c0f66881e7f9c533b778692262c76938b33b8), [QQQ](https://stellar.expert/explorer/testnet/tx/9425fe45e3cc8680d93b2182ac148ec89fc68c92d55b8e8e1175ecd1166cf23d), [VOO](https://stellar.expert/explorer/testnet/tx/adbfa757ce0cda84d7640842fbe93cfeecad84df43fd0df5d687420c66e8730f) |
| Live weekend 2 (24–28 Dec, v3): opens, guard weekend snapshot, capped push, borrow on the forecast, settles | TODO-MON |
| Weekend Guard (lenders' router) and demo lender | [`CBHKP3SA…VHRBT`](https://stellar.expert/explorer/testnet/contract/CBHKP3SA52PUZVMQOWURMHXOS6VB4XXLMGVF4QXXRS7PFUYJZZTVHRBT), [real Pyth refresh](https://stellar.expert/explorer/testnet/tx/e1ba05131fc8eeeb5339eb2f552c37610dfe9bcce36bf2914084a5c6ef8505cb), [borrow](https://stellar.expert/explorer/testnet/tx/dda81b52e4faac5f3e32e2fc6025840b7968ec33fd0450a56267a6bac3d5c1ca) |
| Practice contract (Hyperliquid prices, our test-key signer) | [`CDJUCKGK…QZQ3Q`](https://stellar.expert/explorer/testnet/contract/CDJUCKGKD6TI4VAH2C62KZ5N5Q2R634WO5CSZE7GKBO464JLPDFQZQ3Q), [a $5 buy from a smart account](https://stellar.expert/explorer/testnet/tx/f79e5f904b80d5322b3c6e7f31d6297c161c86e3c25c3d8b202f0a38ecf1ca5c) |
| Pyth's own verifier (not ours) | [`CAYFT5JE…MRU52`](https://stellar.expert/explorer/testnet/contract/CAYFT5JE3UQTKT4Q6ZOZK4FXVYVT6RE3MFC7STA4UB6WAEGBT65MRU52) |

Contract ids are in [`deployments/testnet.json`](deployments/testnet.json), [`deployments/sandbox.json`](deployments/sandbox.json) and [`contracts/weekend-guard/deployment.testnet.json`](contracts/weekend-guard/deployment.testnet.json). Check any transaction with `curl -s https://horizon-testnet.stellar.org/transactions/<hash> | grep '"successful"'`.

## Screens

<!-- TODO-SHOTS: add a 3×2 table from docs/screenshots/v4/: home.png (hero + weekend price feed panel), ticket.png (Higher/Lower ticket with "moves the forecast"), result.png (Won/Lost banner), developers.png (For developers: forecast, range, cost to move, guard status), lender-lab.png (replay chart / try to fake it), phone.png (375 px). Practice or ?mock=1 only, no live-weekend prices. The pre-redesign shots stay in docs/screenshots/ but are no longer shown. -->
Fresh screenshots of the current app are being captured. The live app is the best view meanwhile.

## What's real vs mocked

| Part | Real | Mocked or simplified |
|---|---|---|
| Network and money | Soroban contracts on Stellar **testnet** | Test USDC we issue, worth nothing; no mainnet |
| Weekend markets (TSLA, QQQ, VOO) | Pyth Pro signed prices, verified on chain by **Pyth's verifier** | QQQ and VOO stand in for JQQQ- and SPXUX-style collateral; the Pyth key is a trial key |
| Practice (Tesla, US100, US500) | Hyperliquid's 24/7 perp prices; the same contract code and SEP-40 feed | Perps, not the stocks; signed by **our test key**, so we are the oracle there ([PRACTICE.md](docs/PRACTICE.md)) |
| Traders | Anyone with a testnet wallet | Weekend 2's bots are ours and labelled in `deployments/testnet.json` |
| Weekend Guard and lender | Deployed; a real Pyth refresh, `lastprice` read and borrow | Valueless test stocks (wbTSLA, wbQQQ, wbVOO); the weekend path is tested, and its first live run is scheduled for weekend 2 |
| Accounts and fees | OpenZeppelin smart accounts (Privy, passkey or test key); fees sponsored by OpenZeppelin Channels | Unaudited by us, testnet only |
| `npm run demo:synthetic`, `?mock=1` | Real transactions / the real UI | Synthetic prices, labelled as such |

This repo holds **no Pyth payloads or prices**, because Pyth's terms forbid redistribution; tests run on synthetic signed messages. Pyth's 09:30:00.000 price is Pyth's aggregate, not the exchange's official opening auction. The internal [security review](docs/REVIEW_CONTRACT.md) is not a third-party audit.

## Running it

```bash
npm ci && npm test                   # keeper (root workspace)
cd web && npm ci && npm run dev      # http://localhost:5173 (?deployment=sandbox for practice, ?mock=1 offline)
cd contracts && cargo test --lib     # Windows without MSVC: RUSTUP_TOOLCHAIN=stable-x86_64-pc-windows-gnu
```

Test counts on 23 Dec: contracts 101, keeper 41 (one needs our private Pyth archive and skips on a fresh clone), web 220 in 40 files. CI runs all of them on every push. Both modes run 24/7 on a self-relaying GitHub Actions job, with no PC in the loop ([RUNBOOK.md](docs/RUNBOOK.md)).

## Deeper docs

[INTEGRATE](docs/INTEGRATE.md) (read the feed) · [SECURITY](docs/SECURITY.md) (admin powers, trust) · [MECHANISM](docs/MECHANISM.md) (LMSR, `mark_cost`) · [ORACLE](docs/ORACLE.md) (settlement on Pyth) · [BACKTEST](docs/BACKTEST.md) · [ARCHITECTURE](docs/ARCHITECTURE.md) · [PRACTICE](docs/PRACTICE.md) · [RUNBOOK](docs/RUNBOOK.md) · [SPEC](docs/SPEC.md) · [TESTNET_LOG](docs/TESTNET_LOG.md) · [contract interface](contracts/weekend-bell/INTERFACE.md)

## Roadmap

1. Weekend Guard v2 on a real Blend testnet pool, then a scorecard row per stock every weekend.
2. Pooled liquidity, so many funders share each market's depth.
3. Before mainnet: a paid Pyth Pro plan, a timelock or 2-of-N admin on `set_verifier` and the guard's `upgrade`, and an independent audit.
4. A legal check: range markets on US securities prices are regulated in the US (Kalshi is CFTC-registered), so mainnet would start with non-US users, or with a lender-funded market maker as the only trader.

---

Price data: **[Pyth Network](https://pyth.network)** (Pyth Pro), verified on Stellar with Pyth's Lazer verifier. Practice prices: [Hyperliquid](https://hyperliquid.xyz) (trade.xyz). Built for Stellar Hacks: Full Orbit. [MIT](LICENSE).
