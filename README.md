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
| We replayed 318 past stock weekends using perp prices as a stand-in. A fake 50% push would have cost a lender reading the raw price $123,543 per $1M lent. Following the guard's rules, it lost nothing. | [Lender lab](https://leonardoryuta.github.io/weekend-bell/#/lab), [BACKTEST.md](docs/BACKTEST.md) |
| The scoring is a contract too. The grader has no admin, and it stores each weekend's forecast, Friday's close and the verified open. | [grader](contracts/wb-grader/README.md), `npm run grade -- --read` |
| There are about 670 tests and CI is green. One command deploys a fresh market and attacks it. | `npm ci && npm run demo:attack:blend` |

**What it isn't yet.** It only runs on testnet and hasn't been audited. No lender uses it yet. All the weekend trading so far comes from bots we run (they're labeled in the app), not real users. QQQ and VOO stand in for the tokenized funds Stellar actually has (JQQQ and SPXUX). More detail in [what's real vs mocked](#whats-real-vs-mocked) and the [risk page](docs/RISK.md).

## If you're judging this
0. **Check every claim above in one step:** `npm ci && npm run judge` (read-only, no keys, under a minute). It runs `npm run verify` (on-chain Wasm = committed `dist/` sha256, TTLs), then reads each proof transaction from Horizon and prints claim, transaction, expected and on-chain value. Add `-- --tests` for the test counts. The same checks run in your browser: **[Verify it yourself](https://leonardoryuta.github.io/weekend-bell/#/verify)**.
1. Open the [live app](https://leonardoryuta.github.io/weekend-bell/) → **[Try to fake it](https://leonardoryuta.github.io/weekend-bell/#/fake)**: pick a push, see the capital it needs and what the guard lets through.
2. **Practice:** Higher or Lower on Tesla, **Buy $10**. No sign-up, fees paid for you.
3. Clone and run: `npm ci && npm run demo:attack:closure` (about 7 min, no wallet or key).
4. The one-transaction push: `npm run demo:attack:atomic` (about 13 min). One attacker transaction buys, calls `refresh_mark` on Guard v2 and v2.1, and sells back: v2 stores +3%, v2.1 stores the honest price.
5. The report card is a contract: `npm run grade -- --read` prints each weekend's forecast vs Friday's close vs the verified open, from the admin-less [grader](contracts/wb-grader/README.md) (weekend 1: graded, not scored, no trades).
6. Attack real Blend: `npm run demo:attack:blend` (about 7 min) deploys two Blend v2 pools from Blend's own Wasm, one priced by the raw forecast, one by Weekend Guard v2.2, and pushes the forecast +20%. The raw pool lends 10,259 USDC against $10,000 of collateral; the guarded pool is refused by Blend's own `#1205`, because moving the forecast one step costs less than that step could extract ([capacity](contracts/weekend-guard/README.md#v22-a-cost-of-corruption-check-and-capacity-demo-instances-only), [recorded run](docs/TESTNET_LOG.md#attack-real-blend-two-blend-v2-pools-one-push-23-dec-2026)).


<a id="run-it-yourself"></a>
<details><summary><b>Run it yourself: the verify command, the demos and every transaction</b></summary>

**Read the capital a push needs** ([Stellar CLI](https://developers.stellar.org/docs/tools/cli), no wallet or key). It prints the cheapest single trade that moves the newest practice forecast by 1%:
```bash
C=CDJUCKGKD6TI4VAH2C62KZ5N5Q2R634WO5CSZE7GKBO464JLPDFQZQ3Q   # practice contract
inv() { stellar contract invoke --network testnet --send=no \
  --source-account GBM42LKQIZN2TOWOM2C4FBU62GKDJAWIKMLOYQ6HVVMPUNUED6HYXFBU --id "$@"; }
inv $C -- mark_cost --market_id $(( $(inv $C -- market_count) - 1 )) --target_bps 100
```
Amounts have 7 decimals: `"cost":"2184076755"` is $218.41 of test USDC. That is capital, not a loss: sold back at once, the pusher loses only the fees.

**See a settle** on Pyth's signed Monday open: [weekend 1, TSLA](https://stellar.expert/explorer/testnet/tx/bf60afd00694e794d20ce96d3a4c0f66881e7f9c533b778692262c76938b33b8) (live) and [v3](https://stellar.expert/explorer/testnet/tx/5e8b861d58caeea7088433514319c9e090267961cbff2cd809b47e621bd3ac60) (replay). Weekend 2's TSLA settle, Mon 28 Dec: [392e7b28…](https://stellar.expert/explorer/testnet/tx/392e7b287fee44c246debefe30eff4cbb8f894f07311b9bc12d5c878bacdc36c).

**End to end, 2.5 minutes** (Node 22): `git clone https://github.com/LeonardoRyuta/weekend-bell.git && cd weekend-bell && npm ci && npm run demo:synthetic` deploys a fresh contract, trades, rejects three bad settles, then settles and claims, on a labelled synthetic oracle. More: [AGENTS.md](AGENTS.md).

**The attack.** `npm run demo:attack` deploys a fresh market, Weekend Guard and two lenders on a labelled synthetic oracle, pushes the forecast +20% and prints every transaction. Its outer ranges are wider than the live ones (edges at ±20%), so the ±10% band can be shown; a live forecast can't leave about ±7%. Outside Friday 00:00 to Monday 23:59 UTC the v1 guard refuses weekend prices outright, so `npm run demo:attack:closure` (about 7 minutes) deploys Guard v2 with a market closure set to now, the same `set_closures` call the live guard uses for Christmas, and 60 s between steps instead of 300 s.

| Run on 23 Dec | Transaction |
|---|---|
| Push the forecast +20% (3,074.97 test USDC of capital, held) | [push](https://stellar.expert/explorer/testnet/tx/2376916196df2b62a668a2192160b45e41ca7f7b5f27be9b4411a62f8dce6095) |
| Raw lender lends 900 USDC on $1,000 of collateral | [900](https://stellar.expert/explorer/testnet/tx/00b5b742ba7f36c2ee3fc8720c58529b9f052c646b571c3f5e4c1c8d040f7eb6) |
| Guard serves $103.00; guarded lender lends 772.50 | [$103.00](https://stellar.expert/explorer/testnet/tx/403deab829e28aa0fad873f50b927b3a29105f697e8566f3915e1705b4adc47d), [772.50](https://stellar.expert/explorer/testnet/tx/942c4e86eeade29f5d09ea414b24be7ea0ac9f4f5e646910cb2e0212ce5324e3) |
| Then $106.09 and $109.27; the 4th step ($112.55) is past ±10%, so the guard serves nothing and the next borrow is refused | [`Diverged`](https://stellar.expert/explorer/testnet/tx/79acec84302b9a37620abb675b3f42de3d639a614775c8ba00cf716785665b8c) |
| Guarded lender: 819.55 in all, under its 825 cap | [819.55](https://stellar.expert/explorer/testnet/tx/44751351544cd6c5c561eac206bfda37e278ce66b75cc270d835937f2ebc6eb3) |

**Flash push.** The push above is held. A push bought and sold back in one transaction costs only the 1% fee each way, about $3.34 per 3% at b = 300. Guard v2 and v1 stored such a push, one 3% step at a time. Since 23 Dec the live Guard v2 runs **v2.1** ([upgrade tx](https://stellar.expert/explorer/testnet/tx/688cbdf29845cc32a944ff79d65aef1537140369414ef0a4d55a1ee20ce7ce28)): `refresh_mark` stores the forecast's 5-minute time-weighted average, and a trade inside the same transaction has zero weight. `npm run demo:attack:atomic` shows it on testnet: [one attacker transaction](https://stellar.expert/explorer/testnet/tx/75016f52687be074703e916a828378c96159fdd731e019cb333d1a937a4514df) bought (forecast $100 → $106 mid-transaction), called `refresh_mark` on a Guard v2 and a Guard v2.1, and sold back. v2 stored $103.00, v2.1 $100.00, and the attacker paid 11.68 USDC in fees. A push held in the open still counts for the time it is held (at most 3% per 5 minutes, inside ±10%), and anyone can trade against it meanwhile. Full math: [RISK.md](docs/RISK.md#cost-of-attack).

</details>

## For judges, by criterion
| Criterion | What to check |
|---|---|
| **Working product (30)** | [Live app](https://leonardoryuta.github.io/weekend-bell/) any hour; weekend 1 [settled on Pyth](https://stellar.expert/explorer/testnet/tx/bf60afd00694e794d20ce96d3a4c0f66881e7f9c533b778692262c76938b33b8); a [Blend pool borrow](https://stellar.expert/explorer/testnet/tx/ef6016ace9fb0f40cd07ae20e01bd2d908e8e11f980794ce32a9a295dc419caa) priced by the guard; `npm run demo:attack:closure`; weekend 2 [settled](https://stellar.expert/explorer/testnet/tx/392e7b287fee44c246debefe30eff4cbb8f894f07311b9bc12d5c878bacdc36c) and [graded on chain](https://stellar.expert/explorer/testnet/tx/ca63ceb434719b5ff95f6ff98b2521b51b835b3ffbcfdede59ac44087ee1f080) on Mon 28 Dec: forecast closer than the close on 3 of 3, n = 3, house bots only |
| **Innovation (25)** | A price made by a market, served as SEP-40 with a range and the capital to move it; settlement on one exact signed Pyth message, with a stale-open fallback ([ORACLE.md](docs/ORACLE.md)); a guard that holds the last good price on holidays ([SECURITY.md](docs/SECURITY.md)) |
| **Market fit (25)** | Blend's own Wasm lent against it ([below](#on-a-real-blend-pool)), and two Blend pools under attack showed the difference (`demo:attack:blend`); `capacity` tells a pool how much it can safely lend ($5,283.88 against the live TSLA market on Sun 27 Dec); `npm run pool:create` puts the guard in front of a new Blend pool in about 3 minutes ([five-minute integration](docs/INTEGRATE.md#five-minute-integration)); [where this fits](#where-this-fits); [who pays](#business-model-planned). No lender uses it yet |
| **Code quality (20)** | Tests: contracts 172, keeper 129, web 385; line coverage about 96% / 82% / 68%; CI on every push; on-chain Wasm matches `dist/` sha256; [automated checks](docs/AUDIT.md) (property tests, fuzzing, `cargo audit`; not a third-party audit); [SECURITY.md](docs/SECURITY.md), [RISK.md](docs/RISK.md), [internal review](docs/REVIEW_CONTRACT.md) |

## Where this fits

> Script3, Blend's developer, after the YieldBlox exploit (a thin market, Sunday 22 Feb 2026, 00:10 UTC): **"Exploiting the oracle just becomes a cost function."** ([post](https://x.com/script3official/status/2029289721114051073))
>
> Weekend Bell prices that function on chain. `mark_cost` is the capital a push needs; the guard caps what it buys; and **`capacity`** (Guard v2.2) turns the cost into a limit: the most borrowing the forecast can back right now. About **$18.8 of borrowing per $1 of depth** at 1×: b = $300 backs ≈ $5.6k, $3k ≈ $56.5k, $10k ≈ $188k. A $1M pool needs b ≈ $58k on a typical weekend, $87k on 95% of them ([BACKTEST](docs/BACKTEST.md#capacity-how-much-depth-a-pool-needs-23-dec-2026)). Live, at b = 300, that is thin, and the guard says so on chain: on Sun 27 Dec a v2.2 guard reading the live TSLA market gave `capacity` **$5,283.88**, and `coc_quote` showed one 3% push costs $158.52 to unlock $56.69 of borrowing ([recorded](docs/TESTNET_LOG.md#poolcreate-a-blend-v2-pool-behind-weekend-guard-in-one-command-24-dec-2026)). The live guard runs v2.1; v2.2 runs on demo instances.

The ecosystem is adding limits. Weekend Bell supplies the weekend price they apply to.

A read-only scan of Stellar mainnet oracles on Sat 26 Dec found no weekend stock price: six of seven oracle contracts list no stock, and the one ETF (RedStone's SPXU) carried Thursday's close under a newer timestamp ([MAINNET_SCAN](docs/MAINNET_SCAN.md)).

| Read on 24 Dec 2026 | Weekend price from | Says what it costs to fake | Refuses a cheap move | Graded against Monday | On Stellar |
|---|---|---|---|---|---|
| **Weekend Bell** | A Soroban market on Monday's open (test money; trades so far from our bots) | Yes, on chain: `mark_cost`; `capacity` turns it into a lending limit (v2.2) | Guard: 3% per 5 min, ±10% band, 5-min average; v2.2 also refuses a step cheaper than the loan it unlocks | Yes, on chain, against Pyth's signed 09:30 open | Testnet |
| DIA 24/7 feeds ([blog](https://www.diadata.org/blog/post/dia-launches-24-7-price-feeds-for-tokenized-stocks/), 9 Dec) | Tokenized-stock and perp venues: Hyperliquid, Binance, Bybit, xStocks, OKX, Uniswap | Not stated | Holds the last price, marked stale, when its sources disagree past a threshold | No | No: Arbitrum, Avalanche, Robinhood Chain |
| Chainlink 24/7 Smoothed equity feeds ([docs](https://docs.chain.link/data-feeds/tokenized-equity-feeds)) | Perp markets, smoothed | Not stated | No; it smooths | No | Not stated for these feeds |
| Reflector step cap ([commit](https://github.com/reflector-network/reflector-node/commit/cb138a3c94), 22 Dec) | No stock feeds listed | Not stated | Caps, does not refuse: at most 2% per minute of its timeframe | No | Yes, mainnet |
| Signed feeds that hold Friday's close | The last close, flagged closed | Not stated | Yes: refuse a step past a limit | No | Yes |
| Multi-oracle guards | Their sources; no Stellar source has a weekend stock price | Not stated | Yes: no price when sources disagree or jump | No | Yes |
| Off-chain weekend gauges (Solana) | Token, perp and pool quotes, off-chain | Some use DEX depth as a confidence input | No | Yes, off-chain | No |

These fit together. A multi-oracle guard, or a signed feed's second-opinion check, can read Weekend Bell as one more source: a weekend price with its range, its cost to move and a Monday grade. If a 24/7 feed comes to Stellar, a guard could compare the two.
- **Reflector's** step cap is the same idea as Weekend Guard's 3% per 5 minutes, on its crypto and FX feeds; the guard applies it to stocks.
- **The Blend v3 proposal** adds a per-reserve `max_price_age` and `borrow_limit` ([spec](https://github.com/zenith-protocols/blend-v3-proposal/blob/main/spec/pool.md)). They decide how old a price a pool takes; Weekend Bell gives it a fresh one at weekends.


## Who it's for

- **Stellar lenders and pool creators** taking tokenized stocks as collateral: [DTCC's](https://www.dtcc.com/news/2026/may/27/tokenization-service-to-connect-with-stellar-public-blockchain-as-dtc-advances-multi-chain-strategy) tokenized stocks and ETFs from H1 2027, and any 24/7 stock token. RedStone: "To be accepted by vault curators, an asset needs 24/7 pricing" ([blog](https://www.redstone.finance/blog/from-issuance-to-markets-pricing-rwas-on-stellar/)).
- **Issuers** who want their token accepted as collateral.
- **Any Soroban contract** that needs a weekend stock price: one `lastprice` call ([INTEGRATE.md](docs/INTEGRATE.md)).
- **Weekend traders**, whose trades would make the forecast. Today there are none: weekend 2's trades come from our house bots. No leverage: nobody loses more than they paid.

**Size.** Tokenized stocks are $3.6B across chains ([rwa.xyz](https://app.rwa.xyz/stocks)), but only about $30M of them is lent against anywhere (Token Terminal via [Crypto Briefing](https://cryptobriefing.com/aave-v4-leads-tokenized-stock-deposits/)). On Stellar, RWAs total $5B ([rwa.xyz](https://app.rwa.xyz/networks/stellar)), and the Nasdaq-100 fund JQQQ holds $4.6M with $0 in DeFi ([DefiLlama](https://defillama.com/rwa/asset/JQQQ)). Lenders are missing a weekend price they can trust, not stocks. DTCC brings tokenized stocks to Stellar in H1 2027.

No lender uses Weekend Bell yet. Our QQQ and VOO markets are **stand-ins**. The funds already on Stellar, [JQQQ](https://www.janushenderson.com/corporate/press-releases/janus-henderson-and-centrifuge-launch-blockchain-native-fund-tracking-the-nasdaq-100-index-jqqq/) and [SPXUX](https://www.wisdomtree.com/onchain/tokenized-funds/spxux), price at NAV once a day, at Monday's close, not the open, so they would need a Monday-close market (roadmap).

<details><summary><b>What a lender gains</b> (318 past stock-weekends, guard rules on a perp stand-in)</summary>

Per $1M lent per stock-weekend ([BACKTEST.md](docs/BACKTEST.md#what-a-lender-gains-23-dec-2026)). The guard's input here is a Hyperliquid perp standing in for the forecast, not a real Weekend Bell market. No option had bad debt on these weekends, so the gain is in borrowers and loan limits, not dollars saved:

| Weekend option | Loan limit open | At-risk debt unflagged | Wrongful liquidations | Safe limit if pushed +50% |
|---|---|---|---|---|
| Pause | 0% | $10,615 | $0 | – |
| Frozen close + 0.95% haircut | 74.3% | $5,202 | $872 | 90.3% |
| Raw 24/7 perp | 75% | $997 | $582 | 59.6% |
| Weekend Guard rules, on a perp stand-in | 75% | $5,350 | **$445** | **82.1%** |

At the same risk flagged, half the wrongful liquidations of a haircut; at the same $0 loss to a push, 26% more lending than a raw perp. The perp flags more risk, and a plain frozen close can't be pushed at all.

</details>

## On a real Blend pool

A Blend v2 lending pool on testnet uses **Weekend Guard v2** as its oracle: test wbTSLA as collateral, test USDC to borrow. It runs Blend's own Wasm, deployed from the code hashes Blend uploaded to testnet, not a fork. Details: [BLEND.md](contracts/weekend-guard/BLEND.md).

| | |
|---|---|
| Blend pool `WeekendGuard` | [`CDSZ2MMA…3HTZ`](https://stellar.expert/explorer/testnet/contract/CDSZ2MMAW4TR2XCOGRCZ4D3XQ7Q74UPOV3VOSIX4CY3NHYJOI2T43HTZ) ([deployed by the pool factory](https://stellar.expert/explorer/testnet/tx/b7672f5a52e979473374f0dc7e8dcaebbf6cd96bf19d5c6b98aed3994adee323)) |
| Its oracle, Weekend Guard v2 | [`CCIMYFD6…JXQV5`](https://stellar.expert/explorer/testnet/contract/CCIMYFD65BWZUU7W3J74MAHGOQDZZ4CKVREPF725S3CE2F3IUZ5JXQV5) |
| Borrow 500 USDC on 10 wbTSLA, on a weeknight | [tx](https://stellar.expert/explorer/testnet/tx/f7b26490ede55cc303dcbc31355e399f00fd5e49117ffa704279c5bf0de9739e) |
| Borrow exactly at the limit: 1 wbTSLA × $392.11 × 0.50 × 0.95 = $186.25 | [186 USDC passes](https://stellar.expert/explorer/testnet/tx/ef6016ace9fb0f40cd07ae20e01bd2d908e8e11f980794ce32a9a295dc419caa); 187 is refused (`#1205`, in simulation) |

- **What it proves:** Blend's own code priced a loan from the guard. At the same moment (Wed 23 Dec, 02:05 UTC) the v1 guard returned `None`, which makes Blend revert. Guard v2 served Tuesday's Pyth close with its true timestamp, and Blend's own 24 h rule accepted it.
- **Honest notes:** we run our own backstop, because activating a pool on Blend's shared testnet backstop takes about 168k BLND of LP, and Blend's faucet pays 5k per account. Blend fixes a pool's oracle at creation, so this is for **new** pools. The weekend path (forecast snapshots into the pool) ran in weekend 2: a [borrow at the weekend mark](https://stellar.expert/explorer/testnet/tx/cd713465baab1b93479f517aab30aaa1a7499f56d51c63a7bcea1ae699eafaaa) and a [held +6% push stored as +3%](https://stellar.expert/explorer/testnet/tx/06788d187a7af2b997528ff9880145c60c0b73c96369094e16509d3da210ec5e).

## Business model (planned)

Nothing earns money yet.
- **Reading the feed is free.**
- **A sponsor pays a flat fee per stock per weekend**: a lender, or an issuer that wants its token used as collateral. It funds the market's depth, with a worst case fixed before the weekend starts.
- **Traders pay a 1% fee**; we propose a 20% protocol share.

| Scenario (every input is an assumption) | Pilot, Q1 2027 | After DTCC, H2 2027 | Mature |
|---|---|---|---|
| Sponsored stocks per weekend | 3 | 15 | 50 |
| Depth `b` | $1k | $3k | $10k |
| Weekend volume per market | $5k | $30k | $150k |
| Service fee per market-weekend | $100 | $250 | $500 |
| Protocol share of the 1% fee | $10 | $60 | $300 |
| **Protocol revenue a year** (× 52) | **≈ $17k** | **≈ $242k** | **≈ $2.1M** |

**Capacity sizes the deal.** "How much depth does a pool need?" is now a number the guard computes on chain. A pool can set its weekend borrow cap to `capacity` and pay nothing, or sponsor the depth it wants to lend against: $1M of weekend borrowing needs b ≈ $53k–87k at 1×, double at 2× safety. That is the sponsor's product.

**The honest catch.** Depth is not what keeps a lender safe: a flash push costs only fees at any depth. The guard keeps lenders safe, and it is free. Depth makes a held push tie up more capital and widens the range the market can express. It also has a worst case: about $4.6k per stock-weekend at b = $1k, more than a $1M pool earning 5% takes in a month (about $960 a week). So sponsorship pays only for issuers or for pools with several million of stock collateral, which is the DTCC column, not today. Our backtest's average for the funder was +$127 per market at b = $1k, against one simulated strategy; worst market −$4.6k. Break-even is about 10 sponsored markets at $250 (a Pyth plan plus one part-time operator).

## Scorecard

**Graded in public.** The rule, fixed on 22 Dec before weekend 2: per settled live market, **|forecast − open|** against **|Friday close − open|**, as a share of the open. The forecast is the last `lastprice` before trading closed; the open is Pyth's verified 09:30:00.000 price. Always with n, never an "accuracy %".

| Weekend | Stock | Trades | \|forecast − open\| | \|Friday close − open\| | Settle |
|---|---|---|---|---|---|
| 1 (18–21 Dec, v2) | TSLA | 0 (prior only) | 2.01% | 2.02% | [tx](https://stellar.expert/explorer/testnet/tx/bf60afd00694e794d20ce96d3a4c0f66881e7f9c533b778692262c76938b33b8) |
| 1 | QQQ | 0 (prior only) | 0.07% | 0.33% | [tx](https://stellar.expert/explorer/testnet/tx/9425fe45e3cc8680d93b2182ac148ec89fc68c92d55b8e8e1175ecd1166cf23d) |
| 1 | VOO | 0 (prior only) | 0.05% | 0.30% | [tx](https://stellar.expert/explorer/testnet/tx/adbfa757ce0cda84d7640842fbe93cfeecad84df43fd0df5d687420c66e8730f) |
| 2 (24–28 Dec, v3) | TSLA | 76 (house bots) + 2 (our capped-push test) | 0.94% | 1.12% | [tx](https://stellar.expert/explorer/testnet/tx/392e7b287fee44c246debefe30eff4cbb8f894f07311b9bc12d5c878bacdc36c) |
| 2 | QQQ | 76 (house bots) | 0.44% | 0.68% | [tx](https://stellar.expert/explorer/testnet/tx/11cc3f59fdf2360b9bd78c8de0280f995b292f520ce0cabf71ce4d33875863d1) |
| 2 | VOO | 76 (house bots) | 0.24% | 0.48% | [tx](https://stellar.expert/explorer/testnet/tx/661abfc7e7bd944edd72a99a66e09a2b6fcf7c781f53e4eb9e8e3bf97c5b87d9) |

Graded in public: on weekend 2 the forecast was closer to Monday's open than Friday's close on **3 of 3** markets (the reference is Thursday 24 Dec's close, because of Christmas). n = 3 with trades, all from our house bots (`wb-alice`, `wb-bob`, `wb-carol`), which follow the Sunday perp, plus our one capped-push test on TSLA, sold back 11 minutes later; weekend 1's 3 rows are priors. 3 markets is far too few to call the forecast better. It shows the loop works: trade, serve, settle on Pyth, grade. The on-chain grader agrees ([TSLA](https://stellar.expert/explorer/testnet/tx/ca63ceb434719b5ff95f6ff98b2521b51b835b3ffbcfdede59ac44087ee1f080), [QQQ](https://stellar.expert/explorer/testnet/tx/68d8ba7c9724877be439dec1c0a2f0685826b1f887ba7b810275a38930365e87), [VOO](https://stellar.expert/explorer/testnet/tx/536320b42c3b1662af54b36ad91a58a9d9e423feaf82378853221d578a79a27f)): `scorecard()` = graded 6, scored 3, wins 3. Prices: Pyth Network.

Weekend 1's rows are priors: it had no trades, so its forecast was our opening spread, listed because it settled, not as evidence. Weekend 2 is the first with trades, all from us: three house bots (`wb-alice`, `wb-bob` follow the Sunday perp; `wb-carol` is noise) and one capped-push test on TSLA (bought and sold back within 11 minutes on Sat 26 Dec; the forecast returned to $392.09). None are users. Monday's wording for every outcome was written on 23 Dec, before the result: [MONDAY.md](docs/MONDAY.md).


<details><summary><b>What a lender would have seen</b> (318 past stock-weekends, guard rules on a perp stand-in)</summary>

A 75% / 85% lender, $1M lent per stock-weekend, 29 real weekends from May to Dec 2026, replayed with a push on Sunday afternoon ([BACKTEST.md](docs/BACKTEST.md#lender-replay-23-dec-2026), interactive in the app's [Lender lab](https://leonardoryuta.github.io/weekend-bell/#/lab)):

| Someone fakes the weekend price | Lender reads the raw 24/7 price | Lender reads Weekend Guard's rules on a perp stand-in |
|---|---|---|
| −10% for one read | 4,899 healthy borrowers liquidated | 1,167 |
| −50% for one read | 22,069 | 1,167 |
| +50%, then borrow and walk away | $123,543 lost per $1M | $0 (largest borrow $825k) |
| No attack at all | 187 wrong liquidations, 21 missed | 132 wrong, **114 missed** |

These replays apply the guard's rules to a Hyperliquid perp standing in for the forecast; they are not a real Weekend Bell market. The guard bounds how fast and how far the price moves; it does not see news after the market's Sunday close, so with no attack it misses more. A push held for an hour inside the ±10% band passes through it, and on live markets the whole reachable range (about ±7%) is inside the band.

</details>

## The skeptic's table

| Doubt | Answer |
|---|---|
| "It's just a prediction market." | Its output is a price other contracts read: [guard pointed at v3](https://stellar.expert/explorer/testnet/tx/5de98e1041371b4bc5772069127aa5acd552cec60fab805810cba0c9f0ba6500), [`lastprice` read](https://stellar.expert/explorer/testnet/tx/bf30f2a2612c4203368f286033506f2525cdcbaa622d7265b0a6e2fe8b5a43b5), [lender borrow](https://stellar.expert/explorer/testnet/tx/dda81b52e4faac5f3e32e2fc6025840b7968ec33fd0450a56267a6bac3d5c1ca) (weekday, Pyth path). The first live weekend snapshot: [refresh_mark](https://stellar.expert/explorer/testnet/tx/cef89a27729e9e675c5df57cb22a44c135012699caf740d7c997976d2e3af1a9) (Sat 26 Dec). |
| "It's another oracle guard." | Guards pick among existing oracles. No Stellar oracle has a weekend stock price, so a guard there can only freeze. Weekend Bell *makes* the missing price. |
| "A whale can push it." | Yes, and cheaply if it buys and sells back in one transaction: `mark_cost` is the capital a push needs, not a loss, and a flash push costs only the fees (about $3 per 3% at b = 300). Since 23 Dec the live guard (v2.1) gives that push zero weight: it stores the forecast's 5-minute time-weighted average ([testnet proof](https://stellar.expert/explorer/testnet/tx/75016f52687be074703e916a828378c96159fdd731e019cb333d1a937a4514df): v2 stored $103.00, v2.1 $100.00). A push now has to be held in the open, where anyone can trade against it, and counts only for the time it is held. What bounds a lender is the guard: one 3% step per 5 minutes, never past ±10% of Friday's close, and live forecasts can't leave about ±7%. A test pushes the forecast 100× and the attacker gets no more than the band. Over 318 past stock-weekends a one-read −10% push wrongly liquidates 4,899 borrowers on a raw price, 1,167 through the guard ([replay](docs/BACKTEST.md#lender-replay-23-dec-2026)). On testnet, `npm run demo:attack` shows it end to end ([above](#run-it-yourself)): in a closure run the guarded lender [lent 819.55 USDC](https://stellar.expert/explorer/testnet/tx/44751351544cd6c5c561eac206bfda37e278ce66b75cc270d835937f2ebc6eb3) on $1,000 of collateral, the raw lender 900. Live in weekend 2, a +6% push held for five minutes was [stored as +3.00%](https://stellar.expert/explorer/testnet/tx/06788d187a7af2b997528ff9880145c60c0b73c96369094e16509d3da210ec5e), and Blend refused the extra borrow it would have allowed. |
| "The admin picks the result." | Only Pyth's signed 09:30:00.000 message settles ([v3 settle](https://stellar.expert/explorer/testnet/tx/5e8b861d58caeea7088433514319c9e090267961cbff2cd809b47e621bd3ac60)); if it carries Friday's price, only 09:35:00.000 does ([`settle_late`](https://stellar.expert/explorer/testnet/tx/927d82f6f7b56381273c11433b7fa1113a5a69b587494bbc63584386bdd9ba37)). The admin can swap the verifier, the main trust point: [SECURITY.md](docs/SECURITY.md). In practice, our test key signs, so we are the oracle. |
| "Your house bots just copy a perp." | Largely. The market adds a range and a price to move it. In our [backtest](docs/BACKTEST.md) (318 weekends) the Sunday perp missed the open by 1.13% on average against 1.44% for Friday's close: a better centre, not thinner tails. |
| "Will Blend read it?" | Blend calls `lastprice(Asset::Stellar(token))`, which the guard answers. But Blend reverts on a missing price or one over 24 h old ([pool.rs](https://github.com/blend-capital/blend-contracts-v2/blob/main/pool/src/pool/pool.rs)), and the first guard has none on weeknights. Guard v2 serves the last price with its true timestamp, and a [Blend testnet pool](https://stellar.expert/explorer/testnet/contract/CDSZ2MMAW4TR2XCOGRCZ4D3XQ7Q74UPOV3VOSIX4CY3NHYJOI2T43HTZ) on it [lent on a weeknight](https://stellar.expert/explorer/testnet/tx/f7b26490ede55cc303dcbc31355e399f00fd5e49117ffa704279c5bf0de9739e), refusing $1 over its limit ([above](#on-a-real-blend-pool)). Blend fixes a pool's oracle at creation, so this is for **new** pools. |
| "DIA already sells a 24/7 stock price." | It does, since 9 Dec, for seven stocks on Arbitrum, Avalanche and Robinhood Chain, built from token and perp venues ([DIA](https://www.diadata.org/blog/post/dia-launches-24-7-price-feeds-for-tokenized-stocks/)). It holds the last price when its sources disagree. It does not say what a push costs, and it says "Monday's open can still differ from it." It is not on Stellar. Weekend Bell serves Stellar pools in SEP-40, with the capital a push needs, a guard that caps the push, and an on-chain grade at Monday's open. They are not exclusive: a guard could read both. |
| "Why settle at Monday's open and not the Sunday-night session?" | Nasdaq added a 21:00–04:00 ET night session on Sunday 6 Dec 2026 ([Nasdaq alert](https://www.nasdaqtrader.com/TraderNews.aspx?id=ETA2026-46)), and NYSE Arca did too ([CNBC](https://www.cnbc.com/2026/12/06/nasdaq-nyse-arca-23-5-trading.html)): the week now runs Sunday 21:00 to Friday 20:00 ET. Stocks are still shut from Friday 20:00 to Sunday 21:00 ET: 49 hours, twice Blend's 24 h price age. The night session has no opening auction and thin volume; Monday 09:30 opens the regular session with its auction. Our contracts accept only regular-session Pyth messages, so a Sunday-night market would need a contract change: roadmap. Today the guard also ignores night-session prices and keeps serving the forecast, which stops trading Sunday 18:00 ET ([ORACLE.md](docs/ORACLE.md#why-mondays-open-and-not-the-sunday-night-session)). |

## On-chain record (testnet)

Full list: [docs/TESTNET_LOG.md](docs/TESTNET_LOG.md). Check any hash: `curl -s https://horizon-testnet.stellar.org/transactions/<hash> | grep '"successful"'`.

| What | Link |
|---|---|
| `weekend_bell` v3 (live markets) | [`CBY7KWF4…RK2SZ6D`](https://stellar.expert/explorer/testnet/contract/CBY7KWF4AZPOCT2GSEPBWLUMMNUFTRMHEN2DLEFTCWEIOZ6XQRK2SZ6D) |
| Weekend 1 settles (18–21 Dec, v2) | [TSLA](https://stellar.expert/explorer/testnet/tx/bf60afd00694e794d20ce96d3a4c0f66881e7f9c533b778692262c76938b33b8), [QQQ](https://stellar.expert/explorer/testnet/tx/9425fe45e3cc8680d93b2182ac148ec89fc68c92d55b8e8e1175ecd1166cf23d), [VOO](https://stellar.expert/explorer/testnet/tx/adbfa757ce0cda84d7640842fbe93cfeecad84df43fd0df5d687420c66e8730f) |
| Weekend 2 (24–28 Dec, v3): opens, guard snapshot, capped push, borrow, settles | [TSLA open](https://stellar.expert/explorer/testnet/tx/06471c97607b87cbbf05663e879276d231b0e9d3c23d0a1f10adc4f8f4db86bf), [snapshot](https://stellar.expert/explorer/testnet/tx/cef89a27729e9e675c5df57cb22a44c135012699caf740d7c997976d2e3af1a9), [capped push](https://stellar.expert/explorer/testnet/tx/06788d187a7af2b997528ff9880145c60c0b73c96369094e16509d3da210ec5e), [borrow](https://stellar.expert/explorer/testnet/tx/cd713465baab1b93479f517aab30aaa1a7499f56d51c63a7bcea1ae699eafaaa), settles [TSLA](https://stellar.expert/explorer/testnet/tx/392e7b287fee44c246debefe30eff4cbb8f894f07311b9bc12d5c878bacdc36c), [QQQ](https://stellar.expert/explorer/testnet/tx/11cc3f59fdf2360b9bd78c8de0280f995b292f520ce0cabf71ce4d33875863d1), [VOO](https://stellar.expert/explorer/testnet/tx/661abfc7e7bd944edd72a99a66e09a2b6fcf7c781f53e4eb9e8e3bf97c5b87d9) |
| Weekend Guard v1 (still reads the forecast at call time; lenders should use v2.1) | [`CBHKP3SA…VHRBT`](https://stellar.expert/explorer/testnet/contract/CBHKP3SA52PUZVMQOWURMHXOS6VB4XXLMGVF4QXXRS7PFUYJZZTVHRBT), [Pyth refresh](https://stellar.expert/explorer/testnet/tx/e1ba05131fc8eeeb5339eb2f552c37610dfe9bcce36bf2914084a5c6ef8505cb) |
| Weekend Guard v2 (v2.1 since 23 Dec, [upgrade](https://stellar.expert/explorer/testnet/tx/688cbdf29845cc32a944ff79d65aef1537140369414ef0a4d55a1ee20ce7ce28), same address) and its Blend pool | [`CCIMYFD6…JXQV5`](https://stellar.expert/explorer/testnet/contract/CCIMYFD65BWZUU7W3J74MAHGOQDZZ4CKVREPF725S3CE2F3IUZ5JXQV5), [Pyth refresh](https://stellar.expert/explorer/testnet/tx/c8ce77dded16918520fbc41ef8acfba05d3c3e243760e79f2fed7f26c49248e8); pool [`CDSZ2MMA…3HTZ`](https://stellar.expert/explorer/testnet/contract/CDSZ2MMAW4TR2XCOGRCZ4D3XQ7Q74UPOV3VOSIX4CY3NHYJOI2T43HTZ), [borrow](https://stellar.expert/explorer/testnet/tx/f7b26490ede55cc303dcbc31355e399f00fd5e49117ffa704279c5bf0de9739e) |
| Practice (test-key signer) | [`CDJUCKGK…QZQ3Q`](https://stellar.expert/explorer/testnet/contract/CDJUCKGKD6TI4VAH2C62KZ5N5Q2R634WO5CSZE7GKBO464JLPDFQZQ3Q), [a smart-account buy](https://stellar.expert/explorer/testnet/tx/f79e5f904b80d5322b3c6e7f31d6297c161c86e3c25c3d8b202f0a38ecf1ca5c) |

Ids: [`deployments/`](deployments/), [`contracts/weekend-guard/deployment.testnet.json`](contracts/weekend-guard/deployment.testnet.json) and [`deployment.v2.testnet.json`](contracts/weekend-guard/deployment.v2.testnet.json) (Guard v2 and the Blend pool).

<details><summary><b>Screens</b></summary>

| Home: practice round and weekend price feed | A market: ticket and forecast | Phone |
|---|---|---|
| <img src="docs/screenshots/v4/hero-desktop.png" alt="Home page with the practice round and the weekend price feed" width="360"> | <img src="docs/screenshots/v4/market-desktop.png" alt="A market page with the Higher or Lower ticket" width="360"> | <img src="docs/screenshots/v4/hero-phone.png" alt="Home page on a phone" width="150"> |
| **Home on a weekend (`?weekend=1` previews it): the price lenders read** | | **Weekend home on a phone** |
| <img src="docs/screenshots/v4/weekend-hero-desktop.png" alt="Home while stocks are shut: Friday close, forecast, Monday open and what lenders get now, per stock" width="360"> | | <img src="docs/screenshots/v4/weekend-hero-phone.png" alt="Weekend home on a phone" width="150"> |
| **Lender lab: 318 past stock-weekends** | **Try to fake it: cost of a push, what the guard lets through** | **Lender lab on a phone** |
| <img src="docs/screenshots/v4/lab-desktop.png" alt="Lender lab comparing the raw 24/7 price with Weekend Guard" width="360"> | <img src="docs/screenshots/v4/fake-desktop.png" alt="Try to fake it: a push, its on-chain cost and the guard's capped steps" width="360"> | <img src="docs/screenshots/v4/lab-phone.png" alt="Lender lab on a phone" width="150"> |

The live testnet app on 23 Dec. Practice prices come from Hyperliquid; the weekend price feed and Try to fake it show Pyth-derived prices (data: Pyth Network).

</details>

## What's real vs mocked

- **Real:** Soroban contracts on testnet; Pyth Pro signed prices checked by Pyth's verifier; Hyperliquid's prices in practice.
- **Mocked:** test USDC and test stocks (worthless); QQQ and VOO stand in for JQQQ/SPXUX; practice prices are signed by **our test key**; weekend 2's trades come from our house bots (`wb-alice`, `wb-bob`, `wb-carol`) and our own capped-push test (one buy, sold back), not users; the demo and `?mock=1` use synthetic prices.
- **Lender evidence over 318 past weekends** uses a perp as a stand-in for the forecast, not a real Weekend Bell market.
- **Not audited:** our contracts (internal [review](docs/REVIEW_CONTRACT.md) only) and the OpenZeppelin smart accounts and Channels fee service we use.
- **No Pyth data in the repo** (Pyth's terms); tests use synthetic signed messages. Pyth's 09:30:00.000 price is Pyth's aggregate, not the official opening auction.

## How to run

Node 22, no keys, no wallet, everything on Stellar testnet:

- **Check every claim (read-only, about 1 minute):** `npm ci && npm run judge`
- **The demo, end to end (about 2.5 minutes):** `npm ci && npm run demo:synthetic` deploys a fresh market, trades, rejects three bad settles, settles and claims.
- **The attack on two real Blend pools (about 7 minutes):** `npm run demo:attack:blend`
- **Every command with the output to expect:** [AGENTS.md](AGENTS.md). Environment variables are optional (a Pyth key only for live mode) and listed there.

Tests and the app locally:

```bash
npm ci && npm test                   # keeper (root workspace)
cd web && npm ci && npm run dev      # http://localhost:5173 (?deployment=sandbox for practice, ?mock=1 offline)
cd contracts && cargo test --lib     # Windows without MSVC: RUSTUP_TOOLCHAIN=stable-x86_64-pc-windows-gnu
```

Tests on 23 Dec: contracts 156 (172 on 24 Dec, with property tests: [AUDIT.md](docs/AUDIT.md)), keeper 129 (one skips without our private Pyth archive), web 385. CI runs them on every push and posts line coverage for all three in the run summary; `npm run check` runs the same gates locally. Practice and live markets run 24/7 on GitHub Actions ([RUNBOOK](docs/RUNBOOK.md)).

**Docs:** [RISK](docs/RISK.md) · [INTEGRATE](docs/INTEGRATE.md) · [SECURITY](docs/SECURITY.md) · [MECHANISM](docs/MECHANISM.md) · [ORACLE](docs/ORACLE.md) · [BACKTEST](docs/BACKTEST.md) · [ARCHITECTURE](docs/ARCHITECTURE.md) · [PRACTICE](docs/PRACTICE.md) · [SPEC](docs/SPEC.md) · [MONDAY](docs/MONDAY.md) · [interface](contracts/weekend-bell/INTERFACE.md)

## Roadmap

1. The Blend pool on Blend's shared backstop, fed weekend forecasts; a scorecard row per stock every weekend.
2. A timelock with events on every admin call, and each market keeping the verifier it was created with.
3. A Monday-close market for NAV funds like JQQQ and SPXUX; pooled liquidity.
4. Before mainnet: a paid Pyth plan, an audit, and a legal check. Range contracts on a single US stock are likely security-based swaps; a mainnet start would use broad indices, outside the US, or a registered venue.

---

Price data: **[Pyth Network](https://pyth.network)** (Pyth Pro), verified on Stellar with Pyth's Lazer verifier. Practice prices: [Hyperliquid](https://hyperliquid.xyz) (trade.xyz). Built for Stellar Hacks: Full Orbit. [MIT](LICENSE).
