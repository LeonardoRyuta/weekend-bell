# Evidence: demos, the Blend pool and the on-chain record

Back to the [README](../README.md). Every transaction, in order: [TESTNET_LOG.md](TESTNET_LOG.md).

<a id="run-it-yourself"></a>
## The demos, step by step

**Read the capital a push needs** ([Stellar CLI](https://developers.stellar.org/docs/tools/cli), no wallet or key). It prints the cheapest single trade that moves the newest practice forecast by 1%:
```bash
C=CDJUCKGKD6TI4VAH2C62KZ5N5Q2R634WO5CSZE7GKBO464JLPDFQZQ3Q   # practice contract
inv() { stellar contract invoke --network testnet --send=no \
  --source-account GBM42LKQIZN2TOWOM2C4FBU62GKDJAWIKMLOYQ6HVVMPUNUED6HYXFBU --id "$@"; }
inv $C -- mark_cost --market_id $(( $(inv $C -- market_count) - 1 )) --target_bps 100
```
Amounts have 7 decimals: `"cost":"2184076755"` is $218.41 of test USDC. That is capital, not a loss: sold back at once, the pusher loses only the fees.

**See a settle** on Pyth's signed Monday open: [weekend 1, TSLA](https://stellar.expert/explorer/testnet/tx/bf60afd00694e794d20ce96d3a4c0f66881e7f9c533b778692262c76938b33b8) (live) and [v3](https://stellar.expert/explorer/testnet/tx/5e8b861d58caeea7088433514319c9e090267961cbff2cd809b47e621bd3ac60) (replay). Weekend 2's TSLA settle, Mon 28 Dec: [392e7b28…](https://stellar.expert/explorer/testnet/tx/392e7b287fee44c246debefe30eff4cbb8f894f07311b9bc12d5c878bacdc36c).

**End to end, 2.5 minutes** (Node 22): `git clone https://github.com/LeonardoRyuta/weekend-bell.git && cd weekend-bell && npm ci && npm run demo:synthetic` deploys a fresh contract, trades, rejects three bad settles, then settles and claims, on a labelled synthetic oracle. More: [AGENTS.md](../AGENTS.md).

**The attack.** `npm run demo:attack` deploys a fresh market, Weekend Guard and two lenders on a labelled synthetic oracle, pushes the forecast +20% and prints every transaction. Its outer ranges are wider than the live ones (edges at ±20%), so the ±10% band can be shown; a live forecast can't leave about ±7%. Outside Friday 00:00 to Monday 23:59 UTC the v1 guard refuses weekend prices outright, so `npm run demo:attack:closure` (about 7 minutes) deploys Guard v2 with a market closure set to now, the same `set_closures` call the live guard uses for Christmas, and 60 s between steps instead of 300 s.

| Run on 23 Dec | Transaction |
|---|---|
| Push the forecast +20% (3,074.97 test USDC of capital, held) | [push](https://stellar.expert/explorer/testnet/tx/2376916196df2b62a668a2192160b45e41ca7f7b5f27be9b4411a62f8dce6095) |
| Raw lender lends 900 USDC on $1,000 of collateral | [900](https://stellar.expert/explorer/testnet/tx/00b5b742ba7f36c2ee3fc8720c58529b9f052c646b571c3f5e4c1c8d040f7eb6) |
| Guard serves $103.00; guarded lender lends 772.50 | [$103.00](https://stellar.expert/explorer/testnet/tx/403deab829e28aa0fad873f50b927b3a29105f697e8566f3915e1705b4adc47d), [772.50](https://stellar.expert/explorer/testnet/tx/942c4e86eeade29f5d09ea414b24be7ea0ac9f4f5e646910cb2e0212ce5324e3) |
| Then $106.09 and $109.27; the 4th step ($112.55) is past ±10%, so the guard serves nothing and the next borrow is refused | [`Diverged`](https://stellar.expert/explorer/testnet/tx/79acec84302b9a37620abb675b3f42de3d639a614775c8ba00cf716785665b8c) |
| Guarded lender: 819.55 in all, under its 825 cap | [819.55](https://stellar.expert/explorer/testnet/tx/44751351544cd6c5c561eac206bfda37e278ce66b75cc270d835937f2ebc6eb3) |

**Flash push.** The push above is held. A push bought and sold back in one transaction costs only the 1% fee each way, about $3.34 per 3% at b = 300. Guard v2 and v1 stored such a push, one 3% step at a time. Since 23 Dec the live Guard v2 runs **v2.1** ([upgrade tx](https://stellar.expert/explorer/testnet/tx/688cbdf29845cc32a944ff79d65aef1537140369414ef0a4d55a1ee20ce7ce28)): `refresh_mark` stores the forecast's 5-minute time-weighted average, and a trade inside the same transaction has zero weight. `npm run demo:attack:atomic` shows it on testnet: [one attacker transaction](https://stellar.expert/explorer/testnet/tx/75016f52687be074703e916a828378c96159fdd731e019cb333d1a937a4514df) bought (forecast $100 → $106 mid-transaction), called `refresh_mark` on a Guard v2 and a Guard v2.1, and sold back. v2 stored $103.00, v2.1 $100.00, and the attacker paid 11.68 USDC in fees. A push held in the open still counts for the time it is held (at most 3% per 5 minutes, inside ±10%), and anyone can trade against it meanwhile. Full math: [RISK.md](RISK.md#cost-of-attack).

## On a real Blend pool

A Blend v2 lending pool on testnet uses **Weekend Guard v2** as its oracle: test wbTSLA as collateral, test USDC to borrow. It runs Blend's own Wasm, deployed from the code hashes Blend uploaded to testnet, not a fork. Details: [BLEND.md](../contracts/weekend-guard/BLEND.md).

| | |
|---|---|
| Blend pool `WeekendGuard` | [`CDSZ2MMA…3HTZ`](https://stellar.expert/explorer/testnet/contract/CDSZ2MMAW4TR2XCOGRCZ4D3XQ7Q74UPOV3VOSIX4CY3NHYJOI2T43HTZ) ([deployed by the pool factory](https://stellar.expert/explorer/testnet/tx/b7672f5a52e979473374f0dc7e8dcaebbf6cd96bf19d5c6b98aed3994adee323)) |
| Its oracle, Weekend Guard v2 | [`CCIMYFD6…JXQV5`](https://stellar.expert/explorer/testnet/contract/CCIMYFD65BWZUU7W3J74MAHGOQDZZ4CKVREPF725S3CE2F3IUZ5JXQV5) |
| Borrow 500 USDC on 10 wbTSLA, on a weeknight | [tx](https://stellar.expert/explorer/testnet/tx/f7b26490ede55cc303dcbc31355e399f00fd5e49117ffa704279c5bf0de9739e) |
| Borrow exactly at the limit: 1 wbTSLA × $392.11 × 0.50 × 0.95 = $186.25 | [186 USDC passes](https://stellar.expert/explorer/testnet/tx/ef6016ace9fb0f40cd07ae20e01bd2d908e8e11f980794ce32a9a295dc419caa); 187 is refused (`#1205`, in simulation) |

- **What it proves:** Blend's own code priced a loan from the guard. At the same moment (Wed 23 Dec, 02:05 UTC) the v1 guard returned `None`, which makes Blend revert. Guard v2 served Tuesday's Pyth close with its true timestamp, and Blend's own 24 h rule accepted it.
- **Honest notes:** we run our own backstop, because activating a pool on Blend's shared testnet backstop takes about 168k BLND of LP, and Blend's faucet pays 5k per account. Blend fixes a pool's oracle at creation, so this is for **new** pools. The weekend path (forecast snapshots into the pool) ran in weekend 2: a [borrow at the weekend mark](https://stellar.expert/explorer/testnet/tx/cd713465baab1b93479f517aab30aaa1a7499f56d51c63a7bcea1ae699eafaaa) and a [held +6% push stored as +3%](https://stellar.expert/explorer/testnet/tx/06788d187a7af2b997528ff9880145c60c0b73c96369094e16509d3da210ec5e).

<details><summary><b>What a lender would have seen</b> (318 past stock-weekends, guard rules on a perp stand-in)</summary>

A 75% / 85% lender, $1M lent per stock-weekend, 29 real weekends from May to Dec 2026, replayed with a push on Sunday afternoon ([BACKTEST.md](BACKTEST.md#lender-replay-23-dec-2026), interactive in the app's [Lender lab](https://leonardoryuta.github.io/weekend-bell/#/lab)):

| Someone fakes the weekend price | Lender reads the raw 24/7 price | Lender reads Weekend Guard's rules on a perp stand-in |
|---|---|---|
| −10% for one read | 4,899 healthy borrowers liquidated | 1,167 |
| −50% for one read | 22,069 | 1,167 |
| +50%, then borrow and walk away | $123,543 lost per $1M | $0 (largest borrow $825k) |
| No attack at all | 187 wrong liquidations, 21 missed | 132 wrong, **114 missed** |

These replays apply the guard's rules to a Hyperliquid perp standing in for the forecast; they are not a real Weekend Bell market. The guard bounds how fast and how far the price moves; it does not see news after the market's Sunday close, so with no attack it misses more. A push held for an hour inside the ±10% band passes through it, and on live markets the whole reachable range (about ±7%) is inside the band.

## On-chain record (testnet)

Full list: [docs/TESTNET_LOG.md](TESTNET_LOG.md). Check any hash: `curl -s https://horizon-testnet.stellar.org/transactions/<hash> | grep '"successful"'`.

| What | Link |
|---|---|
| `weekend_bell` v3 (live markets) | [`CBY7KWF4…RK2SZ6D`](https://stellar.expert/explorer/testnet/contract/CBY7KWF4AZPOCT2GSEPBWLUMMNUFTRMHEN2DLEFTCWEIOZ6XQRK2SZ6D) |
| Weekend 1 settles (18–21 Dec, v2) | [TSLA](https://stellar.expert/explorer/testnet/tx/bf60afd00694e794d20ce96d3a4c0f66881e7f9c533b778692262c76938b33b8), [QQQ](https://stellar.expert/explorer/testnet/tx/9425fe45e3cc8680d93b2182ac148ec89fc68c92d55b8e8e1175ecd1166cf23d), [VOO](https://stellar.expert/explorer/testnet/tx/adbfa757ce0cda84d7640842fbe93cfeecad84df43fd0df5d687420c66e8730f) |
| Weekend 2 (24–28 Dec, v3): opens, guard snapshot, capped push, borrow, settles | [TSLA open](https://stellar.expert/explorer/testnet/tx/06471c97607b87cbbf05663e879276d231b0e9d3c23d0a1f10adc4f8f4db86bf), [snapshot](https://stellar.expert/explorer/testnet/tx/cef89a27729e9e675c5df57cb22a44c135012699caf740d7c997976d2e3af1a9), [capped push](https://stellar.expert/explorer/testnet/tx/06788d187a7af2b997528ff9880145c60c0b73c96369094e16509d3da210ec5e), [borrow](https://stellar.expert/explorer/testnet/tx/cd713465baab1b93479f517aab30aaa1a7499f56d51c63a7bcea1ae699eafaaa), settles [TSLA](https://stellar.expert/explorer/testnet/tx/392e7b287fee44c246debefe30eff4cbb8f894f07311b9bc12d5c878bacdc36c), [QQQ](https://stellar.expert/explorer/testnet/tx/11cc3f59fdf2360b9bd78c8de0280f995b292f520ce0cabf71ce4d33875863d1), [VOO](https://stellar.expert/explorer/testnet/tx/661abfc7e7bd944edd72a99a66e09a2b6fcf7c781f53e4eb9e8e3bf97c5b87d9) |
| Weekend Guard v1 (still reads the forecast at call time; lenders should use v2.1) | [`CBHKP3SA…VHRBT`](https://stellar.expert/explorer/testnet/contract/CBHKP3SA52PUZVMQOWURMHXOS6VB4XXLMGVF4QXXRS7PFUYJZZTVHRBT), [Pyth refresh](https://stellar.expert/explorer/testnet/tx/e1ba05131fc8eeeb5339eb2f552c37610dfe9bcce36bf2914084a5c6ef8505cb) |
| Weekend Guard v2 (v2.1 since 23 Dec, [upgrade](https://stellar.expert/explorer/testnet/tx/688cbdf29845cc32a944ff79d65aef1537140369414ef0a4d55a1ee20ce7ce28), same address) and its Blend pool | [`CCIMYFD6…JXQV5`](https://stellar.expert/explorer/testnet/contract/CCIMYFD65BWZUU7W3J74MAHGOQDZZ4CKVREPF725S3CE2F3IUZ5JXQV5), [Pyth refresh](https://stellar.expert/explorer/testnet/tx/c8ce77dded16918520fbc41ef8acfba05d3c3e243760e79f2fed7f26c49248e8); pool [`CDSZ2MMA…3HTZ`](https://stellar.expert/explorer/testnet/contract/CDSZ2MMAW4TR2XCOGRCZ4D3XQ7Q74UPOV3VOSIX4CY3NHYJOI2T43HTZ), [borrow](https://stellar.expert/explorer/testnet/tx/f7b26490ede55cc303dcbc31355e399f00fd5e49117ffa704279c5bf0de9739e) |
| Practice (test-key signer) | [`CDJUCKGK…QZQ3Q`](https://stellar.expert/explorer/testnet/contract/CDJUCKGKD6TI4VAH2C62KZ5N5Q2R634WO5CSZE7GKBO464JLPDFQZQ3Q), [a smart-account buy](https://stellar.expert/explorer/testnet/tx/f79e5f904b80d5322b3c6e7f31d6297c161c86e3c25c3d8b202f0a38ecf1ca5c) |

Ids: [`deployments/`](../deployments/), [`contracts/weekend-guard/deployment.testnet.json`](../contracts/weekend-guard/deployment.testnet.json) and [`deployment.v2.testnet.json`](../contracts/weekend-guard/deployment.v2.testnet.json) (Guard v2 and the Blend pool).

## Screens

| Home: practice round and weekend price feed | A market: ticket and forecast | Phone |
|---|---|---|
| <img src="screenshots/v4/hero-desktop.png" alt="Home page with the practice round and the weekend price feed" width="360"> | <img src="screenshots/v4/market-desktop.png" alt="A market page with the Higher or Lower ticket" width="360"> | <img src="screenshots/v4/hero-phone.png" alt="Home page on a phone" width="150"> |
| **Home on a weekend (`?weekend=1` previews it): the price lenders read** | | **Weekend home on a phone** |
| <img src="screenshots/v4/weekend-hero-desktop.png" alt="Home while stocks are shut: Friday close, forecast, Monday open and what lenders get now, per stock" width="360"> | | <img src="screenshots/v4/weekend-hero-phone.png" alt="Weekend home on a phone" width="150"> |
| **Lender lab: 318 past stock-weekends** | **Try to fake it: cost of a push, what the guard lets through** | **Lender lab on a phone** |
| <img src="screenshots/v4/lab-desktop.png" alt="Lender lab comparing the raw 24/7 price with Weekend Guard" width="360"> | <img src="screenshots/v4/fake-desktop.png" alt="Try to fake it: a push, its on-chain cost and the guard's capped steps" width="360"> | <img src="screenshots/v4/lab-phone.png" alt="Lender lab on a phone" width="150"> |

The live testnet app on 23 Dec. Practice prices come from Hyperliquid; the weekend price feed and Try to fake it show Pyth-derived prices (data: Pyth Network).
