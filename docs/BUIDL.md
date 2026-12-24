**We pushed a test stock's weekend price up 20%. Lenders reading Weekend Bell saw +9%, then nothing.**

Every number on this page is a Stellar testnet transaction. Check them all in one read-only command, no keys: `npm ci && npm run judge`, or in the browser at [Verify it yourself](https://leonardoryuta.github.io/weekend-bell/#/verify).

![Try to fake it: a +20% push makes the raw feed jump; Weekend Guard steps 3% at a time and refuses past ±10% of Friday's close](https://raw.githubusercontent.com/LeonardoRyuta/weekend-bell/main/docs/screenshots/v4/staircase.gif)

## What it is

Tokenized stocks trade all weekend. The market they track is closed for 65 hours. A lender then has two bad options: stop lending, or trust a weekend price that one trade can push.

Weekend Bell gives Stellar lenders a weekend price they can use:

- **A small market makes the price.** One market per stock per weekend, on where Monday opens. Its forecast, likely range and the capital it takes to move it are served as a SEP-40 price, the format Blend reads.
- **Weekend Guard caps it.** At most 3% per 5 minutes, never past ±10% of Friday's close. A push bought and sold back in one transaction is ignored.
- **Monday's bell grades it.** Only Pyth's signed 09:30:00.000 open, verified on chain, settles the market. An admin-less contract stores the score.

## Proof, all on Stellar testnet

- Two real Blend v2 pools, one +20% push. The raw-priced pool lent $10,259 on $10,000 of collateral. The guarded pool refused with Blend's own error `#1205` and still lent $8,549 at the real price. [raw pool](https://stellar.expert/explorer/testnet/tx/54498a034a6bf4a1b75f5b5daedcdc8745c21d52f8a9ebe58882ec9fcb2cf8a4), [guarded pool](https://stellar.expert/explorer/testnet/tx/399cf9d632bb448ae36fd7d0beb8f84af8a0a9b94e1b04fe2327069761053ede)
- A +20% push on a $100 demo stock: the guard served $103.00, $106.09, $109.27, then refused $112.55. [$103.00](https://stellar.expert/explorer/testnet/tx/403deab829e28aa0fad873f50b927b3a29105f697e8566f3915e1705b4adc47d), [$112.55 refused](https://stellar.expert/explorer/testnet/tx/79acec84302b9a37620abb675b3f42de3d639a614775c8ba00cf716785665b8c)
- A push bought and sold back in one transaction moved the live guard's code by $0. The attacker paid 11.68 USDC in fees. [tx](https://stellar.expert/explorer/testnet/tx/75016f52687be074703e916a828378c96159fdd731e019cb333d1a937a4514df)
- A real Blend v2 pool uses Weekend Guard as its oracle. Blend lent $186 and refused $187. [pool](https://stellar.expert/explorer/testnet/contract/CDSZ2MMAW4TR2XCOGRCZ4D3XQ7Q74UPOV3VOSIX4CY3NHYJOI2T43HTZ), [borrow at the limit](https://stellar.expert/explorer/testnet/tx/ef6016ace9fb0f40cd07ae20e01bd2d908e8e11f980794ce32a9a295dc419caa)
- Weekend 1 (18–21 Dec) settled TSLA, QQQ and VOO on Pyth's signed Monday open. Weekend 2 (24–28 Dec) is running now; results go here on Monday. [TSLA settle](https://stellar.expert/explorer/testnet/tx/bf60afd00694e794d20ce96d3a4c0f66881e7f9c533b778692262c76938b33b8)
- 318 past weekends replayed with the guard's rules on a perp stand-in: a fake +50% cost a raw-price lender $123,543 per $1M. Through the guard: $0. [Lender lab](https://leonardoryuta.github.io/weekend-bell/#/lab)

## Try it

1. **[Try to fake it](https://leonardoryuta.github.io/weekend-bell/#/fake)** on the live app: pick a push, see the capital it needs and what the guard lets through.
2. `npm ci && npm run judge`: checks that the deployed code matches the repo, then every proof above.
3. `npm run demo:attack:blend`: deploys two fresh Blend pools and attacks them (about 7 minutes).
4. `npm run pool:create`: put Weekend Guard in front of your own Blend pool.

## Why Stellar

Blend reads SEP-40 prices, and as of 23 Dec 2026 no Stellar oracle serves a stock in that format at weekends. On Soroban one market contract is the price source, the cap's input and the settlement, with Pyth's signed open checked on chain.

## Where it fits

24/7 feeds such as DIA and Chainlink tell you where tokens traded. Weekend Bell also publishes what a push would cost, caps what a lender sees, and is graded at Monday's open. It can sit next to a 24/7 feed as one more source a guard checks against.

## Honest status

- Testnet only. Not audited by a third party.
- No lender uses it yet.
- Weekend trades come from house bots we run, not users. Weekend 1 had no trades.
- QQQ and VOO stand in for Stellar's tokenized funds (JQQQ, SPXUX).
- Market depth is thin (b = 300). The guard, not depth, keeps a lender safe.

## Next

A timelock on the guard admin. A Sunday-night market for Nasdaq's new 23/5 session. A Monday-close market for funds priced at NAV. Mainnet with one pilot lender.

[Repo](https://github.com/LeonardoRyuta/weekend-bell) · [Live app](https://leonardoryuta.github.io/weekend-bell/) · [Every transaction](https://github.com/LeonardoRyuta/weekend-bell/blob/main/docs/TESTNET_LOG.md) · [Risks](https://github.com/LeonardoRyuta/weekend-bell/blob/main/docs/RISK.md)

Weekend prices settle on Pyth Pro's signed Monday open.
