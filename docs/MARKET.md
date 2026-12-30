# Market: who it is for, what else exists, who pays

Back to the [README](../README.md).

## Who it's for

- **Stellar lenders and pool creators** taking tokenized stocks as collateral: [DTCC's](https://www.dtcc.com/news/2026/may/27/tokenization-service-to-connect-with-stellar-public-blockchain-as-dtc-advances-multi-chain-strategy) tokenized stocks and ETFs from H1 2027, and any 24/7 stock token. RedStone: "To be accepted by vault curators, an asset needs 24/7 pricing" ([blog](https://www.redstone.finance/blog/from-issuance-to-markets-pricing-rwas-on-stellar/)).
- **Issuers** who want their token accepted as collateral.
- **Any Soroban contract** that needs a weekend stock price: one `lastprice` call ([INTEGRATE.md](INTEGRATE.md)).
- **Weekend traders**, whose trades would make the forecast. Today there are none: weekend 2's trades come from our house bots. No leverage: nobody loses more than they paid.

**Size.** Tokenized stocks are $3.6B across chains ([rwa.xyz](https://app.rwa.xyz/stocks)), but only about $30M of them is lent against anywhere (Token Terminal via [Crypto Briefing](https://cryptobriefing.com/aave-v4-leads-tokenized-stock-deposits/)). On Stellar, RWAs total $5B ([rwa.xyz](https://app.rwa.xyz/networks/stellar)), and the Nasdaq-100 fund JQQQ holds $4.6M with $0 in DeFi ([DefiLlama](https://defillama.com/rwa/asset/JQQQ)). Lenders are missing a weekend price they can trust, not stocks. DTCC brings tokenized stocks to Stellar in H1 2027.

No lender uses Weekend Bell yet. Our QQQ and VOO markets are **stand-ins**. The funds already on Stellar, [JQQQ](https://www.janushenderson.com/corporate/press-releases/janus-henderson-and-centrifuge-launch-blockchain-native-fund-tracking-the-nasdaq-100-index-jqqq/) and [SPXUX](https://www.wisdomtree.com/onchain/tokenized-funds/spxux), price at NAV once a day, at Monday's close, not the open, so they would need a Monday-close market (roadmap).

<details><summary><b>What a lender gains</b> (318 past stock-weekends, guard rules on a perp stand-in)</summary>

Per $1M lent per stock-weekend ([BACKTEST.md](BACKTEST.md#what-a-lender-gains-23-dec-2026)). The guard's input here is a Hyperliquid perp standing in for the forecast, not a real Weekend Bell market. No option had bad debt on these weekends, so the gain is in borrowers and loan limits, not dollars saved:

| Weekend option | Loan limit open | At-risk debt unflagged | Wrongful liquidations | Safe limit if pushed +50% |
|---|---|---|---|---|
| Pause | 0% | $10,615 | $0 | – |
| Frozen close + 0.95% haircut | 74.3% | $5,202 | $872 | 90.3% |
| Raw 24/7 perp | 75% | $997 | $582 | 59.6% |
| Weekend Guard rules, on a perp stand-in | 75% | $5,350 | **$445** | **82.1%** |

At the same risk flagged, half the wrongful liquidations of a haircut; at the same $0 loss to a push, 26% more lending than a raw perp. The perp flags more risk, and a plain frozen close can't be pushed at all.

## Where this fits

> Script3, Blend's developer, after the YieldBlox exploit (a thin market, Sunday 22 Feb 2026, 00:10 UTC): **"Exploiting the oracle just becomes a cost function."** ([post](https://x.com/script3official/status/2029289721114051073))
>
> Weekend Bell prices that function on chain. `mark_cost` is the capital a push needs; the guard caps what it buys; and **`capacity`** (Guard v2.2) turns the cost into a limit: the most borrowing the forecast can back right now. About **$18.8 of borrowing per $1 of depth** at 1×: b = $300 backs ≈ $5.6k, $3k ≈ $56.5k, $10k ≈ $188k. A $1M pool needs b ≈ $58k on a typical weekend, $87k on 95% of them ([BACKTEST](BACKTEST.md#capacity-how-much-depth-a-pool-needs-23-dec-2026)). Live, at b = 300, that is thin, and the guard says so on chain: on Sun 27 Dec a v2.2 guard reading the live TSLA market gave `capacity` **$5,283.88**, and `coc_quote` showed one 3% push costs $158.52 to unlock $56.69 of borrowing ([recorded](TESTNET_LOG.md#poolcreate-a-blend-v2-pool-behind-weekend-guard-in-one-command-24-dec-2026)). The live guard runs v2.1; v2.2 runs on demo instances.

The ecosystem is adding limits. Weekend Bell supplies the weekend price they apply to.

A read-only scan of Stellar mainnet oracles on Sat 26 Dec found no weekend stock price: six of seven oracle contracts list no stock, and the one ETF (RedStone's SPXU) carried Thursday's close under a newer timestamp ([MAINNET_SCAN](MAINNET_SCAN.md)).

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
