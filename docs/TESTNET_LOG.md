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
Reference Fri 11 Dec 15:59:59.800 ET $349.15 -> open Mon 14 Dec 09:30:00.000 ET $357.25 (+232 bps, bucket 7).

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
Reference: Fri 11 Dec 15:59:59.800 ET, $349.15. Open: Mon 14 Dec 09:30:00.000 ET, $357.25 (gap +232 bps -> bucket 7, +1.5%..+2.5%).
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
The references for TSLA ($349.15), QQQ ($640.55) and VOO ($648.45) at 15:59:59.800 ET were fetched live from Pyth.
All three were regular-session, so the keeper did not need to step back. The `create_market` simulation passed for each symbol with the real verifier.
