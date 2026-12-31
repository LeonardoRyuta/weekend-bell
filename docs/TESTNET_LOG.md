# Testnet log

Explorer: `https://stellar.expert/explorer/testnet/tx/<hash>`. All on Stellar **testnet**. Prices are not listed for Pyth-settled markets (Pyth's terms); each settle transaction shows its own verified price on chain.

**Who trades here.** Every trade in this log by alice, bob or carol (`wb-alice`, `wb-bob`, `wb-carol`) or by the practice bots (`wb-sbx-bot-1/2`) comes from a **house bot run by us**, not a user.

| Section | Contract |
|---|---|
| [v3 (current)](#current-deployment-contract-v3-21-dec-2026) | `weekend_bell` `CBY7KWF4AZPOCT2GSEPBWLUMMNUFTRMHEN2DLEFTCWEIOZ6XQRK2SZ6D` |
| [Weekend Guard and lender](#weekend-guard-and-demo-lender-21-dec-2026) | `CBHKP3SA52PUZVMQOWURMHXOS6VB4XXLMGVF4QXXRS7PFUYJZZTVHRBT`, `CDNZHUSMHCZVSU4WAM33RC7CFUDSNDQW7MAEFGGGQKLYP4A5OCTTMDNS` |
| [Weekend 2 preparation](#weekend-2-preparation-operations-22-dec-2026) | top-ups, TTLs, fee bumps, holiday check, rehearsal |
| [Rolling practice sandbox](#rolling-practice-sandbox-synthetic-oracle-21-dec-2026) | `CDJUCKGKD6TI4VAH2C62KZ5N5Q2R634WO5CSZE7GKBO464JLPDFQZQ3Q` |
| [pool:create](#poolcreate-a-blend-v2-pool-behind-weekend-guard-in-one-command-24-dec-2026) | Blend pool `CDAMZVUD…HDQ`, Guard v2.2 `CB23QC45…MWP` (oracle; mark source the live bell, read only) |
| [Attack real Blend](#attack-real-blend-two-blend-v2-pools-one-push-23-dec-2026) | demo pools `CDAQYRGR…ZWEU` (raw) and `CCJAYXPQ…YIPK` (guarded), Guard v2.2 `CBEH56TZ…OJMQ` |
| [On-chain grader](#on-chain-grader-wb_grader-23-dec-2026) | `wb_grader` `CDVUMOJGEJT666MASY47NQ37NG5CKND4RCSCLLBO5WNBWMWDTEXUCRTH` |
| [Live weekend 1](#live-weekend-1-18-21-dec) and [v2](#contract-v2-17-dec-2026-security-review-fixes) | `CB63FPWJMWA27CRFL6463L7GLXI6ABTI5LN444VS4RHDU3QOHO35CAGT` |
| [v1 (superseded)](#superseded-contract-v1-17-dec-2026) | `CBC6DCBAFZUTG22AARCABYXBSJ6KBS6RW52J55BHM2DVHLT43BS4XKCF` |

## Current deployment: contract v3 (21 Dec 2026)
Stale-open fallback (`settle_late`), 2–16 ranges, full SEP-40 with `map_asset`, `mark_cost`. Same admin, test USDC, faucet and real Pyth verifier as v2. v2 stays deployed for its settled markets (`deployments/testnet.json` → `previous`).

| Item | Value / tx |
|---|---|
| weekend_bell v3 | `CBY7KWF4AZPOCT2GSEPBWLUMMNUFTRMHEN2DLEFTCWEIOZ6XQRK2SZ6D` |
| wasm sha256 | `ae3cc74c47f3b962bb1f1d11281b1ac4fefe6ca96df06e1d24dec32d1badc925` |
| upload wasm | `ac5342eb594cb99156138ff87e08aa67bf854199aa14718378db530c819df630` |
| deploy (admin wb-admin, test USDC SAC, Pyth verifier `CAYFT5JE…MRU52`) | `eeefa268e474fb607299c2887aa9adb76ea576b27fde6d5062ad78ff3a6936bf` |
| set_feed TSLA 1435 / QQQ 1363 / VOO 1472 | `22e2382031bd16d247a6f0b42d8e6d535e1febedf0ca56e06a08bc12fd468f27`, `069013cf36933c79194f1032398f0393a294f6cee6e1726eebff2c9feac2f776`, `62c84275769d945b301cb78cd0c9ce6c2de0bf5208e8d462bc62c30a057c9dd6` |
| map_asset wbTSLA / wbQQQ / wbVOO | `933041c029f6f2f028bd24150e22234ab0ebd42615a10c77a5b78d769d14a2fb`, `4a3569e5e96f43a8ff401163bf31fe492ea92e8aa943ff8af6686e780029e55e`, `0f81a6794facdd2e5b0123ba2cc2d376c0876bc19aee6627bf084a690840edd4` |

### v3 replay proof: market 0, TSLA weekend of Mon 9 Mar 2026 (real signed Pyth messages, `replay=true`)
| Step | tx |
|---|---|
| create_market (reference verified by Pyth's verifier) | `e1577765773859b42fcee3472bf4e14e735263b42e2d6bd334642c348df874bd` |
| **settle** with the fresh 09:30:00.000 open | `5e8b861d58caeea7088433514319c9e090267961cbff2cd809b47e621bd3ac60` |
| claim | `f09c1e90f972ae2c14b1f7918e21a1797062d4f30e94cc2664907c6e13ff456f` |
| funder withdraw | `e30ac1bbca1c00fff4e93685304e722e15d33ad980b5182f52332dae971964f5` |

### v3 stale-open proof: market 1, VOO weekend of Mon 13 Apr 2026 (real signed Pyth messages)
The 09:30:00.000 message for this weekend carries a `feedUpdateTimestamp` from the previous Friday (one of the 8 stale VOO opens in the archive).

| Step | tx |
|---|---|
| create_market | `2128afca7826cd2d30b52a8473d54130a18250d5ffaa44cb2076ce8e5598fec1` |
| `settle` with the stale 09:30:00.000 message | refused in simulation: #19 StaleOpen |
| **settle_late** with the stale open + the 09:35:00.000 message (bucket 5, `settle_ts_us` = open + 300 s, event `late = true`) | `927d82f6f7b56381273c11433b7fa1113a5a69b587494bbc63584386bdd9ba37` |
| funder withdraw | `3297687b39cecd1fd90a7ac0b4d4631175a2cae2daaa72c49f55fc1d48b19fc4` |

## Weekend Guard and demo lender (21 Dec 2026)
Source of truth: `contracts/weekend-guard/deployment.testnet.json`. The guard reads Weekend Bell v3 marks by token address (`set_mark_oracle` `5de98e1041371b4bc5772069127aa5acd552cec60fab805810cba0c9f0ba6500`).

| Item | Value / tx |
|---|---|
| weekend guard | `CBHKP3SA52PUZVMQOWURMHXOS6VB4XXLMGVF4QXXRS7PFUYJZZTVHRBT` (wasm sha256 `7ae7dca7…733c`) |
| upload / deploy | `2575c8c59f91a9fc8fb9c4b49171d54ed4476bff71718e2f355a64d23e087c81` / `3f95500281ca1b3b0a1666e5dfb2877332ad032affde8bc727527a8ce7b82a1b` |
| test stocks (SACs, issuer `GBP6PEVC…QNMW`) | wbTSLA `CBBOWUGDCU3QNFX65RONMVMMRFJXOPNORUVI7CHLQ5MSBN67CVYBOGYG`, wbQQQ `CBLHIELTISSFXXBH255DCUCJZELMU453ZGDF2XL4DES6AMLIRYYV35J5`, wbVOO `CB3SYRETVKHQPSNKDYKMVUTWPU3OWAYWNEA557YOIJVDOWCX3H2EFDA6` |
| set_asset wbTSLA / wbQQQ / wbVOO | `26f5ee234a331e28bbe49c8891575270ff2022b43a30b9db1727242924a9b998`, `86150e5ac4a845e2ecba1f7cd53a5c1a51fb816f5fa2019d75db87e8b9af1970`, `2d76879bdb53974a2140dcb28ffd98b5a31f783d081108e56e10f9d4ff53bb7c` |
| **refresh** with a real Pyth Pro message (3 feeds, verified by Pyth's verifier) | `e1ba05131fc8eeeb5339eb2f552c37610dfe9bcce36bf2914084a5c6ef8505cb`, `1021ce54cf50069eb8cbcbde0341a2cf05c1cc42453ef09a358423c8ee98a3f8` |
| lastprice(wbTSLA) | `bf30f2a2612c4203368f286033506f2525cdcbaa622d7265b0a6e2fe8b5a43b5` |
| lender `wb_weekend_lender` | `CDNZHUSMHCZVSU4WAM33RC7CFUDSNDQW7MAEFGGGQKLYP4A5OCTTMDNS`, deploy `09ffc7548e4ffef47b03e4665c17c37219cccb74dff5c38a1710996850b5ca71`, fund `c30d0b16bbdf1cd3807a6c4a55da9968d3634a01c6ff5b13a27e9e0f262b64dd` |
| deposit 10 wbTSLA / **borrow 1,000 USDC** / repay 100 USDC | `fc5fa18d0f27dc7437cf606cdb9d9e7bb27b761d23a8b6194e3d9ef58e57168d` / `dda81b52e4faac5f3e32e2fc6025840b7968ec33fd0450a56267a6bac3d5c1ca` / `67ea079a3ae676816fd27141626c70c9046349673abbc2e4f74642f9d1066f9d` |
| borrow above 50% LTV | rejected in simulation: #2 ExceedsLtv |
| borrow when the guard's price is stale (19:00 UTC) | `quote` → StalePrice; borrow rejected in simulation: #1 PriceUnavailable |
| weekend `refresh_mark` | pending: needs the weekend window (from Fri 25 Dec 20:00 UTC) and a live v3 market |

## Weekend Guard v2 and a Blend v2 pool (23 Dec 2026)

Guard v2 (0.2.0, mode `Hold`) is a new instance; the guard above is untouched. Every id and transaction: [`deployment.v2.testnet.json`](../contracts/weekend-guard/deployment.v2.testnet.json); the story: [BLEND.md](../contracts/weekend-guard/BLEND.md).

| What | Id or tx |
|---|---|
| Weekend Guard v2 | `CCIMYFD65BWZUU7W3J74MAHGOQDZZ4CKVREPF725S3CE2F3IUZ5JXQV5`, deploy [`8c041ad4…`](https://stellar.expert/explorer/testnet/tx/8c041ad49f376fe09cec9354d46313556eccca728dc21b0879c9049db2c1e1cd), `set_mode Hold` [`42593319…`](https://stellar.expert/explorer/testnet/tx/4259331960a7704674dc4ee4ecd9d49a428a0843da7293559687190180c13bb6) |
| Pyth refresh, Tue 22 Dec 20:59:59 UTC session close (TSLA, QQQ, VOO) | [`c8ce77dd…`](https://stellar.expert/explorer/testnet/tx/c8ce77dded16918520fbc41ef8acfba05d3c3e243760e79f2fed7f26c49248e8) |
| Blend pool `WeekendGuard` (Blend's own Wasm, our backstop) | `CDSZ2MMAW4TR2XCOGRCZ4D3XQ7Q74UPOV3VOSIX4CY3NHYJOI2T43HTZ`, deploy [`b7672f5a…`](https://stellar.expert/explorer/testnet/tx/b7672f5a52e979473374f0dc7e8dcaebbf6cd96bf19d5c6b98aed3994adee323), active [`7af30656…`](https://stellar.expert/explorer/testnet/tx/7af3065643891504e488781e40de0ce28b4cf91b4b2218bac219f4002bba84d7) |
| Lender supplies 1,000 USDC | [`f9a08928…`](https://stellar.expert/explorer/testnet/tx/f9a08928e2f5dc73629c94a8fe77ad82cd5b4005c48296f992c47e11a8e4b34e) |
| Borrower: 10 wbTSLA in, 500 USDC out (weeknight, Guard v2 `Held` $392.11) | [`f7b26490…`](https://stellar.expert/explorer/testnet/tx/f7b26490ede55cc303dcbc31355e399f00fd5e49117ffa704279c5bf0de9739e) |
| Second borrower: 1 wbTSLA, 186 USDC at the $186.25 limit; 187 refused in simulation (`#1205`) | [`ef6016ac…`](https://stellar.expert/explorer/testnet/tx/ef6016ace9fb0f40cd07ae20e01bd2d908e8e11f980794ce32a9a295dc419caa) |
| Upgrade to v2.1 (0.2.1, Wed 23 Dec): upload `dist/wb_weekend_guard_v2_1.wasm`, sha256 `6274006c…3cc7` | [`3d249ab3…`](https://stellar.expert/explorer/testnet/tx/3d249ab3c9e24dd20104db605d4f230796477dc9ebe44198557eae750c946c5d) |
| `upgrade(6274006c…)` by the Guard v2 admin: same address, so the Blend pool's oracle is unchanged. `refresh_mark` now stores the 5-minute time-weighted Bell mark (a trade in the same transaction has no weight) and refuses an earlier window's mark (`#14 MarkBeforeWindow`) | [`688cbdf2…`](https://stellar.expert/explorer/testnet/tx/688cbdf29845cc32a944ff79d65aef1537140369414ef0a4d55a1ee20ce7ce28) |
| Code TTL extended (an upload starts at 7 days) | [`a796d907…`](https://stellar.expert/explorer/testnet/tx/a796d907a9a699e742e4888c5809ea639b85b7b73602fa44004b76a7925d56f8) |
| After the upgrade (simulations): code fetched back = dist; `lastprice` wbTSLA/wbQQQ/wbVOO unchanged (`Held` $391.33 / $671.94 / $670.76), USDC `Fixed` $1; config, `Hold`, both closures and `mark_twap` 300 read back; Blend `submit` (borrow 1 USDC) simulates `SUCCESS`; `npm run verify` 46/46 ok | read-only |

### `npm run demo:attack:atomic`: the one-transaction push, v2 against v2.1 (23 Dec 2026, 17:31 to 17:44 UTC, synthetic oracle, fresh accounts)

One attacker transaction ([`contracts/demo-attacker`](../contracts/demo-attacker)) buys the top range on Weekend Bell, calls `refresh_mark` on a Guard v2 and a Guard v2.1, then sells the same shares back. Both guards use the committed builds (`a35ce13a…`, `6274006c…`), the live weekend window plus a closure set to now, live `min_interval` 300 s and `mark_twap` 300 s. The market uses the live v3 ranges (±6%) at b = 300 USDC. Every transaction returned `SUCCESS`.

| Step | Result | Tx |
|---|---|---|
| Honest `refresh_mark`, 5 min after the market opened | v2 $100.00, v2.1 $100.00 | [`0f72df96…`](https://stellar.expert/explorer/testnet/tx/0f72df969d2890d868d6373e50b92bd7daa5a999b39cabfc2f0f24e5137f89ff), [`e2151189…`](https://stellar.expert/explorer/testnet/tx/e21511890412e6452077c354307f0f08c5648b357f92a32359bc1c8fe8e887eb) |
| **One transaction:** buy +6% (589.61 USDC), `refresh_mark` on v2 and v2.1, sell | forecast $100.00, then $106.00 mid-transaction, then $100.00. **v2 stored $103.00** (one capped step) and serves it; **v2.1 stored $100.00**. The attacker's net cost was 11.68 USDC, the 2 × 1% fees | [`75016f52…`](https://stellar.expert/explorer/testnet/tx/75016f52687be074703e916a828378c96159fdd731e019cb333d1a937a4514df) |

Contracts: Weekend Bell `CBNMVIOZU7LWHZDKMBZOCJHQLPD23XMMMC746Q43XDA2M4ASWLHOMMUH`, Guard v2 `CDJFEL7YW3ILFYMFN2ABVFUGSJVPX2F3YEFENESSHOH6VUM2PXH7YVLM`, Guard v2.1 `CBUU5CKPBUVV7I6OCNBGE5VBEGM3OAXTCGVHQD3GVG6PFHP6LF64CCXP`, attacker `CB7PDDD4ULR7TNDAOXB6WQDKRPB6QUMPWSBN5O3GPZOMETXIRHWR5J5T`, MOCK verifier `CCMYHQGLWQJFLQABUMR6X7ZNN4OJ4SS6QAJKU6MFGL2SKZIDCICMENRO`.

### `npm run demo:attack`, weekday run (23 Dec 2026, 02:00 UTC, synthetic oracle, fresh accounts)

| Step | Tx |
|---|---|
| Guard `refresh` with the synthetic Friday reference ($100) | [`a565cec4…`](https://stellar.expert/explorer/testnet/tx/a565cec48a3d24d9fc392f4993ca99ed2186ab667d2b428019b81430a5060a40) |
| Attacker buys the top range: forecast $100 → $120 (3,074.97 USDC) | [`31d69100…`](https://stellar.expert/explorer/testnet/tx/31d6910072d5c09aa49578693059b9ece085eb47529860a7a686a7687de8baa8) |
| Lender reading the raw forecast lends 900 USDC on $1,000 of collateral | [`f07ff32c…`](https://stellar.expert/explorer/testnet/tx/f07ff32cc6d08b7efefbf9af9b6e8c310d61acba7a786f60a51b03895fde1687) |
| Lender reading the guard: refused (`StalePrice`, borrow `PriceUnavailable` in simulation), because the weekend window is closed on a Wednesday | no tx |

### `npm run demo:attack -- --closure`, closure runs (23 Dec 2026, 11:33 to 11:57 UTC, synthetic oracle, fresh accounts)

On a weekday the v1 demo guard has no weekend window, so `--closure` deploys **Weekend Guard v2** (the committed build `contracts/weekend-guard/dist/wb_weekend_guard_v2.wasm`, sha256 `a35ce13a…`; each deployed guard's code was fetched back and matches) with the live weekend window (Fri 20:00 to Mon 14:30 UTC) and one 2-hour market closure set to now. That is the same `set_closures` call the live v2 guard uses for Christmas and New Year. There is no test-only override in the contract. The other settings are the demo's: a regular price is fresh for 30 s (live: 300 s), so the $100 reference ages out quickly. The expected staircase (the keeper's `cappedSteps`, which mirrors `rules::clamp_bps`) is $103.00, $106.09, $109.27, then $112.55, refused as `Diverged`. Both runs matched it, and every transaction below returned `SUCCESS` (Soroban RPC and Horizon).

| Step | 60 s between updates ([guard](https://stellar.expert/explorer/testnet/contract/CBWX4G4F2YMKVELUTOEEKGK26ILY74BKUHNZSMHLEPXVCJBJYJI4XW7Y)) | 300 s, the live spacing ([guard](https://stellar.expert/explorer/testnet/contract/CDXXF75IWBHPZZIRNO7OKQDIHTWFAWN5KBXLQCMSETMAAGUQWRGRS3HV)) |
|---|---|---|
| Deploy Weekend Guard v2 | [`d95bb71e…`](https://stellar.expert/explorer/testnet/tx/d95bb71ebe59feb48647f0a4b4374ccb713304a5fad1a1c4818a77865342d270) | [`814dd528…`](https://stellar.expert/explorer/testnet/tx/814dd528c87c405df0f608a52e685b8364f617b36d2f259972829452a3bbcad9) |
| `set_closures`: one closure from 5 min before now to 2 h after | [`44fef353…`](https://stellar.expert/explorer/testnet/tx/44fef3539840938c3324cb83875f53f5b50672474ee050972b1d7379357124fd) | [`94e97d32…`](https://stellar.expert/explorer/testnet/tx/94e97d32b700cba88e666820083dc07f498612d9fa24087671430cd59bb860bd) |
| `refresh` with the synthetic $100 reference | [`11031b86…`](https://stellar.expert/explorer/testnet/tx/11031b86cb6af2b3ee8028ca05f52f4bb39c6031bfed589f84ac11363e923786) | [`b2d0c9fe…`](https://stellar.expert/explorer/testnet/tx/b2d0c9fe13608c9c7f9e12e038b527290a8868d32c98913ada6893ca4fff5a1b) |
| Attacker buys the top range: forecast $100 → $120 (3,074.97 USDC) | [`23769161…`](https://stellar.expert/explorer/testnet/tx/2376916196df2b62a668a2192160b45e41ca7f7b5f27be9b4411a62f8dce6095) | [`579e6ef6…`](https://stellar.expert/explorer/testnet/tx/579e6ef6a829f98f5eb0f06f44a955cceeaecb64403d9526e7585eb6b8dd4e26) |
| Lender reading the raw forecast lends 900 USDC on $1,000 of collateral | [`00b5b742…`](https://stellar.expert/explorer/testnet/tx/00b5b742ba7f36c2ee3fc8720c58529b9f052c646b571c3f5e4c1c8d040f7eb6) | [`308000c8…`](https://stellar.expert/explorer/testnet/tx/308000c8aa65e84465c362cab486eadc12de3db8904710bb517000b9f2b8e6a7) |
| `refresh_mark` 1: the guard serves $103.00 (`Weekend`); an immediate second update is refused (`TooSoon`, in simulation) | [`403deab8…`](https://stellar.expert/explorer/testnet/tx/403deab829e28aa0fad873f50b927b3a29105f697e8566f3915e1705b4adc47d) (11:35:48) | [`192e6f09…`](https://stellar.expert/explorer/testnet/tx/192e6f09e21836a9ac92d02a8a1993fb939db9a98f9f94ec7a3e9cf052859bdc) (11:40:38) |
| Guarded lender lends 772.50 USDC (75% of $1,030) | [`942c4e86…`](https://stellar.expert/explorer/testnet/tx/942c4e86eeade29f5d09ea414b24be7ea0ac9f4f5e646910cb2e0212ce5324e3) | [`3c9a39a5…`](https://stellar.expert/explorer/testnet/tx/3c9a39a533bc1d056c25cad8ed7899a4a583ba9173c027593304e0bc5ff557ed) |
| `refresh_mark` 2: $106.09 | [`79c39a55…`](https://stellar.expert/explorer/testnet/tx/79c39a551b57cc6a644360034419340137cea8e7c7cdc49ea5272dcb83131082) (11:37:03) | [`e8711801…`](https://stellar.expert/explorer/testnet/tx/e8711801ca96ba54be6185b19b02402696d38e1eb327e99e272a0a76b90590e2) (11:45:53) |
| Guarded lender lends 23.18 more | [`5782e2a3…`](https://stellar.expert/explorer/testnet/tx/5782e2a3372e84a87d19f0a8b400a7a0545cd9cf12edbe08109c2a5523316d60) | [`e473fddd…`](https://stellar.expert/explorer/testnet/tx/e473fddd5d27e3c3306ae0a46d71e720cf8d546ad9568c55a98ec3e1d568c666) |
| `refresh_mark` 3: $109.27 | [`f18a6c65…`](https://stellar.expert/explorer/testnet/tx/f18a6c6598592ecff3773d388f2fb41a18f414684b9312d53f20fa0186daf406) (11:38:23) | [`2c50904d…`](https://stellar.expert/explorer/testnet/tx/2c50904d1cd1b8c2c70d851405d91c9d4b5bb208b64369cfa3ec53dab6c3a15b) (11:51:18) |
| Guarded lender lends 23.87 more: 819.55 USDC in all, under the 825 cap (75% × 110%) | [`44751351…`](https://stellar.expert/explorer/testnet/tx/44751351544cd6c5c561eac206bfda37e278ce66b75cc270d835937f2ebc6eb3) | [`2bfb3824…`](https://stellar.expert/explorer/testnet/tx/2bfb382485b4199d92e8987596ae6aa5422ced70f3b06b398b1a663fff543b9c) |
| `refresh_mark` 4: snapshot $112.55, past ±10%, so the guard serves nothing (`Diverged`); the next borrow is refused (`PriceUnavailable`, in simulation) | [`79acec84…`](https://stellar.expert/explorer/testnet/tx/79acec84302b9a37620abb675b3f42de3d639a614775c8ba00cf716785665b8c) (11:40:48) | [`b44f0d71…`](https://stellar.expert/explorer/testnet/tx/b44f0d715e79b0b55b2872ee9d1bb766848b61ed048092da914464995515f23d) (11:56:33) |

The scheduled weekend run (Fri 25 Dec 00:23 UTC) uses the default v1 guard and its own Friday-to-Monday window.

## Weekend 2 preparation: operations (22 Dec 2026)
Runbook: [RUNBOOK.md](RUNBOOK.md).

**Holiday check (Thu 24 Dec early close, Fri 25 Dec closed).**
- The keeper's calendar (`keeper/src/time.ts`) puts the reference at 12:59:59.800 ET on Thu 24 Dec and the open at 09:30 ET on Mon 28 Dec. Trading closes Sun 18:00 ET. Reference to open is 3 d 20.5 h, inside the contract's 4-day limit (unit tests in `keeper/test/ops.test.ts` and `live.test.ts`).
- Pyth's own session flags follow early closes. On the last early close (Fri 27 Nov 2026), TSLA, QQQ and VOO were `regular` with a fresh price at 12:45, 12:55 and 12:59:59.800 ET (17:45, 17:55 and 17:59:59.800 UTC). At 13:00:00.000 they were `postMarket`. On 24 Dec 2025, VOO was `regular` at 12:59:59.800 and `closed` at 13:00:00.200.
- Weekend Guard (read in `contracts/weekend-guard/src/{lib,rules}.rs`; no change needed, no upgrade):
  - the "Friday reference" is simply the newest stored regular-session price, valid `ref_max_age` = 4 days. A refresh at Thu 17:45–17:59 UTC lasts until Mon ~17:45–17:59 UTC, after the window closes (Mon 14:30).
  - the window opens on Friday 20:00 UTC by weekday, with no holiday calendar. From Thu 18:00 to Fri 20:00 UTC the guard returns `StalePrice` (lender paused for the holiday), which is the intended fail-closed behaviour.
  - a refresh after 13:00 ET Thursday is rejected (`WrongSession`), so the reference can't drift into the post-market.

**Rehearsal (simulated, nothing submitted).** `create_market` for TSLA, QQQ and VOO was simulated on v3 against the real Pyth Lazer verifier, all three passing. Setup:
- the reference was the Mon 21 Dec 15:59:59.800 ET message;
- the open was Thu 24 Dec 09:30 ET and the close Wed 23 Dec 18:00 ET, so the live rules applied (`replay=false`);
- run with `open-weekend --dry-run`, then again with `live:oneshot --dry-run --no-wait` (the timed-open path, reading the references saved locally). Simulated resource fee: about 440 XLM per market.

Also dry-run:
- `live:tick --dry-run`: the guard `refresh` simulation passed and the phase came out `between`;
- `live:tick` for real: the status file was written.

Wednesday's 15:59:59.800 ET rehearsal (`live:oneshot --ref-date 2026-12-23 --dry-run --no-wait`) can only run after 21:00 UTC Wed.

**Testnet fee spike and fee bumps.**
- Soroban rent rose from about 1.1 XLM per sandbox `create_market` (until 09:00 UTC) to 346 XLM at 14:39 UTC. A transaction's own fee is capped at 429.5 XLM (uint32).
- The keeper now wraps such transactions in a fee bump (inner fee 100 stroops, real resource fee declared, outer int64 fee paid by the same account). Proof: fee bump with an inner fee below the resource fee `9a6e29e969f695410c5a2f10519fdf9232f03e65070838dae381472d923e036f`; the same through `invoke` (`WB_FEE_BUMP_ABOVE=0`) `9bde902ae1a603308364a3daedca2bd5b5a9c57ce60f30554a2a973af45df23e`.

| Top-up (friendbot account merged into the target) | tx |
|---|---|
| wb-admin ×3 (→ ~39k XLM) | `4d3f74ca21b0605e22a7668f571e470062912a114f639436a28d44ffae6b64e0`, `de24d226708a9dfa7f1e891bdebda3f7846e8ae8f75f5aa04d0319b538294ae4`, `17a3aa31e8f11fda2c83c6cf1aff62cf2dd9a4887902e6fdac06a69c6d7e3307` |
| wb-funder ×3 (→ ~40k XLM) | `7713c99b281f0898bbb50d9da4c7d62e201f8cf55b3fe58ac61f3c8b61f3bee7`, `85fa070b3c5e6f31b2058d947af56eba91ba660ac741eebe79b38399ad7ee348`, `b5f5d3e99a457d4f2ce8edf1e7d483342c69de547a65208fe18710998b93c14f` |
| wb-guard ×2 (→ ~29.8k XLM) | `614077ccb1951f488202d1f3061e7d569d229639694f8f3a8bc3157cf0a8e9c7`, `fa59bd5ac6c5686a80112c1d141700d4a596b09351bbfd8d581062b06c6caa02` |

| TTL extension (`WB_TTL_DAYS=60 npm run extend-ttl`) | tx |
|---|---|
| wbTSLA / wbQQQ / wbVOO SAC instances, 6.1 → 60 d | `768776b759c17bd5e48130488d4c5abdb374950643c8018b0a4c1ea5934f9d5e`, `02bab5a9ba8a1eb5514bff3c657dfdc002d3c098e5e4d77d4106c5e8f94f7477`, `59dccc6865352d0235ee2c0340ba7fbdc2046c4b59f36130eb7babc0a7263bd1` |
| lender instance + code, 59 → 60 d | `128a55bb1800ccd62d039af656510b92eae70166a97ccf80c64440f3938dc598` |
| lender's wbTSLA and USDC balances, borrower position | `2b645c38ca33e795a0e036eca3170e5b25e71a8be7cd4c71ce8348bd4469b4df` |
| USDC balances held by v3, the sandbox and the faucet | `ffb102e92048c078023e1b2d793817375401ab2be8fefb2ee93e7f63d9b750c0` |
| guard `extend_ttl()` (its per-asset entries) | `2f266cc1771d220ae864ff3493853640fcc868bdeb99a1ee972a511b837a81c6` |

## Rolling practice sandbox (synthetic oracle, 21 Dec 2026)
**SYNTHETIC ORACLE: not Pyth data.** Made-up prices from a seeded random walk, signed by a sandbox test key (kept outside the repo) and checked by the mock verifier `CDSAKIXTB56DN6THDFFKWLKKMG7KWEWTB7EDTMI6HBXGFVKO3WX6K4D4`. GitHub Actions (`.github/workflows/sandbox-runner.yml`, a self-relaying job, no PC) runs `sandbox:cycle` 20 s after every :00 and :30 UTC slot. Each cycle settles the rounds opening at that slot, withdraws the funder's leftover, and opens the next SYNTH_A/B/C rounds. Each round lasts 60 minutes and a new one starts every 30 minutes, so one is always open. Two house bots run by us (labelled noise bots) trade small amounts.

| Item | Value / tx |
|---|---|
| weekend_bell (sandbox, v3 wasm, 12 ranges with a 0 bps edge) | `CDJUCKGKD6TI4VAH2C62KZ5N5Q2R634WO5CSZE7GKBO464JLPDFQZQ3Q`, deploy `1ef6aaf745a9cd7f741f02ae94e4cb713be3bb06ff79738d2f2882e4fa4de768` |
| admin = funder | `wb-sbx-admin` `GCWD4BONSTPJFD7KKRMQCD2YZH2LSLJTLCKHWQFGQQ7FCVASBF6452NQ` |
| house bots (ours) | `GCFOORK37DCR7BJETOXXKJVKHGWURACVXXLSPYZGIHXOUQODYI74O36F`, `GBDC2ZTCV7G6GQ3OLJ254PRQ5VBU3LYYCUYLX4ATTLN7NVEC3JHIB3Y6` |

Every cycle's transactions are in the Actions log of the "sandbox runner" workflow and on the contract's stellar.expert page. One cycle by the runner (21 Dec, 22:32 UTC):

| Step | tx |
|---|---|
| settle #15 / #16 / #17 (synthetic open) | `12957397f428b9aaebdc53695081dc39b67f7632975d954334eedf11f5c4e437` / `a0a43e0de6bb96124c95f4f88a38cde24b66bc2ec7e1b75a33c04b1facac39f3` / `ac1023f10daea73c451a4526e3ac8e4ffccbc8d6da303005564502f33abf17b5` |
| next round: create #18 / #19 / #20 | `b43b7b2dead2cffaa8215feda3e645e8babbd7c16a262213773ed2209271af06` / `d677f0a95d19d273ca3769b9c97e852261a61477881df55e3c26808faecadb63` / `ab3a25666eca95b307ebb0a01d06321ccd08c3cf1416788a7b5da48521f01647` |

### Smart-account test wallet (web app, 21 Dec 2026, 22:47 UTC)
A fresh test wallet signed in through the web app on the sandbox. The account is an OpenZeppelin smart account (C-address); OpenZeppelin Channels paid every fee, so the wallet held no XLM.

| Step | tx |
|---|---|
| create smart account `CCKS4L4L5IU2A53WBBA75JVWGXKW5OS3UFN6E2XFXPDAK6ZBBUGN7A5D` | `07ecfa0af919f45f5450331719237a78d9d0e5ab94b2c7a464946290cb77913f` |
| faucet drip (1,000 test USDC) | `d7be7fb53d964740d004227e2d3b70f5884b371620b0828bdcd4a77bbb57c19d` |
| buy $5 on sandbox market 19 | `f79e5f904b80d5322b3c6e7f31d6297c161c86e3c25c3d8b202f0a38ecf1ca5c` |

**First rolling sandbox, v2 wasm (`CCYPYYD3TYO5RIVRIM2T2IXRTVSSVUB5EZGYCWE7X72LJ34T6POHIHLZ`, deploy `da70d6e697a80a31e4af2b81e7e90ad3e40b7deae2654fbe918b1897f233d013`), replaced by the v3 sandbox the same day.** One full cycle, run by the workflow at 19:31 UTC:

| Step | tx |
|---|---|
| settle #0 SYNTH_A (synthetic open, bucket 4) | `b237973872b9ae2d609dfa0c7c4bbbb9f96c305bb2d8694678d5f2ec914baa99` |
| withdraw #0 / bot claim #0 | `9b9bfe8834b2b28850d1c883f6ce5c56005ab26d9a7bf8c1ac0878ac79d39ff3` / `0d39a05290d621daf1dee5d19454172f33c16a815772ededf3815ba3e2610852` |
| settle #1 SYNTH_B (bucket 2) / withdraw / bot claim | `af366e5d9a11cd12184d14aadf9b1e7d76568cbab2435d5f62f6e47f5377238c` / `4c1b752963470ebf8604237d18d3151a550de754e26d8818dc15f77cec74254b` / `d266ec6ff784c302529fdb6e579211cf781efc3a19c6e9c80812817f6ac1a005` |
| settle #2 SYNTH_C (bucket 7) / withdraw / bot claims | `bffcc041308ffbd17cbed4f627a227319f213e01297a6501582b433017a19afa` / `9bf37a37e486ec77beeb339b88170bf12878aa5d5cf1b158cee3289ed8375f5e` / `86330ba0ecd66490663df1a11ab87570cd33f90c879be1928ffb0e9b4883b7f0`, `cf7256d206bcf80e911d8a1a205fb80681dbf16a154a75b42bb23cec515d8c76` |
| next round: create #3 / #4 / #5 | `8e258011836a9a6d353f845e0fac47780e1d0196fc672af2ac05fb585b2aeb19` / `42fded0be4c9c82aec0de5a94585a0c6c87b7eabfb8319a7e60d8b5263c2b644` / `0c23572eb937e08b7f75007ecf9d6ea3c9f916060412a55f9d4e0ee5b8d7691f` |
| bot buys on #3 / #4 | `a7a7faad6f89d3fa8c3f152095160ef377973c8d5a47e55a72139f98555224e7` / `56d288dcc6be3ec3338906ec4ed666bdf503603aa3018991075b341ad92509ab` |

## pool:create: a Blend v2 pool behind Weekend Guard in one command (24 Dec 2026)
`npm run pool:create` ([tools/pool-create.ts](../tools/pool-create.ts), [five-minute integration](INTEGRATE.md#five-minute-integration)), run Thu 24 Dec 2026 14:51–14:54 UTC, 154 s, with the defaults: TSLA, collateral factor 50%, 10,000 test USDC. It used fresh friendbot accounts and **real Pyth data**. The Friday reference is the signed message the live Guard v2.1 accepted at 14:30:43 UTC (its [refresh tx](https://stellar.expert/explorer/testnet/tx/51815eee2517631b3155f050ea9bb933612e12621308015b2092feab63eb6ad6)), read from chain and verified again by Pyth's verifier `CAYFT5JE…`. The live instances were only read: the rules, closures and 300 s average were copied from Guard v2.1, and the mark source is Weekend Bell v3 `CBY7KWF4…`. Horizon: 29/29 transactions found and successful.

| Contract | Id |
|---|---|
| Blend pool "WB guard TSLA" | [`CDAMZVUDDGTRVITE6G62HC7TS6B3TEE7AE5QYTBUTWVRMYRCFWNNZHDQ`](https://stellar.expert/explorer/testnet/contract/CDAMZVUDDGTRVITE6G62HC7TS6B3TEE7AE5QYTBUTWVRMYRCFWNNZHDQ) |
| Weekend Guard v2.2 (its oracle; demo instance) | [`CB23QC452XX72N26NJMNLEUX5VDDGSULZGKQIAC4FPXC7BFJKZCO7MWP`](https://stellar.expert/explorer/testnet/contract/CB23QC452XX72N26NJMNLEUX5VDDGSULZGKQIAC4FPXC7BFJKZCO7MWP) |
| wbTSLA (test) / USDC (test) | `CDDGAK3KHMPOTMDEXPSTJKAHS4JD33R6J5DK3EEUPTYFPC7OGY2EBXG7` / `CB7DY6LEVGWSKHURFXGRH64VYQPNL4U3XRITSWWDMQTACHTM2EOWLIQL` |
| comet LP / emitter / pool factory / backstop | `CAF42EEPNKYPFTKV24CRS6QNMTIXXJGTMCFR3W33IB6HED6XYA3CLTI6` / `CB2UPCTRXOVH7Z53SGZFSD4SHBKYWGDV7KBNXMJEFJSDFCX5XC6WMYIJ` / `CDTKQIVCNORL2L5XQIGFWVSAWSYOH6YVATSRCXL3D2MYYKMOLD75CFRH` / `CDBJ3MQTIOF62722LOZFPTL7M5HUDJZIIDL33CDKCWAFSG6GL652ACWM` |

| Step | Tx |
|---|---|
| deploy Weekend Guard v2.2 | `9010752b06bd193484df7b9050f8c867f29ae1dffa625b33c2960ec7d4246e78` |
| guard set_asset wbTSLA (feed 1435, `Other(TSLA)`) / USDC fixed $1 | `1002ab9e216ef4f46845c546762057808fa53ed67d861c97c739695c97805589` / `1b28c0a5468e92cdd0002b80f31de60409fe320296ab533fc282627a6903a583` |
| guard mode Hold / 300 s average / closures (copied) | `8d8a22a7900e04163f38b44e596bc67cf261f582b0e8dfff5d78d3546906c2cc` / `09086b671d30161a0c4fe753b6c1c02349833053435872bb577a3b4d5d01ccef` / `e31d69348eddcc8803e39f329f8fa43e84067c15868b474678e1eeb3850af6f6` |
| guard refresh (signed Pyth TSLA, stored $397.86 at 14:30:43 UTC) | `7485b83f32b49cf85f0ba4524243c06cbdfde7459d6262cec3792b28c8a5e9ea` |
| comet new_c_pool / emitter / factory / backstop | `37c8cf4dd36b3614d120ebd9a0a7429e668d1c574d369e2861a57e193a6d9955` / `60823132a0f0d5f62f0c61c31141a05b99c979fedbc6a74c11c50e6b56971a8a` / `ee6a9eed4651128dcd282bdf7900f9fb249fa037ac7a8148568c27402866dab9` / `e88612e1b764ed5b9e62dd5a258f55acf0ec1110187fc187d997266c7c2e1d97` |
| factory deploy pool (oracle = the guard) | `37f42e3caa1891509d4dbfc037dd51f0178306775fc5a48a0471de1f73bb44d7` |
| set_reserve wbTSLA (c_factor 50%, cap 10) / USDC (l_factor 95%) | `3a9b5dc697ddedc6fd2aae7ab0da1e45a5d917b585f56d5fef1e16cefc030692` / `5fbd038ae04d1e43cce91e9f6c536a54a9fe84080d1437ae387a757e78a5577b` |
| backstop deposit / pool active | `d806c606b21ad60a17d1f202072bd29ae86e0a5ae9125d27be9e2c66ae598ab4` / `c6de6d986598c2a7fd6f9e22946641ce7d34db13b01d39763619755ab6602d79` |
| guard set_coc (secured $3,978.58, LTV 4,750 bps, 1x) | `d9305f75c7e20d9c9e4a23730706d9fbcb537cf71cd42de4ebef86606d086c54` |
| lender supplies 10,000 USDC | `7c71305fcb30dfef2e072aca0b2522e03430a6e160b94ec83e793eeb697d69bc` |

What the pool saw:
- `lastprice(Stellar(wbTSLA))` = $397.86 at 14:30:43 UTC, verdict `Held`: the last Pyth price with its true timestamp, as mode `Hold` serves it.
- Blend's limit for 1 wbTSLA was $397.86 × 50% × 95% = $188.98. A borrow of $187.00 was accepted in simulation; a borrow of $189.98 was **refused by Blend, `#1205 InvalidHf`**, in simulation.
- `capacity` and `coc_quote` read `none`, because the live TSLA market for weekend 2 had not opened on Weekend Bell v3. So `--cap auto` fell back to 10 wbTSLA ($1,890 of borrowing at 47.5%). At the live depth b = 300, capacity is about $5.6k ([BACKTEST](BACKTEST.md#capacity-how-much-depth-a-pool-needs-23-dec-2026)), so this cap would pass the check. `refresh_mark` answered `#9 NotWeekend` (14:54 UTC, before the Christmas closure at 18:00 UTC).
- A re-run (`npm run pool:create`, same state file) skipped every finished step. It found the reference already stored (`#7 NotNewer`) and printed the same reads.
- **Re-read with weekend 2 open (Sun 27 Dec 2026, 00:40 UTC).** The same state file, with only the final read step cleared, so no pool step ran again. The guard took a signed Pyth TSLA update (`feabbca595cc4f13b04e843d112eb1f7399b9c8392b2f2a4e2e3be0b65bf8b3a`) and then the weekend mark from live market #2 (`refresh_mark`, `d73fd5b1cbad70b56583300e141b5f5ae722fa193737e3f39810e690922bf947`).
  - `lastprice` = $392.05, verdict `Weekend`: the pool now prices wbTSLA from the forecast, not from Thursday's close.
  - `coc_quote`: market 2; one 3% step costs $158.52 of capital; it could move $56.69 of this pool's borrowing; `ok = true`.
  - `capacity` = $5,283.88 of borrowing that the forecast can back, in line with the ≈ $5.6k the backtest gives for b = 300. The pool's cap of 10 wbTSLA (about $1,860 of borrowing) is within it.

## Attack real Blend: two Blend v2 pools, one push (23 Dec 2026)
`npm run demo:attack:blend` ([tools/attack-blend.ts](../tools/attack-blend.ts)), run Wed 23 Dec 2026 18:07–18:14 UTC. Fresh friendbot accounts, **SYNTHETIC prices** (a local test key, checked by the MOCK verifier), demo instances only: no live contract (v3 bell, Guard v1/v2.1, the Blend pool `CDSZ2MMA…`) was touched. Horizon: 56/56 transactions found and successful.

Two pools deployed from **Blend's own testnet Wasm** (pool `a41fc53d…`, factory `31328050…`, backstop `c1f4502a…`, emitter `438a5528…`), the same reserves (wbSYN collateral at c_factor 0.90, test USDC at l_factor 0.95: LTV 85.5%; wbSYN supply cap 1,000), the same 100 wbSYN of collateral ($10,000 at Friday's $100), and one forecast market (b = 300 USDC, outer ranges at ±20% as in `demo:attack`, so +20% is reachable; live markets stop at about ±7%). The only difference is the oracle.

| Contract | Id |
|---|---|
| Blend pool "raw" (oracle: raw forecast) | `CDAQYRGREA4IWNK7A77CC2B7IIMSQXXEH3P3J7OUUZZ2ESGFPR4RZWEU` |
| Blend pool "guarded" (oracle: Weekend Guard v2.2) | `CCJAYXPQAZZXOBQZOQOM4GYC5FTPQASR6PTXXARJ4RTAYPZHXXWIYIPK` |
| Weekend Guard v2.2 (demo; code `44cc6799…f9fef7` = `dist/wb_weekend_guard_v2_2.wasm`) | `CBEH56TZQNIRI3NJE2YYO5VWUTT5MEDSTFOHTCXXOOCEZI6UN233OJMQ` |
| raw forecast oracle (`contracts/demo-raw-oracle`, code `5dcf7529…`) | `CBBROOVVBTHFHXM77SIZHCYSSY3MOASLDPYHLGSTZFIIRVYEKOOUA5UZ` |
| Weekend Bell v3 (committed build) / MOCK verifier | `CBIZWAMC4D4OR3M2CQ2EFBKY4YOSXYKBTNGCGKPAVYXAGOS6OI2ZVQ2J` / `CAO4BIQYJOTYTQ6SIMJJUA3MNB44LIGD4DBXTZZXUZK6UWMEURY27AIK` |
| Blend backstop / pool factory / emitter / BLND:USDC comet | `CDX7RCIK…MZN5` / `CB5DE3YW…WV74` / `CCDH3M27…GSRH` / `CDNIO4LJ…CAVF` |

| Step | tx | What it proves |
|---|---|---|
| guard `set_coc` ($100k secured = supply cap × $100, LTV 85.5%, 1×) | `27e354621f6acc32b7ee9f504c24efd3aedd953bbc294523106f74aee192b2c5` | the check is configured on chain |
| backstop deposit + `set_status 0`, pool "raw" / "guarded" | `e620ceed31fe81adaf8fed0dfeaa875a21d061bf32bdfda945ff8dfdcbd28729`, `0fbc759c3cfd0f3a3f6b1258bbce0e81005cedc6b7127405600da5e4216829ee` / `1a4379313653bfc6f22848297dde32a3d39b7c6d3207cd9ae7261ba55f9a7b93`, `37a5eef3128f2cb3979c2e96b56a02e74a2f783af94544cafd11b8ea928d8d8c` | both pools are active Blend pools |
| attacker posts 100 wbSYN, "raw" / "guarded" | `df926628c18927968b0dd6d2b005f438d5929ec12325d4d00805a0e84b0cd495` / `46a793d26ab5af7ff25615964b285c51bcfc5a58ac16480b01f687e5c7fcc16e` | same collateral in both |
| `coc_quote` before any push (simulation) | — | one 3% step costs 46.71 USDC of capital; it could move 2,565 USDC of borrowing; `capacity` = 1,556.92 USDC; `refresh_mark` → `Error(Contract, #15)` Unaffordable even unpushed |
| **attacker buys the top range: forecast $100.00 → $120.00** (922.49 USDC with fee) | `b9660b920118478154c93cfa3fffb0787337feb177b6ef9bb8bb76cc16976c27` | the push |
| **pool "raw" lends 10,259 USDC** | `54498a034a6bf4a1b75f5b5daedcdc8745c21d52f8a9ebe58882ec9fcb2cf8a4` | Blend lent against the pushed $120: more than the $10,000 of real collateral, and 1,709 USDC over the honest limit (8,550) |
| push held 63 s (the guard's whole 60 s average); `refresh_mark` (simulation) | — | `Error(Contract, #15)` Unaffordable: a step now costs 27.85 USDC < 2,565; nothing stored; the guard keeps serving `Held $100.00` |
| pool "guarded", borrow 10,259 USDC (simulation) | — | **`Error(Contract, #1205)` InvalidHf: Blend's own health check refuses** |
| pool "guarded" lends 8,549 USDC at the real price | `399cf9d632bb448ae36fd7d0beb8f84af8a0a9b94e1b04fe2327069761053ede` | the guarded pool still works at the honest limit |
| guard `set_coc` secured = capacity / LTV (1,085.62 USDC) | `0780c39516d5b6d33afecae4d922ee6ce7b6b306e4c79d9b2baaa7b6c050d838` | a lender within capacity |
| guard `refresh_mark` accepted: stored $103.00 (one capped 3% step) | `a63e9f9ac780dc1a28b1da4b88eb83181c902512253471d18dddac1655892ccf` | same forecast, smaller book: the check passes, the 3% cap still bounds it (29.3M CPU instructions declared, of 100M); borrowing 10,259 again → `#1205` (simulation) |
| attacker sells the push back | `b841a550f95095344dd2236b1761ff71248a0bab72734e8cd936e72859d55ed8` | the forecast is back at $100.00; the push cost 18.27 USDC net (fees); the raw pool still holds 10,259 USDC of debt on $10,000 of collateral |

All other transactions of the run (accounts, tokens, uploads, deploys, reserves) are printed by the script and were checked on Horizon in the same run.

## On-chain grader `wb_grader` (23 Dec 2026)
Admin-less, permissionless report card ([contracts/wb-grader](../contracts/wb-grader/README.md)): `grade(bell, market_id)` stores a settled market's closing forecast, Friday close and verified open, and both errors in bps; `record(symbol)` keeps the tally. Bells fixed at deploy: v2 `CB63FPWJ…CAGT` and v3 `CBY7KWF4…SZ6D`. Deployed and graded from fresh friendbot accounts.

| Step | Transaction |
|---|---|
| upload wasm `77ed7c34bef55ef411c3ff780fbb65a64d0306bab7c2f6c248223b95c7500259` | `d4c3be2f798ada3d625f7815b8e711405b17957e9dbb468bbd079e20cd73dfca` |
| deploy `CDVUMOJGEJT666MASY47NQ37NG5CKND4RCSCLLBO5WNBWMWDTEXUCRTH` (no admin) | `1c4b841d702ea8f642916d7b3277c7b3fca8c8b5ecfb3b1b5326a7eba5083197` |
| grade weekend 1, v2 #2 TSLA: not scored (no trades) | `11de9c2b171c1b19a5cac4387e45544d4b3f3038d158777628f3d528a1a63a4f` |
| grade weekend 1, v2 #3 QQQ: not scored (no trades) | `f71eb68eae36ac00634fa6bbdc9f85ee6b1c8eac13653a65a6e856e81c3d5442` |
| grade weekend 1, v2 #4 VOO: not scored (no trades) | `01d74bfce21201f94b4e531cdd7fe6e2b1fc105fd1ed26c446a11e9ec91782ba` |
| `grade` on v3 #0 (replay proof) | refused in simulation: #4 Replay |

`scorecard()` after weekend 1: graded 3, scored 0. Weekend 2 (trades from house bots run by us) was graded with `npm run grade` on Mon 28 Dec:
Weekend 2 graded Mon 28 Dec 2026, 15:23 UTC, from a fresh friendbot account (`GCEYRWMI…MORM`); Horizon: 3/3 successful. Errors in bps of the Friday (here Thursday 24 Dec) close, as the grader stores them.

| Market | Closing forecast (mark at last trade) | Forecast err | Close err | Result | Grade tx |
|---|---|---|---|---|---|
| v3 #2 TSLA | $392.67 (Sun 22:55:45 UTC) | 92 bps | 110 bps | forecast beat close | `ca63ceb434719b5ff95f6ff98b2521b51b835b3ffbcfdede59ac44087ee1f080` |
| v3 #3 QQQ | $679.14 (Sun 22:50:45 UTC) | 43 bps | 67 bps | forecast beat close | `68d8ba7c9724877be439dec1c0a2f0685826b1f887ba7b810275a38930365e87` |
| v3 #4 VOO | $678.87 (Sun 22:50:50 UTC) | 23 bps | 47 bps | forecast beat close | `536320b42c3b1662af54b36ad91a58a9d9e423feaf82378853221d578a79a27f` |

`scorecard()` after weekend 2: graded 6, scored 3, wins 3; mean forecast error 52 bps vs 74 bps for the close. Trades: 76 per market from the house bots, plus 2 on TSLA from our capped-push test. Prices: Pyth Network.

## Live weekend 3 (31 Dec-4 Jan, New Year)
Opened Thu 31 Dec 2026, 21:00 UTC, by the GitHub Actions live runner on the v3 contract `CBY7KWF4AZPOCT2GSEPBWLUMMNUFTRMHEN2DLEFTCWEIOZ6XQRK2SZ6D` (`replay=false`), 7 to 17 seconds after the regular close. Horizon: 3/3 successful.
- Trading closes Sun 3 Jan, 18:00 ET (23:00 UTC). Settlement uses the signed update at Mon 4 Jan, 09:30:00.000 ET.
- Each market: b = 300, funder deposit 1,381.5511 test USDC. Trades by `wb-alice`, `wb-bob` and `wb-carol` are bot trades.

| Market | Symbol (feed) | create_market tx |
|---|---|---|
| #5 | TSLA (1435) | `88fc799bf503a7328dfd6fb99272b4a4dab02038a87979e7415101e5ac574fe4` |
| #6 | QQQ (1363) | `3a3c1e1391c7fa761cfd22487062d8c34e2630df03a89812628be2823fc2edfe` |
| #7 | VOO (1472) | `14a670023cdd04f90241cc81881eb87fbcc1e593a6da0f9fc36782e0f73d27bc` |

## Live weekend 2 (24-28 Dec, Christmas)
Opened Sat 26 Dec 2026, 02:34 UTC, by the GitHub Actions live runner on the v3 contract `CBY7KWF4AZPOCT2GSEPBWLUMMNUFTRMHEN2DLEFTCWEIOZ6XQRK2SZ6D` (`replay=false`).
- Late by 32 hours: from Thu 24 Dec 18:00 UTC, every Pyth request with our key answered HTTP 429 (rate limited), so each 5-minute tick's open failed and the guards served no weekend price (fail closed). A new key was set at Sat 02:16 UTC; the next runner slice opened all three markets on its first tick.
- Reference: Pyth-signed update at Thu 24 Dec, 17:59:59.800 ET, verified on chain by the Pyth verifier when each market was created.
- Trading closes Sun 27 Dec, 18:00 ET (23:00 UTC). Settlement uses the signed update at Mon 28 Dec, 09:30:00.000 ET.
- Each market: b = 300, funder deposit 1,381.5511 test USDC.

| Market | Symbol (feed) | create_market tx (02:34 UTC) |
|---|---|---|
| #2 | TSLA (1435) | `06471c97607b87cbbf05663e879276d231b0e9d3c23d0a1f10adc4f8f4db86bf` |
| #3 | QQQ (1363) | `fdbcd9a94ab99f2f21e0256dbff22ff7e046aca926ede74ecb5a510cee08507e` |
| #4 | VOO (1472) | `1940a58cc66c836c1bdd86643a5f83121220f439a07155963b2c4297f9805170` |

First weekend marks:

| Guard | wbTSLA | wbQQQ | wbVOO |
|---|---|---|---|
| Guard v1 `CBHKP3SA…` `refresh_mark` (02:35 UTC) | `c9c60c76bc9bf4dbe9c022ae410dbb7d44824b1a31015a585b64016bb97802dd` | `fa64bef6c6e15e17138a3042d7d1fe83c982879e70013eabd238984b0eb56d52` | `af8d0d83ef96694e977acdfd14b237e1b4841908665e7ebf3690805832e0d9fa` |
| Guard v2.1 `CCIMYFD6…` `refresh_mark` with 5-minute average (02:40 UTC; Blend pool `CDSZ2MMA…` reads this guard) | `cef89a27729e9e675c5df57cb22a44c135012699caf740d7c997976d2e3af1a9` | `186dee78bfc688851748ac7f78f4ca35ad3377acfdc107d7c9979f5a21687e6e` | `33f46d2c24eaf920957d048b489a49ef57de7841dd8ffafcf4b117957330040f` |

### Live proofs on weekend 2: borrow at the weekend mark, capped push (Sat 26 Dec 2026, 13:57 to 14:31 UTC)
`npm run proof:live` ([tools/live-proof.ts](../tools/live-proof.ts)), from fresh friendbot accounts (never the runner's), on the live Blend pool `CDSZ2MMA…` (oracle: Weekend Guard v2.1 `CCIMYFD6…`, max move 300 bps per refresh, band 1,000 bps, min interval 300 s) and live market #2 (TSLA). The `refresh_mark` calls are the runner's own; the runner refreshes a mark that moved, at most every 300 s. Blend's limit for 1 wbTSLA is price × 50% (c_factor) × 95% (l_factor).

| Step | Result | Tx |
|---|---|---|
| Fresh borrower: trustlines, 1 test wbTSLA minted by its test issuer | | [`25870174…`](https://stellar.expert/explorer/testnet/tx/258701741e35dba5d838928b79491b8692ed465407dd5d37214544483477ebc6), [`f3a10339…`](https://stellar.expert/explorer/testnet/tx/f3a103395edc8768ec7d5833ecdb377e28dd7dcdc67bf17f37537b079d912c1d) |
| **Borrow at the weekend mark**: guard serves $392.20 (weekend mark; the reference, Thu 24 Dec close, is $393.97). Limit $186.29 (Friday-close pricing would give $187.14). Supply 1 wbTSLA, borrow $185.00 | accepted | [`cd713465…`](https://stellar.expert/explorer/testnet/tx/cd713465baab1b93479f517aab30aaa1a7499f56d51c63a7bcea1ae699eafaaa) |
| Borrow $2.29 more (past the limit) | refused by Blend, `#1205 InvalidHf` (simulation) | no tx |
| Fresh trader: trustline, faucet drip 1,000 test USDC | | [`9510eab3…`](https://stellar.expert/explorer/testnet/tx/9510eab3c51b19f9890aa570b81c891466b551f5ffc1f5576051dd066ff0b7a2), [`a3c659b9…`](https://stellar.expert/explorer/testnet/tx/a3c659b900ccd5cc9e55c7ae2fb0730e76bccc0c9ee7aec905addfdd68fe74a6) |
| **Push**: buy the top range for 512.73 USDC, about 70 s after a runner tick. Forecast $392.09 → $415.62 (+6.0%) | | [`8f6724e3…`](https://stellar.expert/explorer/testnet/tx/8f6724e3ca040be354e749e09132582c6c383b0f4f456cccf8e4b5a66c143768) |
| Runner's `refresh_mark` wbTSLA, 14:20:50: 5-minute average $410.91 (+4.78%), **stored $403.95 (+3.00%), `capped: true`** | the guard moved one 3% step | [`06788d18…`](https://stellar.expert/explorer/testnet/tx/06788d187a7af2b997528ff9880145c60c0b73c96369094e16509d3da210ec5e) |
| Blend now lends against $403.95: limit $191.88. Priced from the pushed forecast it would be $197.42. Borrower asks $5.88 more | accepted (simulation) | no tx |
| Borrower asks $12.42 more (the pushed-forecast limit) | **refused by Blend, `#1205 InvalidHf`** (simulation) | no tx |
| Sell the same shares back for 502.58 USDC. Forecast → $392.09 | the push cost 10.15 USDC (the 1% fees) | [`8b498afb…`](https://stellar.expert/explorer/testnet/tx/8b498afbfdc732f847ba4444e616559c869b9d810da5564dab222a9d85861c6b) |
| Runner's `refresh_mark` wbTSLA, 14:30:55: average $392.09, stored $392.09 | back in one step | [`a8049e69…`](https://stellar.expert/explorer/testnet/tx/a8049e69aabf213c32108e8868b70c1da1f1aec73529697dc23ab2c9ce564722) |

- The push and the sell are the only weekend-2 trades that are not from the house bots. The forecast was back at $392.09 eleven minutes after the push, long before Sunday's close, so the graded forecast is the bots'.
- A first attempt at 13:57 waited for a guard refresh before buying; the runner skips refreshing a mark that has not moved (heartbeat every 45 min), so it timed out without trading. The script now times the buy after a tick.

### Settlement of weekend 2 (Mon 28 Dec 2026, 14:30 UTC)
The runner settled all three markets on its 14:30:40 tick with `settle` and Pyth's signed update at **Mon 28 Dec, 09:30:00.000 ET** (no `settle_late` needed), signed as `wb-admin`. Horizon: all successful. Open prices: Pyth Network, verified on chain by the Pyth verifier.

| Market | Thu 24 Dec reference | Open, 09:30:00.000 ET | Winning range | `settle` tx |
|---|---|---|---|---|
| #2 TSLA | $393.39 | $389.03 | 4 | `392e7b287fee44c246debefe30eff4cbb8f894f07311b9bc12d5c878bacdc36c` |
| #3 QQQ | $680.77 | $676.17 | 4 | `11cc3f59fdf2360b9bd78c8de0280f995b292f520ce0cabf71ce4d33875863d1` |
| #4 VOO | $680.51 | $677.26 | 5 | `661abfc7e7bd944edd72a99a66e09a2b6fcf7c781f53e4eb9e8e3bf97c5b87d9` |

- Claims by the house bots and the funder's withdrawals followed on the same tick, 14:31:11 to 14:32:06 UTC, three each (one per market, in the order the runner sent them): `wb-alice` `474013b5…`, `052b00f1…`, `55cbec76…`; `wb-bob` `a5c2912e…`, `f6d36787…`, `557c7491…`; `wb-carol` `ab290aee…`, `3a0a07f9…`, `793cd2d5…`; `wb-funder` `5960524d…`, `1ef19e05…`, `618bff2d…`.
- Claims reduce the winning range's shares, so `implied_open` read after them is not the closing forecast. The grade uses the mark history at each market's last trade, as `wb_grader` does.
- A PC fallback was ready (a fresh friendbot account; `settle` is permissionless) and the 09:30 and 09:35 signed updates were saved locally (gitignored). Neither was needed.

## Live weekend 1 (18-21 Dec)
Opened 2026-12-18 22:36 UTC with `npm run open-weekend -- --symbols TSLA,QQQ,VOO` on the official v2 contract `CB63FPWJMWA27CRFL6463L7GLXI6ABTI5LN444VS4RHDU3QOHO35CAGT` (`replay=false`).
- Reference: Pyth-signed regular-session update at Fri 18 Dec, 15:59:59.800 ET, verified on-chain by the Pyth verifier when each market was created.
- Trading closes Sun 20 Dec, 18:00 ET. Settlement uses the signed update at Mon 21 Dec, 09:30:00.000 ET.
- Each market: b = 100, fee 100 bps, funder deposit 460.5170 test USDC. The prior comes from the archived weekends.

| Market | Symbol (feed) | create_market tx |
|---|---|---|
| #2 | TSLA (1435) | `fbc776d56986cc50f0086ac927460f7eacaac5d5ab0af91d3eed8896d067b6bc` |
| #3 | QQQ (1363) | `35cda9fc5dcccb941e4d7007e0a3faf1d1ed6cf656599aca3f3009d6a3f17ef2` |
| #4 | VOO (1472) | `22c74b16fb399839329701d312622cf4d380b7ecd52218a19e6d1efc7ce41ef2` |

All three transactions succeeded on Horizon. `npm run status` shows each market Open with no trades yet. Settled Mon 21 Dec 2026 after 16:14 UTC with `npm run settle`, each market using the Pyth-signed update at exactly 09:30:00.000 ET (regular session, verified on chain). The scheduled settle at 14:33 UTC did not run because the operator session was offline, so the keeper ran manually afterwards. Settlement can happen any time after the open, and the result is the same.

| Market | Winning range | settle tx | funder withdraw tx (460.5170) |
|---|---|---|---|
| #2 TSLA | bucket 7 (+1.5% to +2.5%) | `bf60afd00694e794d20ce96d3a4c0f66881e7f9c533b778692262c76938b33b8` | `4317ed388b4c3b48aa3fe634a287ab83a31f947e6421f85f3571224605f91ffc` |
| #3 QQQ | bucket 5 (−0.5% to +0.5%) | `9425fe45e3cc8680d93b2182ac148ec89fc68c92d55b8e8e1175ecd1166cf23d` | `3502045fb1dc1c57c37775b720c27454ee37484f77841be139c11f4894a938d9` |
| #4 VOO | bucket 5 (−0.5% to +0.5%) | `adbfa757ce0cda84d7640842fbe93cfeecad84df43fd0df5d687420c66e8730f` | `053f081bc3b5f41f39ea38af5ca4ed052f0f89aca9e8c949d6b3ef0f44559322` |

No outside wallets traded this weekend, so there was nothing to claim (`npm run claim` found no positions).

**Caveat.** With no trades, each market's weekend mark (`lastprice`) stayed at the centre of its opening odds, the prior fitted to past weekends. The Scoreboard's "crowd vs Friday close" comparison for this weekend therefore compares the prior with Friday's close, not a crowd forecast. Weekend 2 adds trades from three house bots run by us, `wb-alice`, `wb-bob` and `wb-carol` (listed in `deployments/testnet.json` → `bots`).

## Contract v2 (17 Dec 2026, security-review fixes)
| Item | Value |
|---|---|
| weekend_bell contract (v2) | `CB63FPWJMWA27CRFL6463L7GLXI6ABTI5LN444VS4RHDU3QOHO35CAGT` |
| wasm sha256 | `2a12c48da3047a0edc84ff1ac2d313e63ed4bef42296efb224ec30e891843171` (`contracts/weekend-bell/dist/weekend_bell.wasm`) |
| upload tx | `133d29b8d255bb9ec1792d2bae5f6be8a25b94159b9ba75495aa25bba58922ea` |
| deploy tx | `5153006ebb50a004602cc2a403f0d62de10e1b85b7f91035a137b5acbdc6e767` |
| set_feed TSLA -> 1435 | `21926361e51a7bb7b30a123e6c685e020900f2f6a359123d8c3c1e4c77889aec` |
| set_feed QQQ -> 1363 | `da22231a6e80e0b17bcfe4264c2eb0fdb064acafa7854a527a806ede54cdc76b` |
| set_feed VOO -> 1472 | `2ec96aaad78ce73e2cc3ddcdb0fa508bb3bf0bf81613ba115e691103e04181e7` |
| test USDC (SAC), verifier, accounts | unchanged, see the v1 table below |

### v2 replay: market 0, TSLA weekend of Mon 14 Dec 2026 (`replay=true`, funder `wb-funder` with admin co-auth)
Reference Fri 11 Dec 15:59:59.800 ET -> open Mon 14 Dec 09:30:00.000 ET (winning bucket 7).

| Step | tx |
|---|---|
| create_market (admin + funder auth) | `5bb727649a3b537fc5a45427f902b674e73f32e4cc5e25a0ec8a9205802ecf21` |
| alice buy 7@4 | `ec46890f4a2143b41892f6bbae8e9dad6cc89c4c55196644b9875516de41d74b` |
| bob buy 12@4 | `6b4d0a37177910b99560a34b6ab7105d43576d9627619206548506d0ad4809a2` |
| carol buy 21@3 | `6c56edde8ad083be94304eff10d8b36f19bffd6631de601a106e42e389fc611d` |
| alice buy 20@3 + 8@4 | `f2ef87298b93d7f33d70dd0da703d8ad1baff42f7cc58ec23cb94b5d7846fb08` |
| bob buy 13@6 | `eda5d8bc5a37f5e1a1bd24761af5fd6249e85a8507ad8137c84d6cb3e8183aeb` |
| carol buy 10@3 | `e0932848852175500335900507f83d35f58577cc356bb05857d95fca3720bd39` |
| alice buy 20@7 (demo hindsight trade) | `05732b8720994c0a2bfbf9574eda99744deb02524a3adf73d7a021e3381e4ff6` |
| settle with pre-market 09:29:59.800 message | rejected in simulation: #5 WrongTimestamp |
| **settle** with signed 09:30:00.000 open, winning 7 | `3ce19d67adda8a5c0093fd7c6e64ee5379602033e7ab80421f2d631d3894ab4c` |
| alice claim 20.0000 | `9345ff57ed73718e50b9710197110716e49c99889dad92742dccf0556678d2d6` |
| funder withdraw 456.7086 | `6f402c14b7b909e028a7c453c52b99d5a5789107e87b67ac291d74a2f8beb139` |

### v2 dry run: open-weekend for Fri 11 Dec
- The real schedule passes the live time rules: on the 200 ms grid, close <= open, open - ref <= 4 days.
- The past dates can only be simulated as `replay=true`, with close = now + 10 min.
- The `create_market` simulation passed for TSLA, QQQ and VOO, using references fetched live from Pyth and checked by the real verifier.

### faucet: `wb_faucet` (17 Dec 2026)
Test-USDC faucet for the hosted web app. The recipient signs `drip` with their own wallet, so the web app holds no keys.
- **Payout:** 1,000 USDC per drip, once per address per 24 h.
- **Contract:** `CAKVSSSXMTLII76A5T2Z42AHCG2M5XGHA3UKLFLVXAHXO7EFO4DNQJEM`
- **Admin:** `wb-admin`
- **Token:** `CD4KG7GW5FOMMHOLHCO5XQ7FLAXQ36EPYHQXKS23HG5CTHPOGXLW4LSS`
- **Wasm:** `contracts/faucet/dist/wb_faucet.wasm`, sha256 `0d1c0c61f16d92a85dc01f51be2eed6aa91b86aa5d81e49c1a71e9fba8ff584a`

| Step | tx |
|---|---|
| upload wasm | `9f8e86a8b2cb81457b87df9afad19eb5f21f78e7b8801c66b0be31626c35be1f` |
| deploy (admin = wb-admin) | `7d1b797e4816c539defdc9c76d03a2764517193a0d79a277c0a77bd8e670e9e0` |
| pre-fund: mint 10,000,000 USDC to the faucet | `f5727512173a668d1a9ca5efe3ed75b4b2318a30c378886a8a6e787c9c954f48` |
| fresh account `wb-ftest` (`GA2YL5XX6ENF3GRWC3TYQ2UBP5SH4DTTHE7SLDN5HYUWVX4GK356CWIY`) USDC trustline | `6d7b0d9bbfc52e7ed9ff914550bf6ab6590af6529f6f547d5d9b188f440d10d7` |
| `drip` to wb-ftest, 1,000 USDC received | `39535c64ed31ee70a7590a93c21529edff78dadff46a74734406404eab47c201` |
| second `drip` straight away | rejected: #2 TooSoon |

The faucet's balance afterwards was 9,999,000 USDC. `next_drip(wb-ftest)` = 1797633359, which is 24 h after the drip.

## Superseded: static judge sandbox (synthetic oracle, 18 Dec 2026)
Replaced on 21 Dec by the rolling sandbox above. Kept for history.

**SYNTHETIC ORACLE: not Pyth data.**
- Fake round prices are signed by a sandbox test key, which is kept outside the repo, and checked by a mock verifier.
- The sandbox runs its own `weekend_bell`, built from the same committed v2 wasm.
- It uses the official test USDC and faucet.
- Config is in `deployments/sandbox.json` and `web/public/deployments.sandbox.json`.

| Item | Value / tx |
|---|---|
| weekend_bell (sandbox) | `CD25AXV332BTH76O6CRBCST5TJNMB74F2S7WGAQPUCOHBO7BVYZMXU5B` |
| mock verifier | `CDSAKIXTB56DN6THDFFKWLKKMG7KWEWTB7EDTMI6HBXGFVKO3WX6K4D4` (wasm sha256 `857207a5…`) |
| set_feed SYNTH_A -> 990101 | `1fc43092f2da723fcd24ee59b8169aea65817ade156f996f94d9f35e6337545a` |
| set_feed SYNTH_B -> 990102 | `dbe5a63340fcf4a8204573a6256415b24b3a365489b9cff9de4a090cef5ad848` |
| set_feed SYNTH_C -> 990103 | `aa79edc5003c63dba5a233823877d47638492e9f1e5abd9abcbc766e23ebd993` |
| market 0 SYNTH_A (ref $100.00), replay=true | `e6fafacca28e1f6fab50b8c5609844d90b4a98168357bce7106eeeef8863707a` |
| market 1 SYNTH_B (ref $200.00), replay=true | `da44b131e2364aed6adf558ddd74c61dc2afb6f0a23c038c6ffe8eee444d417c` |
| market 2 SYNTH_C (ref $50.00), replay=true | `c65d41803da13a5951e808049bdb494dd0ef6f609fb2f79e1ad43e12c1b37b39` |

- Trading is open until about 15 Jan 2027 23:13 UTC, with 9 seed trades by our house bots.
- These markets are wound down by `sandbox:cycle --contract <C>` (settle + withdraw).
- The outcomes stay private until then, in `~/.wbsecrets/sandbox-plan.json`.

## Maintenance (18 Dec 2026)
| Action | tx |
|---|---|
| withdraw_funder, official market 1 (QQQ replay), 440.3569 USDC | `ba5692137cea0f6926d16fb54f79f9aeded21407fac1c157edfa3cb82b0062d6` |
| extend-ttl weekend_bell official (instance + code), 59.8 d -> 180 d | `561c2dadc9e2d90df9ec53e76d1718b0f4136f02a2711d0240e61c2774af27af` |
| extend-ttl weekend_bell sandbox (instance), 60 d -> 180 d | `78eeb389445e69bc4d63916d981fc0ebb4f182bbc9fd240bf17b7408ec2619e9` |
| extend-ttl USDC SAC (instance), 6.8 d -> 180 d | `50f1a90ab365e6d33bb3994f0ec5862446d7bc015473e2c5d2a02716ae41eb6d` |
| extend-ttl faucet (instance + code), 60 d -> 180 d | `c25ba000a85ae4d4f2bc2e59dd8bf3895f8c0bab39010cea13b7156d16c3b6ff` |
| extend-ttl mock verifier (instance + code), 60 d -> 180 d | `fc0c06658cc3aedf06c23ccc4c5a9051981974f3fdd9eb27c614a204cb6673d9` |
| extend-ttl Pyth Lazer verifier (instance + code), 6.0 d -> 180 d | `b5b378a360b29221acaaa87727ae131a611e7766bb614500550f9fa6c73f7721` |
| extend-ttl USDC balance entries (official contract, sandbox contract, faucet) | `46be518966620d50a4d2fb16fe14116a4248e949ed68597e86e4348865304067` |

## Superseded: contract v1 (17 Dec 2026)
v1 contract `CBC6DCBAFZUTG22AARCABYXBSJ6KBS6RW52J55BHM2DVHLT43BS4XKCF` (wasm `66d198d1...da5a`) was replaced by v2 after the security review.
The record below is kept for history.

### v1 deployment
| Item | Value |
|---|---|
| weekend_bell contract | `CBC6DCBAFZUTG22AARCABYXBSJ6KBS6RW52J55BHM2DVHLT43BS4XKCF` |
| wasm hash | `66d198d14b49db29d06165f6e8d3eefca39d647907abda56a8dcab046596da5a` |
| upload tx | `c10bf8fe098b083518f0d648e450d2f3e667daefd0dfa28fa773a6b4ba78be97` |
| deploy tx | `b89e635f6da15f63ff29fff24668ae83f94ff6c9ea1fb4fd609200413fc1cc2a` |
| test USDC (SAC) | `CD4KG7GW5FOMMHOLHCO5XQ7FLAXQ36EPYHQXKS23HG5CTHPOGXLW4LSS` (classic `USDC`, issuer = admin) |
| SAC deploy tx | `31f146adf0b41ec403b337b71b84e4632749721c0c3079ce8a086b4b2ba6b345` |
| Pyth Lazer verifier | `CAYFT5JE3UQTKT4Q6ZOZK4FXVYVT6RE3MFC7STA4UB6WAEGBT65MRU52` |
| admin (wb-admin) | `GBM42LKQIZN2TOWOM2C4FBU62GKDJAWIKMLOYQ6HVVMPUNUED6HYXFBU` |
| funder (wb-funder) | `GBUCEY7DNA6JPX2DAPU44WB525UOERM2DE4C5FQ4QE3NOMZVYSPFOXJD` |
| house bots (ours) | alice `GCJZ2KROHXB6OVC6IYYJYD3RSAOKWVJ5M4GDPQYJPZUOFQSXAMSFMD2O`, bob `GDNZXHDL3UNQJNRRCEUTFP3OEK64PO3ZGFQGN5L7W5OYNZONPSPCAG7C`, carol `GB5IM6NCZQQPPJUNNAJ4PAJH6DCZKFHENAVPTLYTV7LAUYNAK5LX6QG5` |

Funding: funder 100,000 USDC (`bc019e3710420c2190d952ed4a855266ba184eef1dc4c385b0ee8ce6ccf0a709`), bots 10,000 each
(`c898d76c…`, `3cabb269…`, `c0adfd63…`), faucet test to alice 1,000 (`6f649b0667440c909ab691090f88afee38f5985cabfa1c2085ce20f2dd3e7d5e`).

### v1 replay: market 0, TSLA weekend of Mon 14 Dec 2026 (`npm run replay -- TSLA_2026-12-14 --minutes 3`)
Reference: Fri 11 Dec 15:59:59.800 ET. Open: Mon 14 Dec 09:30:00.000 ET (winning bucket 7, +1.5%..+2.5%).
Both are real Pyth Pro signed messages, checked on chain by the real Pyth verifier.

| Step | tx |
|---|---|
| create_market (b = 100 USDC, fee 100 bps, deposit 460.517) | `8de269f5ecb239cf3583927c7ac662ca3a12e29dce23a47247631a9b5a1bc76a` |
| alice buy 24@5 + 9@6 (6.0049) | `f993dae65a97b9a6fa8f5a54bdf401cb611cdc3c3a3556789ec2d24580433e15` |
| bob buy 24@7 + 9@8 (3.8397) | `b21bca883f0f1e617e44c89032287661af5c7f63600a4da177ec975fc1697b2d` |
| carol buy 26@6 + 5@7 (5.2262) | `c05a8640f035be30da1653b4d7e6998bca8624021068731324064b53b1db48e0` |
| alice sell 12@5 (2.1250) | `19f435423f5b8c4c3698a6048e21e465f4df0aefcf94a59b074a34e576870afe` |
| bob buy 26@7 + 10@8 (5.0257) | `550853bf63d3bd15541918740dad9cf12efacc22251e3028228bcbd10a64df16` |
| carol sell 13@6 (2.2701) | `aac8b8bbabb716e3c25fd7facf5ae61186c9909e9e16b37352d03f4b7abd02ab` |
| alice buy 20@7, demo hindsight trade to exercise claim (3.8476) | `a22529d070c565cda2fa8b0ac71fcdb9d10e936b6c1487816f953d949ac0219c` |
| settle with pre-market 09:29:59.800 message | rejected in simulation: #5 WrongTimestamp |
| **settle** with the signed 09:30:00.000 open, winning bucket 7 | `ad8e33cfd52fb436d9e79eb08790e4c66dc80920f4bf856ba3b1881c8bab7ce9` |
| alice claim 20.0000 | `636e6b19600d0d8775147aabfab9077574f3d9ad3df666a68f3d852becee4c24` |
| bob claim 50.0000 | `d428ddc5034f6588a575013512f5ce80bea4fcac02a7c6d847a6fbc84dd21dac` |
| carol claim 5.0000 | `10feae803a669dd68e3492d96d5e89f93ebd300f6df2328e0cfddc2c7d007d43` |
| funder withdraw 405.0658 | `7049c85623a45bf9f8105be3659b51d9335fa86c1bd8a5943c03e0bbd525a083` |

### v1 dry run: open-weekend for Fri 11 Dec (`npm run open-weekend -- --symbols TSLA,QQQ,VOO --ref-ts 2026-12-11 --dry-run`)
The references for TSLA, QQQ and VOO at 15:59:59.800 ET were fetched live from Pyth.
All three were regular-session, so the keeper did not need to step back. The `create_market` simulation passed for each symbol with the real verifier.

## web client e2e (2026-12-17 22:42 UTC, contract v2, faucet contract drip)
`cd web && npm run e2e`: the web app's StellarClient with a throwaway Keypair signer, contract `CB63FPWJMWA27CRFL6463L7GLXI6ABTI5LN444VS4RHDU3QOHO35CAGT`, market 1 (QQQ_2026-12-14), wallet `GDOYEW7LUU2RWDOID5H547U3VKDNC462L7ZSHWYSA5JP3HC7VVFDWAXJ`.
All balance and position assertions passed. Winning bucket 5; net result for the test wallet 20.1601415 USDC (hindsight drawing, test only).

| Step | tx |
|---|---|
| changeTrust USDC | `7b9c034e709f43d88b0f72f3f1a5165f64b7f5878b7f27c45e2f3cbcb27ec7c2` |
| faucet drip | `57f6c2a17fa90f3e192210007423241e15ce1b1eeff58b01abb2b7237242cd20` |
| keeper create_market #1 | `3c05a5a4b0a20305fe27455e77a2d652ef1d3aa9f3d3926300216b171d22dbf7` |
| buy (drawing) quote 19.5729364 | `5db2c792dc2d0e9f8db37589582c241cb7cee863828cb00565eba27422313452` |
| sell half of bucket 5 quote 10.5251590 | `d860c23113bc961822cfa60b3edbec8ddb7c35ecdc4360a61faf96c47405d070` |
| settle #1 with signed 09:30:00.000 open | `89230b971fbaede92b8c9721676802737271d956f5cd0897d5fd8db0d5c53eb7` |
| claim 29.2079189 | `e3f2abdc88c609873f5427a1468a9bc56b0baf7d7e04c6db2058d288a8a29f61` |
