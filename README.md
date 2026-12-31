<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/brand/lockup-dark-bg.svg">
  <img src="docs/brand/lockup-light-bg.svg" alt="Weekend Bell" width="340">
</picture>

Weekend Bell is a weekend price feed for tokenized stocks on Stellar. It lets a lending pool like Blend keep pricing stock collateral while the market is closed, without trusting a number that one big trade can push around.

[![CI](https://github.com/LeonardoRyuta/weekend-bell/actions/workflows/ci.yml/badge.svg)](https://github.com/LeonardoRyuta/weekend-bell/actions/workflows/ci.yml) [![Stellar testnet](https://img.shields.io/badge/Stellar-testnet-E0B23F?labelColor=0A0F15)](deployments/testnet.json) [![SEP-40 oracle](https://img.shields.io/badge/oracle-SEP--40-E0B23F?labelColor=0A0F15)](docs/INTEGRATE.md) [![MIT](https://img.shields.io/badge/license-MIT-E0B23F?labelColor=0A0F15)](LICENSE)

**[▶ Video (2:34)](https://youtu.be/qcSEwxbBCPg)** · **[Live app](https://leonardoryuta.github.io/weekend-bell/)** · **[Try to fake it](https://leonardoryuta.github.io/weekend-bell/#/fake)** · **[Verify it yourself](https://leonardoryuta.github.io/weekend-bell/#/verify)** · check every claim: `npm ci && npm run judge`

<img src="docs/screenshots/v4/staircase.gif" alt="Try to fake it on the live site (read-only simulation on the latest Tesla test market): a +20% push makes the raw feed jump to $476.52; Weekend Guard steps $409.02, $421.29, $433.92 at 3% per 5 minutes and refuses $446.94, past ±10% of Friday's close" width="720">

<sub>The live site's read-only simulation on the latest Tesla test market. The same push done for real on testnet is in [What we tested](#what-we-tested).</sub>

## Why we built it

Tokenized stocks keep trading on weekends, but the exchanges don't. From Friday's close to Monday's open there's no official price, so a lender holding these tokens as collateral can either stop lending until Monday or trust whatever the last trade says. The second option is risky because weekend liquidity is thin. One sell order on a weekend moved a Nasdaq-100 perp 3.5% and liquidated a lot of traders ([The Defiant](https://thedefiant.io/news/defi/tradexyz-faces-backlash-after-whale-triggers-weekend-liquidations)).

Weekend prices do exist off chain. Bruce ATS says it did around $470M of weekend volume in a single week ([Finance Magnates](https://www.financemagnates.com/forex/trading-on-christmas-night-apex-ceo-says-bruce-weekend-volume-hit-470m/)). A Soroban contract can't read any of that, though. Blend reads prices in the SEP-40 format, and when we went through [Stellar's oracle list](https://developers.stellar.org/docs/data/oracles/oracle-providers) on 23 Dec, we couldn't find one that serves a stock price in that format on weekends.

## How it works

Every weekend there's a small market for each stock where you trade on where Monday's open will land. The market's current forecast is published as a SEP-40 price, so a Blend pool can read it like any other oracle. You also get a likely range and how much capital it would take to move the price.

A market can still be pushed, so lenders don't read it directly. They read Weekend Guard, which sits in front of it. The guard moves at most 3% every 5 minutes and works off a 5-minute average, so buying and selling back in the same transaction does nothing. If the forecast gets more than 10% away from Friday's close, the guard stops returning a price at all.

On Monday the market settles on Pyth's signed 9:30:00 opening price, which gets verified on chain. A separate grader contract with no admin then compares the closing forecast with Friday's close. We publish every result along with how many markets it's based on, good or bad.

<details><summary><b>How it fits together</b></summary>

```mermaid
flowchart LR
  T[Traders] -->|buy, sell| WB["Weekend Bell market<br/>one per stock per weekend"]
  WB -->|"SEP-40 lastprice:<br/>forecast + range + capital to move"| G["Weekend Guard<br/>3% per step, ±10% band"]
  G -->|lastprice| L["Lender<br/>(Blend pool)"]
  P["Pyth Pro signed open<br/>Mon 09:30:00.000 ET"] -->|"settle + grade"| WB
```

Contracts and keeper: [ARCHITECTURE.md](docs/ARCHITECTURE.md). Integrating the feed: [INTEGRATE.md](docs/INTEGRATE.md).

</details>

## What we tested

All of this ran on Stellar testnet, and every row links to the actual transactions.

| What happened | Transactions |
|---|---|
| We set up two real Blend v2 pools with the same reserves and $10,000 of collateral each, then pushed the price up 20%. The pool reading the raw price lent $10,259. The one reading our guard refused with Blend's own error `#1205` and still lent $8,549 at the real price. The push needed 922.49 USDC of capital and cost 18.27 USDC in fees, and the raw pool is left holding the bad debt. These were demo instances running Guard v2.2. | [raw pool lends 10,259](https://stellar.expert/explorer/testnet/tx/54498a034a6bf4a1b75f5b5daedcdc8745c21d52f8a9ebe58882ec9fcb2cf8a4), [guarded pool lends 8,549](https://stellar.expert/explorer/testnet/tx/399cf9d632bb448ae36fd7d0beb8f84af8a0a9b94e1b04fe2327069761053ede), [run](docs/TESTNET_LOG.md#attack-real-blend-two-blend-v2-pools-one-push-23-dec-2026) |
| During the live weekend 2 markets, we pushed Tesla's forecast up 6% against a real Blend pool and held it there. The guard only moved 3.00% ($392.09 to $403.95), so Blend's borrow limit went to $191.88 instead of $197.42, and when we asked for the difference Blend refused with `#1205`. One refresh after we sold back, the guard was at $392.09 again. Before the push, Blend had lent $185 against the weekend price (its limit was $186.29; with Friday's close it would have been $187.14). | [push](https://stellar.expert/explorer/testnet/tx/8f6724e3ca040be354e749e09132582c6c383b0f4f456cccf8e4b5a66c143768), [stored +3.00%](https://stellar.expert/explorer/testnet/tx/06788d187a7af2b997528ff9880145c60c0b73c96369094e16509d3da210ec5e), [sold back](https://stellar.expert/explorer/testnet/tx/8b498afbfdc732f847ba4444e616559c869b9d810da5564dab222a9d85861c6b), [back to $392.09](https://stellar.expert/explorer/testnet/tx/a8049e69aabf213c32108e8868b70c1da1f1aec73529697dc23ab2c9ce564722), [borrow](https://stellar.expert/explorer/testnet/tx/cd713465baab1b93479f517aab30aaa1a7499f56d51c63a7bcea1ae699eafaaa), [log](docs/TESTNET_LOG.md#live-weekend-2-24-28-dec-christmas) |
| A real Blend v2 pool uses the guard as its oracle. It lent $186 and refused $187. | [pool](https://stellar.expert/explorer/testnet/contract/CDSZ2MMAW4TR2XCOGRCZ4D3XQ7Q74UPOV3VOSIX4CY3NHYJOI2T43HTZ), [borrow at the limit](https://stellar.expert/explorer/testnet/tx/ef6016ace9fb0f40cd07ae20e01bd2d908e8e11f980794ce32a9a295dc419caa) |
| On a $100 demo market we pushed the forecast up 20%. The guard went to $103.00, then $106.09, then $109.27, and refused to serve $112.55. | [$103.00](https://stellar.expert/explorer/testnet/tx/403deab829e28aa0fad873f50b927b3a29105f697e8566f3915e1705b4adc47d), [$112.55 refused](https://stellar.expert/explorer/testnet/tx/79acec84302b9a37620abb675b3f42de3d639a614775c8ba00cf716785665b8c) |
| We also tried the push inside a single transaction: buy (forecast $100 to $106), call `refresh_mark`, sell back. Guard v2 stored $103.00, which is why we upgraded it. Version 2.1, live since 23 Dec, stored $100.00, and the attacker paid 11.68 USDC in fees for nothing. | [push tx](https://stellar.expert/explorer/testnet/tx/75016f52687be074703e916a828378c96159fdd731e019cb333d1a937a4514df), [v2.1 upgrade](https://stellar.expert/explorer/testnet/tx/688cbdf29845cc32a944ff79d65aef1537140369414ef0a4d55a1ee20ce7ce28) |
| Both weekends settled on Pyth's real Monday open for TSLA, QQQ and VOO. On weekend 2 the forecast ended up closer to the open than Friday's close for all three. That's only three markets, and the trading came from our own bots, so treat it as a first data point. | [TSLA settle](https://stellar.expert/explorer/testnet/tx/bf60afd00694e794d20ce96d3a4c0f66881e7f9c533b778692262c76938b33b8) (wk 1), [TSLA settle](https://stellar.expert/explorer/testnet/tx/392e7b287fee44c246debefe30eff4cbb8f894f07311b9bc12d5c878bacdc36c) (wk 2), [TSLA grade](https://stellar.expert/explorer/testnet/tx/ca63ceb434719b5ff95f6ff98b2521b51b835b3ffbcfdede59ac44087ee1f080) (wk 2) |
| The New Year weekend's markets opened on Thu 31 Dec, seconds after the 4 pm close. They trade until Sunday evening and settle on Monday 4 Jan. | opens: [TSLA](https://stellar.expert/explorer/testnet/tx/88fc799bf503a7328dfd6fb99272b4a4dab02038a87979e7415101e5ac574fe4), [QQQ](https://stellar.expert/explorer/testnet/tx/3a3c1e1391c7fa761cfd22487062d8c34e2630df03a89812628be2823fc2edfe), [VOO](https://stellar.expert/explorer/testnet/tx/14a670023cdd04f90241cc81881eb87fbcc1e593a6da0f9fc36782e0f73d27bc) |
| We replayed 318 past stock weekends using perp prices as a stand-in. A fake 50% push would have cost a lender reading the raw price $123,543 per $1M lent. Following the guard's rules, it lost nothing. | [Lender lab](https://leonardoryuta.github.io/weekend-bell/#/lab), [BACKTEST.md](docs/BACKTEST.md) |
| The scoring is a contract too. The grader has no admin, and it stores each weekend's forecast, Friday's close and the verified open. | [grader](contracts/wb-grader/README.md), `npm run grade -- --read` |
| More than 720 tests run on every push: 172 for the contracts, the rest for the keeper, the scripts and the web app. One command deploys a fresh market and attacks it. | `npm ci && npm run demo:attack:blend` |

**What it isn't yet.** It only runs on testnet and hasn't been audited. No lender uses it yet. All the weekend trading so far comes from bots we run (they're labeled in the app), not real users. QQQ and VOO stand in for the tokenized funds Stellar actually has (JQQQ and SPXUX). More detail in [what's real vs mocked](#whats-real-vs-mocked) and the [risk page](docs/RISK.md).

## How to run

You need Node 22. No keys, no wallet, and everything happens on Stellar testnet.

```bash
git clone https://github.com/LeonardoRyuta/weekend-bell.git && cd weekend-bell
npm ci && npm run judge
```

`npm run judge` is read-only and takes about a minute. It checks that the contracts on chain match the Wasm in this repo, then reads the transactions behind our claims and prints what we said next to what the chain says. The [Verify page](https://leonardoryuta.github.io/weekend-bell/#/verify) runs the same kind of checks in your browser.

If you'd rather see it work than read about it:

| Command | What you'll see | Time |
|---|---|---|
| `npm run demo:synthetic` | A fresh market gets deployed, traded, refuses three bad settlements, then settles and pays out | 2.5 min |
| `npm run demo:attack:blend` | Two new Blend pools, one push, and only the guarded one refuses the loan | 7 min |
| `npm run demo:attack:atomic` | Buy, refresh the guard and sell back in one transaction. The old guard falls for it and the current one doesn't | 13 min |
| `npm run grade -- --read` | The grader contract's record for each weekend | seconds |

You can also skip the terminal. In the [live app](https://leonardoryuta.github.io/weekend-bell/), "Try to fake it" lets you pick a push and see what the guard lets through, and the practice rounds run around the clock with free test money and no sign-up.

To run the tests or the app locally:

```bash
npm test                             # keeper
cd web && npm ci && npm run dev      # http://localhost:5173 (?deployment=sandbox for practice)
cd contracts && cargo test --lib     # Windows without MSVC: RUSTUP_TOOLCHAIN=stable-x86_64-pc-windows-gnu
```

[AGENTS.md](AGENTS.md) has every command with its expected output, plus the optional environment variables. The demos are explained step by step in [EVIDENCE.md](docs/EVIDENCE.md).

## Contracts on testnet

| Contract | Address |
|---|---|
| Weekend Bell v3, the live markets | [`CBY7KWF4AZPOCT2GSEPBWLUMMNUFTRMHEN2DLEFTCWEIOZ6XQRK2SZ6D`](https://stellar.expert/explorer/testnet/contract/CBY7KWF4AZPOCT2GSEPBWLUMMNUFTRMHEN2DLEFTCWEIOZ6XQRK2SZ6D) |
| Weekend Guard v2.1, the price lenders read | [`CCIMYFD65BWZUU7W3J74MAHGOQDZZ4CKVREPF725S3CE2F3IUZ5JXQV5`](https://stellar.expert/explorer/testnet/contract/CCIMYFD65BWZUU7W3J74MAHGOQDZZ4CKVREPF725S3CE2F3IUZ5JXQV5) |
| Blend v2 pool that uses the guard | [`CDSZ2MMAW4TR2XCOGRCZ4D3XQ7Q74UPOV3VOSIX4CY3NHYJOI2T43HTZ`](https://stellar.expert/explorer/testnet/contract/CDSZ2MMAW4TR2XCOGRCZ4D3XQ7Q74UPOV3VOSIX4CY3NHYJOI2T43HTZ) |
| Grader | [`CDVUMOJGEJT666MASY47NQ37NG5CKND4RCSCLLBO5WNBWMWDTEXUCRTH`](https://stellar.expert/explorer/testnet/contract/CDVUMOJGEJT666MASY47NQ37NG5CKND4RCSCLLBO5WNBWMWDTEXUCRTH) |
| Practice markets | [`CDJUCKGKD6TI4VAH2C62KZ5N5Q2R634WO5CSZE7GKBO464JLPDFQZQ3Q`](https://stellar.expert/explorer/testnet/contract/CDJUCKGKD6TI4VAH2C62KZ5N5Q2R634WO5CSZE7GKBO464JLPDFQZQ3Q) |

Older versions and the attack demo pools are in [EVIDENCE.md](docs/EVIDENCE.md) and [`deployments/`](deployments/).

## Scorecard

We fixed the rule on 22 Dec, before weekend 2: take the last forecast before trading closed, take Friday's close, and see which one landed nearer to Pyth's verified open.

| Weekend | Stock | Trades | Forecast missed by | Friday's close missed by | Settle |
|---|---|---|---|---|---|
| 1 (18–21 Dec, v2) | TSLA | 0 (prior only) | 2.01% | 2.02% | [tx](https://stellar.expert/explorer/testnet/tx/bf60afd00694e794d20ce96d3a4c0f66881e7f9c533b778692262c76938b33b8) |
| 1 | QQQ | 0 (prior only) | 0.07% | 0.33% | [tx](https://stellar.expert/explorer/testnet/tx/9425fe45e3cc8680d93b2182ac148ec89fc68c92d55b8e8e1175ecd1166cf23d) |
| 1 | VOO | 0 (prior only) | 0.05% | 0.30% | [tx](https://stellar.expert/explorer/testnet/tx/adbfa757ce0cda84d7640842fbe93cfeecad84df43fd0df5d687420c66e8730f) |
| 2 (24–28 Dec, v3) | TSLA | 76 (house bots) + 2 (our capped-push test) | 0.94% | 1.12% | [tx](https://stellar.expert/explorer/testnet/tx/392e7b287fee44c246debefe30eff4cbb8f894f07311b9bc12d5c878bacdc36c) |
| 2 | QQQ | 76 (house bots) | 0.44% | 0.68% | [tx](https://stellar.expert/explorer/testnet/tx/11cc3f59fdf2360b9bd78c8de0280f995b292f520ce0cabf71ce4d33875863d1) |
| 2 | VOO | 76 (house bots) | 0.24% | 0.48% | [tx](https://stellar.expert/explorer/testnet/tx/661abfc7e7bd944edd72a99a66e09a2b6fcf7c781f53e4eb9e8e3bf97c5b87d9) |

Weekend 1 had no trades, so its forecast was only our opening estimate and we don't count it. On weekend 2 the forecast was closer for all three stocks, measured against Thursday's close because of Christmas. The bots that traded it mostly follow a weekend perp price, so a good result says as much about the perp as about our market. Over 318 past stock-weekends that perp missed the open by 1.13% on average, against 1.44% for Friday's close ([BACKTEST.md](docs/BACKTEST.md)).

## Who it's for

Mainly people who run lending pools on Stellar and want to accept tokenized stocks. A new Blend pool can use the guard as its oracle, and `npm run pool:create` sets one up on testnet in about 3 minutes. Issuers who want their token accepted as collateral have the same problem from the other side. For any other Soroban contract it's one `lastprice` call ([INTEGRATE.md](docs/INTEGRATE.md)).

It's early. The Nasdaq-100 fund already on Stellar, JQQQ, holds $4.6M and none of it is in DeFi ([DefiLlama](https://defillama.com/rwa/asset/JQQQ)). DTCC plans to bring tokenized stocks and ETFs to Stellar in the first half of 2027 ([DTCC](https://www.dtcc.com/news/2026/may/27/tokenization-service-to-connect-with-stellar-public-blockchain-as-dtc-advances-multi-chain-strategy)), and we'd like lenders to have a weekend price by then.

[MARKET.md](docs/MARKET.md) compares this with DIA, Chainlink, Reflector and others, and covers who would pay for it. [FAQ.md](docs/FAQ.md) takes the hard questions, like "isn't this just a prediction market?" and "can't a whale push it?"

## What's real vs mocked

- **Real:** Soroban contracts on testnet; Pyth Pro signed prices checked by Pyth's verifier; Hyperliquid's prices in practice.
- **Mocked:** test USDC and test stocks (worthless); QQQ and VOO stand in for JQQQ/SPXUX; practice prices are signed by **our test key**; weekend 2's trades come from our house bots (`wb-alice`, `wb-bob`, `wb-carol`) and our own capped-push test (one buy, sold back), not users; the demo and `?mock=1` use synthetic prices.
- **Lender evidence over 318 past weekends** uses a perp as a stand-in for the forecast, not a real Weekend Bell market.
- **Not audited:** our contracts (internal [review](docs/REVIEW_CONTRACT.md) only) and the OpenZeppelin smart accounts and Channels fee service we use.
- **No Pyth data in the repo** (Pyth's terms); tests use synthetic signed messages. Pyth's 09:30:00.000 price is Pyth's aggregate, not the official opening auction.

## What's next

First, a timelock on the guard's admin and a lender willing to pilot it. Funds like JQQQ are priced at Monday's close, so they need their own kind of market. Before any mainnet launch we'd need a paid Pyth plan, an audit and legal advice, because range contracts on a single US stock are probably regulated as security-based swaps.

## Docs

- Using the feed: [INTEGRATE](docs/INTEGRATE.md), [contract interface](contracts/weekend-bell/INTERFACE.md)
- How it's built: [ARCHITECTURE](docs/ARCHITECTURE.md), [MECHANISM](docs/MECHANISM.md), [ORACLE](docs/ORACLE.md), [SPEC](docs/SPEC.md), [PRACTICE](docs/PRACTICE.md)
- What can go wrong: [RISK](docs/RISK.md), [SECURITY](docs/SECURITY.md), [automated checks](docs/AUDIT.md), [internal review](docs/REVIEW_CONTRACT.md)
- Proof: [EVIDENCE](docs/EVIDENCE.md), [every transaction](docs/TESTNET_LOG.md), [BACKTEST](docs/BACKTEST.md), [mainnet oracle scan](docs/MAINNET_SCAN.md)

---

Price data: **[Pyth Network](https://pyth.network)** (Pyth Pro), verified on Stellar with Pyth's Lazer verifier. Practice prices: [Hyperliquid](https://hyperliquid.xyz) (trade.xyz). Built for Stellar Hacks: Full Orbit. [MIT](LICENSE).
