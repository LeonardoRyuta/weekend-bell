# DoraHacks submission: Stellar Hacks: Full Orbit

Deadline: Tue 29 Dec 2026, 20:00 UTC (submit by 16:00). No open items: the video is linked below.

**Rules note:** every weekend trade comes from our house bots (`wb-alice`, `wb-bob`, `wb-carol`). Never describe them as users or traders.

**Logo and banner:** [`docs/brand/logo-1024.png`](brand/logo-1024.png) (square, also [512 px](brand/logo-512.png) and [SVG](brand/logo.svg)) for the BUIDL logo; [`docs/brand/banner-1200x630.png`](brand/banner-1200x630.png) for the BUIDL cover and the repo's social preview.

## Title

**Weekend Bell**

## Tagline (≤ 140 characters)

> A weekend stock price for Stellar lenders: expensive to fake, capped for safety, graded by Monday's bell.

(105 characters). Category label: **The weekend oracle for tokenized stocks on Stellar.** Hook: **We put 3,075 test USDC into pushing a test stock's weekend price up 20%. Lenders saw 9%, then nothing.**

## Vision (a few lines)

> Stocks close for 65 hours a week; tokenized stocks don't. A weekend price now exists off-chain, but no Stellar contract can read it, nobody publishes what it costs to move, and nobody grades it. Weekend Bell makes one on chain: a market's forecast served as a SEP-40 price with a range and the capital it takes to move it, capped for lenders by Weekend Guard, and graded against Pyth's signed Monday open.

## Links

- **BUIDL page:** https://dorahacks.io/build/56355 (created 24 Dec; text = [`BUIDL.md`](BUIDL.md); not yet attached to the hackathon)
- **Repo:** https://github.com/LeonardoRyuta/weekend-bell
- **Live app:** https://leonardoryuta.github.io/weekend-bell/ (practice at any hour; **For developers** in the header shows the feed)
- **Demo video (2:34, YouTube, unlisted):** https://youtu.be/qcSEwxbBCPg
- **Risk page:** [`docs/RISK.md`](RISK.md); **security and admin powers:** [`docs/SECURITY.md`](SECURITY.md); **integration guide:** [`docs/INTEGRATE.md`](INTEGRATE.md)
- **Contract v3 (testnet):** [`CBY7KWF4AZPOCT2GSEPBWLUMMNUFTRMHEN2DLEFTCWEIOZ6XQRK2SZ6D`](https://stellar.expert/explorer/testnet/contract/CBY7KWF4AZPOCT2GSEPBWLUMMNUFTRMHEN2DLEFTCWEIOZ6XQRK2SZ6D)
- **Real-Pyth settle (v3):** [`5e8b861d…`](https://stellar.expert/explorer/testnet/tx/5e8b861d58caeea7088433514319c9e090267961cbff2cd809b47e621bd3ac60); **stale-open `settle_late`:** [`927d82f6…`](https://stellar.expert/explorer/testnet/tx/927d82f6f7b56381273c11433b7fa1113a5a69b587494bbc63584386bdd9ba37)
- **Live weekend 1 settles (18–21 Dec):** [TSLA](https://stellar.expert/explorer/testnet/tx/bf60afd00694e794d20ce96d3a4c0f66881e7f9c533b778692262c76938b33b8), [QQQ](https://stellar.expert/explorer/testnet/tx/9425fe45e3cc8680d93b2182ac148ec89fc68c92d55b8e8e1175ecd1166cf23d), [VOO](https://stellar.expert/explorer/testnet/tx/adbfa757ce0cda84d7640842fbe93cfeecad84df43fd0df5d687420c66e8730f)
- **Live weekend 2 (24–28 Dec):** opened Sat 26 Dec 02:34 UTC ([TSLA open](https://stellar.expert/explorer/testnet/tx/06471c97607b87cbbf05663e879276d231b0e9d3c23d0a1f10adc4f8f4db86bf)); guard weekend snapshot ([tx](https://stellar.expert/explorer/testnet/tx/cef89a27729e9e675c5df57cb22a44c135012699caf740d7c997976d2e3af1a9)); Blend lent $185 against 1 wbTSLA at the weekend mark and refused $2.29 more ([borrow](https://stellar.expert/explorer/testnet/tx/cd713465baab1b93479f517aab30aaa1a7499f56d51c63a7bcea1ae699eafaaa)); our 512.73 USDC push moved the forecast +6%, the guard stored +3.00% ([capped push](https://stellar.expert/explorer/testnet/tx/06788d187a7af2b997528ff9880145c60c0b73c96369094e16509d3da210ec5e)) ([all txs](TESTNET_LOG.md#live-proofs-on-weekend-2-borrow-at-the-weekend-mark-capped-push-sat-26-dec-2026-1357-to-1431-utc)). settled Mon 28 Dec on Pyth's 09:30:00.000 open ([TSLA](https://stellar.expert/explorer/testnet/tx/392e7b287fee44c246debefe30eff4cbb8f894f07311b9bc12d5c878bacdc36c), [QQQ](https://stellar.expert/explorer/testnet/tx/11cc3f59fdf2360b9bd78c8de0280f995b292f520ce0cabf71ce4d33875863d1), [VOO](https://stellar.expert/explorer/testnet/tx/661abfc7e7bd944edd72a99a66e09a2b6fcf7c781f53e4eb9e8e3bf97c5b87d9)) and graded on chain ([TSLA](https://stellar.expert/explorer/testnet/tx/ca63ceb434719b5ff95f6ff98b2521b51b835b3ffbcfdede59ac44087ee1f080), [QQQ](https://stellar.expert/explorer/testnet/tx/68d8ba7c9724877be439dec1c0a2f0685826b1f887ba7b810275a38930365e87), [VOO](https://stellar.expert/explorer/testnet/tx/536320b42c3b1662af54b36ad91a58a9d9e423feaf82378853221d578a79a27f))
- **Blend v2 pool priced by Weekend Guard v2:** pool [`CDSZ2MMA…3HTZ`](https://stellar.expert/explorer/testnet/contract/CDSZ2MMAW4TR2XCOGRCZ4D3XQ7Q74UPOV3VOSIX4CY3NHYJOI2T43HTZ), Guard v2 [`CCIMYFD6…JXQV5`](https://stellar.expert/explorer/testnet/contract/CCIMYFD65BWZUU7W3J74MAHGOQDZZ4CKVREPF725S3CE2F3IUZ5JXQV5), weeknight borrow [`f7b26490…`](https://stellar.expert/explorer/testnet/tx/f7b26490ede55cc303dcbc31355e399f00fd5e49117ffa704279c5bf0de9739e), borrow at the exact limit [`ef6016ac…`](https://stellar.expert/explorer/testnet/tx/ef6016ace9fb0f40cd07ae20e01bd2d908e8e11f980794ce32a9a295dc419caa)
- **Lender lab and Try to fake it:** https://leonardoryuta.github.io/weekend-bell/#/lab and [#/fake](https://leonardoryuta.github.io/weekend-bell/#/fake)
- **Weekend Guard:** [`CBHKP3SA…VHRBT`](https://stellar.expert/explorer/testnet/contract/CBHKP3SA52PUZVMQOWURMHXOS6VB4XXLMGVF4QXXRS7PFUYJZZTVHRBT), pointed at v3 [`5de98e10…`](https://stellar.expert/explorer/testnet/tx/5de98e1041371b4bc5772069127aa5acd552cec60fab805810cba0c9f0ba6500), lender borrow [`dda81b52…`](https://stellar.expert/explorer/testnet/tx/dda81b52e4faac5f3e32e2fc6025840b7968ec33fd0450a56267a6bac3d5c1ca)
- **Every transaction:** [`docs/TESTNET_LOG.md`](TESTNET_LOG.md)

## Short description (DoraHacks)

**Three problems.**
1. **A weekend stock price exists, but no contract can use it.** Weekend volume on Bruce ATS reportedly went to $470M in one week (company-reported by Apex's CEO, [Finance Magnates](https://www.financemagnates.com/forex/trading-on-christmas-night-apex-ceo-says-bruce-weekend-volume-hit-470m/)). That price lives off-chain: no Soroban contract can read it, nobody publishes what it costs to move, and nobody grades it against Monday's open. The weekend prices that are on chain (perps, AMM pools) can be pushed: one sell order moved a Nasdaq-100 perp down about 3.5% ([The Defiant](https://thedefiant.io/news/defi/tradexyz-faces-backlash-after-whale-triggers-weekend-liquidations)).
2. **Stellar lenders have no weekend stock price in the format they read** (as of 23 Dec 2026). Blend reads SEP-40 `lastprice`; Chainlink's Stellar proxy is not SEP-40, Pyth is pull-only, and Reflector and RedStone carry no stocks ([Stellar docs](https://developers.stellar.org/docs/data/oracles/oracle-providers)).
3. **Nobody grades a weekend price against Monday's open.** Chainlink 24/7 and Pyth Indices publish a price, and Pyth adds a confidence range, but neither publishes an on-chain cost to move it or a public score at the reopen ([Chainlink](https://chain.link/blog/introducing-chainlink-24-7), [Pyth](https://www.pyth.network/blog/24-7-finance-needs-24-7-price-infrastructure-introducing-pyth-indices)).

**The fix.** Each stock gets one market per weekend on where Monday opens, split into price ranges. The contract is always the counterparty, so the odds always exist. They give a forecast, a likely range and the capital one trade needs to move it (`mark_cost`), published after every trade as a SEP-40 feed. Live forecasts can't leave about ±7% of Friday's close. **Weekend Guard**, a SEP-40 router a lending pool points at, serves it at weekends, at most 3% per step and never beyond ±10% of Friday's close. On Monday the contract settles on Pyth Pro's signed price at exactly 09:30:00.000, checked by Pyth's verifier on chain, so nobody picks the result. Then the forecast is scored by a rule fixed in advance, always with n.

**Try it:** open the site and press **Try to fake it**: pick a push, see the capital it needs and what the guard lets through. Then try practice: Higher or Lower on Tesla, $10 of free test money. Everything is on testnet.

## Who it's for

- **Stellar lenders and pool creators** that want stock or index-fund collateral without freezing at weekends. That means the funds already issued on Stellar, Janus Henderson's JQQQ and WisdomTree's SPXUX, and DTCC's tokenized stocks and ETFs from H1 2027. Our QQQ and VOO markets are stand-ins for that collateral. JQQQ and SPXUX price at NAV once a day at Monday's close, so they would need a Monday-close market (roadmap).
- **Weekend traders,** whose trades make the forecast, later. Today there are none: weekend 2's trades come from our house bots.
- **Any Soroban contract** that needs a weekend stock price, with one `lastprice` call.

No lender uses it yet, and we say so.

## Business model (planned)

- Reading the feed is free.
- A sponsor (a lender, or an issuer that wants its token used as collateral) pays a flat fee per stock per weekend and funds the market's depth, with a worst case fixed in advance (about $4.6k at b = $1k).
- Traders pay a 1% fee; we propose a 20% protocol share.
- Scenarios (all inputs assumptions): about $17k a year at a 3-stock pilot, about $242k at 15 stocks after DTCC's 2027 launch, about $2.1M at 50. Break-even is about 10 sponsored markets.
- **Capacity sizes the deal.** Guard v2.2 computes on chain how much borrowing the forecast can back (`capacity`): about $18.8 per $1 of depth at 1×, so $56.5k at b = $3k; a $1M pool needs b ≈ $53k–87k. A pool can cap its weekend borrowing at `capacity`, or sponsor the depth it wants to lend against.
- **The honest catch:** depth does not keep a lender safe (a flash push costs only fees at any depth); the guard does, for free. So sponsorship pays only for issuers or pools with several million of stock collateral, which is the DTCC column, not today. Details: [README](../README.md#business-model-planned).


## Answers by judging criterion

### Working product (30)

- **It ran on real data.** Live weekend 1 (18–21 Dec) settled TSLA, QQQ and VOO on their 09:30:00.000 Pyth messages. v3 settled a fresh open with `settle` and a stale one with `settle_late`, all through Pyth's real verifier. Weekend 2 (24–28 Dec) is the first with trading (house bots only) and the guard's first weekend snapshots, a live borrow on the forecast and a capped push (above). 
- **Weekend 2 settled and was graded in public** (Mon 28 Dec, Pyth's 09:30:00.000 open, checked on chain): the forecast beat Friday's close (Thursday's, at Christmas) on 3 of 3 markets. Trades came only from our house bots, plus our one disclosed capped-push test. n is small, and we say so. Settles: [TSLA](https://stellar.expert/explorer/testnet/tx/392e7b287fee44c246debefe30eff4cbb8f894f07311b9bc12d5c878bacdc36c), [QQQ](https://stellar.expert/explorer/testnet/tx/11cc3f59fdf2360b9bd78c8de0280f995b292f520ce0cabf71ce4d33875863d1), [VOO](https://stellar.expert/explorer/testnet/tx/661abfc7e7bd944edd72a99a66e09a2b6fcf7c781f53e4eb9e8e3bf97c5b87d9).
- **Something to try at any hour.** Practice runs back-to-back 30-minute rounds on Tesla, US100 and US500, priced by Hyperliquid's 1-minute closes. Three taps from landing to a trade, no sign-up, fees sponsored.
- **No PC in the loop.** One self-relaying GitHub Actions job runs both practice and the live weekend tick, with a watchdog and manual backups.
- **Every claim checks in one command.** `npm ci && npm run judge` is read-only and needs no key: it confirms the on-chain code matches the committed builds, then reads each proof transaction (the closure staircase, the one-transaction push, both Blend pools, the Pyth settles of weekends 1 and 2, both weekends' grades, the v2.1 upgrade) and compares what it did with what the README says. The site runs the same checks at [#/verify](https://leonardoryuta.github.io/weekend-bell/#/verify). Two refusals (Blend's `#1205` on the guarded pool and on the 187 USDC borrow) were simulations, which are never stored on chain, and it says so.
- **Judges can run it all.** `npm ci && npm run demo:synthetic` deploys a fresh contract on testnet, trades, shows three rejected settle attempts, settles and claims in about 2.5 minutes, with no wallet, CLI or key.
- **Honest limits.** Weekend 1 had no trades, so its forecast was our prior. Weekend 2's trades come from three house bots run by us (`wb-alice`, `wb-bob`, `wb-carol`), not users. Practice prices are signed by our test key. The README lists every mock.

### Innovation (25)

- **An oracle with a market inside.** The running forecast is the product: a SEP-40 feed any Soroban contract reads, by symbol or by token address, with a likely range and an on-chain price to move it.
- **Not another oracle guard.** Guards choose among existing oracles. No Stellar oracle has a weekend stock price, so a guard there can only freeze. Weekend Bell makes the missing price.
- **Settlement with no vote, no reporter and no choice.** One signed Pyth message, picked by exact timestamp on Pyth's 200 ms grid plus channel, feed, session, publisher count and freshness. When Pyth's open provably carries Friday's price forward, only the 09:35:00.000 message is accepted.
- **Bounded manipulation.** `mark_cost` is capital, not a loss: a push bought and sold back in one transaction costs only the fees (about $3 per 3% at b = 300). Since 23 Dec the live Guard v2 runs v2.1, which stores the forecast's 5-minute time-weighted average, so a one-transaction push moves it by nothing: on testnet [one attacker transaction](https://stellar.expert/explorer/testnet/tx/75016f52687be074703e916a828378c96159fdd731e019cb333d1a937a4514df) pushed the forecast from $100 to $106 and back, Guard v2 stored $103.00 and v2.1 $100.00, and the attacker paid 11.68 USDC in fees (`npm run demo:attack:atomic`). A held push still counts for the time it is held, so the guard is what bounds a lender: it moves a lender's price at most 3% per 5-minute step and never beyond ±10% of Friday's close. A test pushes the forecast 100×, and the attacker gains no more than the band allows. Judges can try it: `npm run demo:attack` deploys a fresh market, guard and two lenders on testnet (synthetic oracle) and pushes the forecast +20%. On a weekday run (23 Dec) the lender reading the raw forecast [lent 900 USDC on $1,000 of collateral](https://stellar.expert/explorer/testnet/tx/f07ff32cc6d08b7efefbf9af9b6e8c310d61acba7a786f60a51b03895fde1687) and the guarded lender lent nothing, because the guard refuses weekend prices outside Friday to Monday. With `-- --closure` the demo deploys Weekend Guard v2 with a market closure set to now (the same `set_closures` call the live guard uses for Christmas) and 60 s between updates. In that run on 23 Dec the guard served [$103.00](https://stellar.expert/explorer/testnet/tx/403deab829e28aa0fad873f50b927b3a29105f697e8566f3915e1705b4adc47d), $106.09 and $109.27, then [refused at $112.55](https://stellar.expert/explorer/testnet/tx/79acec84302b9a37620abb675b3f42de3d639a614775c8ba00cf716785665b8c) (`Diverged`). The guarded lender lent [819.55 USDC](https://stellar.expert/explorer/testnet/tx/44751351544cd6c5c561eac206bfda37e278ce66b75cc270d835937f2ebc6eb3) in all, under its 825 USDC cap.
- **A report card that is a contract.** The admin-less `wb_grader` stores each settled market's closing forecast, Friday close and verified open; anyone can call `grade`, and nothing can be edited after. The site's "Graded on chain" card reads it.
- **A public grade.** Range markets on index levels are proven: Kalshi runs them, and its CFTC filing names Pyth as a price source. What is new is joining a range market to an on-chain oracle with a manipulation cost and a weekly score.

### Market fit (25)

- **The customer, named:** Stellar lenders taking JQQQ-, SPXUX- or DTCC-style collateral. RedStone: "To be accepted by vault curators, an asset needs 24/7 pricing" ([RedStone](https://www.redstone.finance/blog/from-issuance-to-markets-pricing-rwas-on-stellar/)).
- **We attacked two real Blend pools.** `npm run demo:attack:blend` deploys two Blend v2 pools from Blend's own Wasm with the same reserves and the same $10,000 of collateral; only the oracle differs. One +20% push (922.49 USDC of capital): the raw-forecast pool [lent 10,259 USDC](https://stellar.expert/explorer/testnet/tx/54498a034a6bf4a1b75f5b5daedcdc8745c21d52f8a9ebe58882ec9fcb2cf8a4) on $10,000 (honest limit 8,550); the pool reading Guard v2.2 refused the same borrow with Blend's own `#1205` and [lent 8,549](https://stellar.expert/explorer/testnet/tx/399cf9d632bb448ae36fd7d0beb8f84af8a0a9b94e1b04fe2327069761053ede) at the real price. The attacker sold back for 18.27 USDC of fees; the raw pool keeps the bad debt. The guard refused because one 3% step cost 27.85 USDC of capital and could extract 2,565 (`#15 Unaffordable`). v2.2 runs on demo instances; the live guard runs v2.1. Limits: ±20% demo ranges, a 60 s average.
- **Blend, honestly.** Blend calls `lastprice(Asset::Stellar(token))`, which the guard answers. Blend also reverts on a missing price or one older than 24 h, and the first guard has none on weeknights. Guard v2 serves the last good price with its true timestamp. A pool's oracle is fixed at creation, so this is for new pools. **A real Blend v2 pool on testnet** (Blend's own Wasm, our own backstop because the shared testnet backstop needs about 168k BLND of LP to activate a pool) uses Guard v2 as its oracle. On a weeknight, when the v1 guard returned `None`, it lent 500 USDC on 10 wbTSLA, and a second borrower got exactly the $186 limit priced from the guard; $187 was refused (`#1205`). Weekend snapshots into the pool are scheduled for weekend 2.
- **What a lender buys** is a range, a manipulation cost and a public grade, not a higher LTV. Our backtest shows a weekend price narrows the centre (1.13% average miss against 1.44% for Friday's close) but not the tails, which were news after Sunday trading. Our lender replay over the same 318 stock-weekends applies the guard's rules to a perp stand-in, not a real Weekend Bell market ([BACKTEST.md](BACKTEST.md#lender-replay-23-dec-2026), interactive at [#/lab](https://leonardoryuta.github.io/weekend-bell/#/lab)): a one-read −10% push wrongly liquidates 4,899 healthy borrowers through a raw 24/7 price against 1,167 through the guard; a +50% push lets a borrower walk away with $123,543 per $1M from a raw price against $0 through the guard. With no attack the guard costs something: 132 wrong liquidations against 187, but 114 missed against 21, because the forecast stops at Sunday's close. A push held for an hour inside the band passes through, and live forecasts can't leave about ±7%, so the ±10% band only binds in the attack demo.
- **What a lender gains, quantified** ([BACKTEST.md](BACKTEST.md#what-a-lender-gains-23-dec-2026)): against the options a pool has today (pause, frozen close, frozen close with a haircut, raw perp), per $1M lent per stock-weekend. To flag as much at-risk debt as the guard, a frozen price needs a 0.95% haircut that costs borrowers about twice as much in wrongful liquidations ($872 against $445). At the same $0 loss to a +50% push, the guard keeps a 75% loan limit where a raw perp must drop to 59.6% (26% more lending). Pausing closes lending for the weekend. Bad debt was $0 for every option on these weekends, the perp flags more risk, and a frozen close can't be pushed at all.
- **Stellar knows what a pushable price costs.** In Feb 2026 about $10M left the Blend-based YieldBlox pool, priced from a thin market, at 00:10 UTC on a Sunday ([BlockSec](https://blocksec.com/blog/yieldblox-dao-incident-on-stellar-oracle-misconfiguration-enabled-a-10m-drain)). Script3, Blend's developer: "Exploiting the oracle just becomes a cost function" ([post](https://x.com/script3official/status/2029289721114051073)). Weekend Bell puts the capital a push needs on chain, the guard caps what it buys, and `capacity` (v2.2) says how much lending that capital can back.
- **Where this fits.** Reflector added a 2%-per-minute step cap on 22 Dec 2026; the Blend v3 proposal adds a per-reserve `max_price_age`. The ecosystem is adding limits; Weekend Bell supplies the weekend price they apply to. Multi-oracle guards can read it as one more source. DIA's 24/7 stock feeds (9 Dec; Arbitrum, Avalanche, Robinhood Chain) and Chainlink's 24/7 equity feeds take the weekend price from token and perp venues and hold or smooth it; neither says what a push costs or grades the weekend against Monday's open. Weekend Bell does both, on Stellar ([comparison](../README.md#where-this-fits)).
- **Size.** Tokenized stocks are $3.6B across chains, but only about $30M is lent against anywhere. On Stellar, RWAs are $5B, and JQQQ holds $4.6M with $0 in DeFi. DTCC brings tokenized stocks to Stellar in H1 2027.
- **Business model:** see above.

### Code quality (20)

- 172 contract tests (`weekend_bell` 66, guard 80, grader 12, lender 4, faucet 5, mock verifier 3, demo attacker 1, raw oracle 1), 129 keeper tests and 385 web tests in 58 files (23 Dec). CI runs them on every push.
- Automated checks on 24 Dec ([AUDIT.md](AUDIT.md)): 16 property-based invariants (solvency, round trips, step cap, band, TWAP, cost-of-corruption) in CI and in a long run, fuzzing (71 million runs), `cargo audit` and clippy pedantic. No bug found; deployed Wasm unchanged. Not a third-party audit.
- No Pyth data in the repo: tests run on synthetic messages signed in Pyth's exact format.
- LMSR in i128 fixed point with pool-favouring rounding and a solvency check after every trade. Prebuilt Wasm whose sha256 is checked by CI and the demo, and matches the code on chain.
- The live tick is idempotent: it decides from chain state and the clock, so a rerun never opens a duplicate or settles twice.
- Every admin power is listed in [SECURITY.md](SECURITY.md). `weekend_bell` has no upgrade function. The internal review ([REVIEW_CONTRACT.md](REVIEW_CONTRACT.md)) is not a third-party audit.

## How it uses Stellar

- **Pyth Pro verifier on Stellar:** for the Friday reference and the Monday open, and the guard's weekday prices.
- **SEP-40:** the full read surface on the market contract and the guard, by symbol or by token address, the form Blend asks for.
- **Soroban:** LMSR pricing, `mark_cost`, settlement, the stale-open fallback, claims, voids with refunds, the guard's caps and the demo lender.
- **Account abstraction:** OpenZeppelin smart accounts owned by a Privy key, a passkey or a test key, fees sponsored by OpenZeppelin Channels, and session keys under a spending limit. Unaudited by us, testnet only.
- **Fee bumps:** keeper transactions above the single-transaction fee cap go out as fee bumps. That path was needed during the 22 Dec testnet rent spike; fees were back to normal by 23 Dec.

## Tech

Rust and soroban-sdk 30, Stellar CLI 30.0.1, TypeScript and @stellar/stellar-sdk 17, React 19 and Vite, Privy, OpenZeppelin smart accounts and Channels, Stellar Wallets Kit, Pyth Pro (Lazer), the Hyperliquid API (practice prices), GitHub Actions, Python (backtest).

---

# Demo video script (2:34)

The shot list and voice-over are in [`docs/VIDEO.md`](VIDEO.md). They follow the pitch deck's three problems, in the same order.
