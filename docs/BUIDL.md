**[Watch the 2:34 demo](https://youtu.be/qcSEwxbBCPg)**

![Try to fake it: a +20% push makes the raw price jump, while Weekend Guard steps up 3% at a time and refuses to go past 10% of Friday's close](https://raw.githubusercontent.com/LeonardoRyuta/weekend-bell/main/docs/screenshots/v4/staircase.gif)

## Why we built this

Tokenized stocks trade all weekend, but the stock market is closed for about 65 hours. If you're lending against those tokens, you either stop lending until Monday or trust whatever the last trade says, and on a quiet weekend that price is easy to push. On Stellar it's worse, because Blend reads prices in the SEP-40 format, and when we checked on 23 Dec we couldn't find any oracle serving a stock price that way on weekends.

So we tried to build a weekend price that a lender can actually use.

## How it works

Each weekend there's a small market for each stock where people trade on where Monday's open will land. The market's forecast is published as a SEP-40 price, so a Blend pool can plug it in like any other oracle. It also tells you the likely range and how much money it would take to move the price.

Lenders don't read the market directly. They read Weekend Guard, which sits in front of it. The guard can only move 3% every 5 minutes, it works off a 5-minute average so a buy and sell-back in the same transaction does nothing, and it stops giving a price if the forecast drifts more than 10% from Friday's close.

On Monday the market settles on Pyth's signed 9:30 opening price, checked on chain. Then a grader contract with no admin compares the forecast with Friday's close, so nobody, including us, gets to decide how well it did.

## What we tested on testnet

- We pushed a $100 demo stock up 20%. The guard went to $103.00, then $106.09, then $109.27, and refused to serve $112.55. [$103.00](https://stellar.expert/explorer/testnet/tx/403deab829e28aa0fad873f50b927b3a29105f697e8566f3915e1705b4adc47d), [$112.55 refused](https://stellar.expert/explorer/testnet/tx/79acec84302b9a37620abb675b3f42de3d639a614775c8ba00cf716785665b8c)
- We ran the same kind of push against two real Blend v2 pools with $10,000 of collateral each. The pool reading the raw price lent $10,259. The one behind our guard refused with Blend's own error `#1205` and still lent $8,549 at the real price. [raw pool](https://stellar.expert/explorer/testnet/tx/54498a034a6bf4a1b75f5b5daedcdc8745c21d52f8a9ebe58882ec9fcb2cf8a4), [guarded pool](https://stellar.expert/explorer/testnet/tx/399cf9d632bb448ae36fd7d0beb8f84af8a0a9b94e1b04fe2327069761053ede)
- A buy and sell-back inside one transaction didn't move the live guard at all, and the attacker paid 11.68 USDC in fees. [tx](https://stellar.expert/explorer/testnet/tx/75016f52687be074703e916a828378c96159fdd731e019cb333d1a937a4514df)
- There's a real Blend v2 pool using the guard as its oracle. It lent $186 and refused $187. [pool](https://stellar.expert/explorer/testnet/contract/CDSZ2MMAW4TR2XCOGRCZ4D3XQ7Q74UPOV3VOSIX4CY3NHYJOI2T43HTZ), [borrow at the limit](https://stellar.expert/explorer/testnet/tx/ef6016ace9fb0f40cd07ae20e01bd2d908e8e11f980794ce32a9a295dc419caa)
- Weekend 2 (Dec 24 to 28) settled on Pyth's open and got graded on chain. The forecast was closer to Monday's open than Friday's close for all three stocks: TSLA was off by 0.94% vs 1.12%, QQQ by 0.44% vs 0.68%, and VOO by 0.24% vs 0.48%. That's only three markets, and all the trading came from bots we run, so it's a first data point and not much more. [TSLA settle](https://stellar.expert/explorer/testnet/tx/392e7b287fee44c246debefe30eff4cbb8f894f07311b9bc12d5c878bacdc36c), [TSLA grade](https://stellar.expert/explorer/testnet/tx/ca63ceb434719b5ff95f6ff98b2521b51b835b3ffbcfdede59ac44087ee1f080)
- Weekend 1 settled too, but nobody traded, so it isn't scored. [TSLA settle](https://stellar.expert/explorer/testnet/tx/bf60afd00694e794d20ce96d3a4c0f66881e7f9c533b778692262c76938b33b8)
- The New Year weekend's markets opened on Dec 31, seconds after the 4 pm close, and they settle on Monday, Jan 4. Opens: [TSLA](https://stellar.expert/explorer/testnet/tx/88fc799bf503a7328dfd6fb99272b4a4dab02038a87979e7415101e5ac574fe4), [QQQ](https://stellar.expert/explorer/testnet/tx/3a3c1e1391c7fa761cfd22487062d8c34e2630df03a89812628be2823fc2edfe), [VOO](https://stellar.expert/explorer/testnet/tx/14a670023cdd04f90241cc81881eb87fbcc1e593a6da0f9fc36782e0f73d27bc)
- We also replayed 318 past stock weekends using perp prices as a stand-in. A fake 50% push would have cost a lender reading the raw price about $123,500 per $1M lent. With the guard's rules, nothing. [Lender lab](https://leonardoryuta.github.io/weekend-bell/#/lab)

You can check all of it yourself. `npm ci && npm run judge` reads the transactions behind these results from testnet (the New Year openings are linked above) and needs no keys, or you can use the [Verify page](https://leonardoryuta.github.io/weekend-bell/#/verify) in the browser.

## Try it

The quickest way in is [Try to fake it](https://leonardoryuta.github.io/weekend-bell/#/fake) on the live app. Pick a stock and how hard to push, and it shows what that would cost and what a lender behind the guard would see. If you want to watch a real attack, `npm run demo:attack:blend` deploys two fresh Blend pools and goes after them (takes about 7 minutes). And if you run a Blend pool, `npm run pool:create` puts the guard in front of it.

## Where it stands

It's testnet only and hasn't been audited, and no real lender is using it yet. All the weekend trading so far comes from our own bots, which are labeled in the app. QQQ and VOO stand in for the tokenized funds Stellar actually has (JQQQ and SPXUX). The markets are thin on purpose, since the guard is what keeps lenders safe, not market depth.

Next we want to add a timelock on the guard's admin, try a Sunday night market for Nasdaq's 23/5 hours, and find one lender willing to pilot it on mainnet.

[Video](https://youtu.be/qcSEwxbBCPg) · [Repo](https://github.com/LeonardoRyuta/weekend-bell) · [Live app](https://leonardoryuta.github.io/weekend-bell/) · [Every transaction](https://github.com/LeonardoRyuta/weekend-bell/blob/main/docs/TESTNET_LOG.md) · [Risks](https://github.com/LeonardoRyuta/weekend-bell/blob/main/docs/RISK.md)

Opening prices come from Pyth Network's signed Monday open.
