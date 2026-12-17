# Testnet smoke test (17 Dec 2026)

This ran on testnet against the **real Pyth Lazer verifier** `CAYFT5JE3UQTKT4Q6ZOZK4FXVYVT6RE3MFC7STA4UB6WAEGBT65MRU52`. It replayed the TSLA weekend from fixture `TSLA_2026-01-05.json`: reference Fri 2 Jan 15:59:59.800 ET, open Mon 5 Jan 09:30:00.000 ET.

| Item | Value |
|---|---|
| Contract | `CBPWY3YTLJPINSCV3ZS2RMY2BB64Y2IUYTDJIMGP5AIUTFS5B6Q4K4HS` |
| Token (SAC, classic `WBT:GC2I…SDBY6`) | `CAEME63KS2KHVZGDEBW2372WHEUPNRRBFOSBQY5SUAEPVUULNVLFB3TH` |
| Funder / admin / issuer | `wb-ctest` = `GC2IBEVSAFOJMDAD6AE7Q2BCQ4YGYUXW55FSIPTAJOPJX6QT24ASDBY6` |
| Trader | `wb-ctest2` = `GBMTEM2ABLWRXGJHEN6OF554XLRP4YHR7VXG6LU53GMRLAO2TQZETLR2` |

## Steps

| Step | Tx hash | Result | CPU instructions (declared) |
|---|---|---|---|
| deploy contract | `2f62f0c618da41f5831cecbfa756184f3e815b54ac7c39456e0395dfcc240d32` | ok | |
| mint 10,000 WBT to trader | `3284461bc159644f341e92481e4b7e91eefb1baed315ee14e83181c6c74dfd36` | ok | |
| create_market (real reference payload, b = 100, fee 100 bps) | `690bd3cf42029ff58b875593491deb39c787534c067cd7d34e8d1bebe78f55e7` | id 0, deposit 460.5170187 | 4,578,743 |
| buy 50 shares of bucket 7 | `2994af91e82a18001096ceee55b3249a61c988a507f15a968900193c7a438f9f` | paid 6.3483273 | 5,330,872 |
| buy 20 shares of bucket 2 | `12af1459806f5aaf51beefba2f5386f20e83d7bcca731ee42d6162a8e828226f` | paid 1.2521702 | 5,249,315 |
| sell 10 shares of bucket 2 | `f87170a1f3dc6242255e71bbc0c78caf4f3d32541ea074d8f0aa9f1e1c97aec9` | got 0.6424482 | 5,233,445 |
| settle (real open payload) | `19cc92e0a1f5b943a4e6d305e093fee38f26c824c59f89a607c453e3d0be71c5` | open 447.94, gap 224 bps, **winning bucket 7** | 4,056,096 |
| claim | `58fa5b37f1e4bfa6c0f37f5bc0d3da58145cac24d89d6a29b04ccce7b8c527d9` | 50.0000000 paid | 1,202,699 |
| withdraw_funder | `c4cd667ea78b2a4a01bbd694d50ad18edf1cbf44f58e1b13f2248ec954bba69a` | 417.4750680 | 1,068,726 |

- After the withdrawal the contract's token balance was **0**.
- Instruction counts are the `sorobanData.resources.instructions` declared by simulation.

## Rejection checks
Each of these was simulated against the real verifier and none was submitted:
- **Settle before `close_ts`:** `Error(Contract, #11)` TooEarly.
- **Pre-market message (09:29:59.800):** `#5` WrongTimestamp.
- **Reference message used as the open:** `#5` WrongTimestamp.
- **Open message with one payload byte flipped:** `#4` BadPayload. The verifier rejected the signature.

## Note on the Wasm
The smoke contract ran a build from just before `cargo fmt` and the clippy auto-fixes, which were cosmetic. That build was 33,511 bytes. The final artifact is 33,508 bytes, hash `66d198d14b49db29d06165f6e8d3eefca39d647907abda56a8dcab046596da5a`, and it behaves the same: all 29 tests pass on it.

---

# v2 smoke test (17 Dec 2026)

- **Wasm:** `dist/weekend_bell.wasm`, sha256 `2a12c48da3047a0edc84ff1ac2d313e63ed4bef42296efb224ec30e891843171`.
- **Verifier:** the real Pyth verifier.
- **Token:** the same WBT test token as in v1.

| Item | Value |
|---|---|
| Contract (v2, throwaway, admin = `wb-ctest`) | `CDWQQU2LFW24LFMS4QHJYZFBPN2PRATCR32TUIG236GUKSRXBPSYR37Z` |

## Steps

| Step | Tx hash | Result | CPU instructions (declared) |
|---|---|---|---|
| set_feed TSLA→1435 | `e812f41643d0bd483a17f9d8c30b98eef52cdfd1932e2f13d0547fce559e789d` | ok | |
| create_market (replay = true, real reference) | `8980a13b8b2707bcaff359e000b30916bf277f51080fca24ff909ff4f3ea7e78` | id 0 | 4,642,280 |
| buy 50 shares of bucket 7 | `3868b1cf3b58d943d9e4bb90357ee8fa250c0b190b7d2fddfd32b92df0239b08` | paid 6.3483273 | 5,350,013 |
| settle (real open) | `06427cad09a61fb848d3786fedb93ac0cd41eceb8bddf9f228e0e1ddbd25a633` | winning bucket 7 | 4,138,926 |
| claim | `a7ce55c3e0f04725476ed2068ad4eeb3f548abd3c2e09e98d6ea3938fbd3faac` | 50.0000000 | 1,256,038 |
| withdraw_funder | `0b9af5608859ba5e5b1c7d478d73be627dd0f024de947e90f0992d2c09323bc8` | 416.8653460 | 1,126,032 |

## Rejection checks
- `lastprice({"Other":"TSLA"})` returned `null` for the replay market, as intended.
- Creating a non-replay market whose open is in the past gives `#13` BadParams.
- An unregistered symbol (QQQ) gives `#17` UnknownSymbol.
- `create_market` sent by `wb-ctest2`, which is not the admin, is refused for a missing admin signature.
- **Caveat:** a simulation-only call does not enforce auth, so the stray market id 1 seen in simulation was never created. `market_count` = 1.
