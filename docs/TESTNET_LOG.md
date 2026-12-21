# Testnet log

Explorer: `https://stellar.expert/explorer/testnet/tx/<hash>`. All on Stellar **testnet**.

## Current deployment: contract v2 (17 Dec 2026, security-review fixes)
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

## Shared judge sandbox (synthetic oracle, 18 Dec 2026)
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

- Trading is open until about 15 Jan 2027 23:13 UTC, with 9 seed bot trades.
- After the close, settle with `npm run sandbox:settle`.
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
| bots | alice `GCJZ2KROHXB6OVC6IYYJYD3RSAOKWVJ5M4GDPQYJPZUOFQSXAMSFMD2O`, bob `GDNZXHDL3UNQJNRRCEUTFP3OEK64PO3ZGFQGN5L7W5OYNZONPSPCAG7C`, carol `GB5IM6NCZQQPPJUNNAJ4PAJH6DCZKFHENAVPTLYTV7LAUYNAK5LX6QG5` |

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
