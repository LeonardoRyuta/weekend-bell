# Security and trust

Weekend Bell runs on Stellar **testnet** with test money only. None of it has had a third-party audit. This page says who holds which key, what each key can do, and what nobody can change.

## Reporting a problem

Open a GitHub issue. If you would rather not post details in public, open an issue asking for a private contact and leave the details out. There is no bug bounty, because nothing here holds real value.

## Keys

| Key | Holder | Used for |
|---|---|---|
| `wb-admin` (`GBM42LKQ…XFBU`) | GitHub Actions secret `WB_SECRET_ADMIN` | Admin of `weekend_bell` v3 and v2; issuer of the test USDC |
| `wb-funder` (`GBUCEY7D…OXJD`) | `WB_SECRET_FUNDER` | Funds each live market's depth and withdraws what is left |
| `wb-guard` (`GCEQT5TS…F5Z`) | `WB_SECRET_GUARD` | Admin of Weekend Guard (v1); submits the permissionless price refreshes for both guards |
| `wb-g2-admin` (`GBDS34UQEUOD6HUOQZ2UM77SF72DMFMQXJA6GTVFIX35IKGOW7M6YL7K`) | A Stellar CLI identity on the maintainer's machine, **not** in GitHub Actions | Admin of **Weekend Guard v2**, the oracle of our Blend testnet pool. Used only to configure and upgrade Guard v2 |
| `wb-sbx-admin` (`GCWD4BON…2NQ`) | `WB_SECRET_SBX_ADMIN` | Admin and funder of the practice contract |
| Practice price signer | `WB_SANDBOX_SIGNER_KEY` | Signs practice prices; the mock verifier trusts only this key |
| `wb-alice`, `wb-bob`, `wb-carol` | `WB_SECRET_ALICE`, `_BOB`, `_CAROL` | Our house bots for the weekend markets (labelled in `deployments/testnet.json`); their trades are ours, not users' |
| Pyth Pro API key | `PYTH_API_KEY` | Fetches signed Pyth messages. It cannot sign anything; Pyth signs |

All of these are **testnet keys**, stored as GitHub Actions secrets, except `wb-g2-admin`, which is kept offline on one machine. None is in the repo, and CI never prints them. The full public addresses are in `deployments/*.json`, `contracts/weekend-guard/deployment.testnet.json` and `deployment.v2.testnet.json`.

## Admin powers

| Contract | Admin function | What it can do | Event | Limits |
|---|---|---|---|---|
| `weekend_bell` v3 (live) | `set_verifier` | Swaps the signature verifier for **every market, open ones included**. A permissive verifier would let the admin settle at any price. **This is the main trust point.** | `VerifierSet` (old, new) | Meant for a Pyth verifier upgrade. Roadmap: copy the verifier into each market at creation, or add a 72 h timelock |
| | `set_feed` | Registers which Pyth feed id a symbol uses | `FeedSet` | Applies to new markets only; each market stores its feed id when it is created |
| | `map_asset` | Maps a token address to a symbol for SEP-40 reads by token. Remapping overwrites, so it could point a lender's token at another symbol's price | `AssetMapped` | The symbol must have a registered feed |
| | `create_market` | Opens markets (the funder signs too) | `Created` | The reference price must be a verified Pyth message at the exact timestamp; times and depth are range-checked |
| | (none) | **Cannot** move traders' money. Payouts go only to traders (`claim`, `refund`) and to the funder (`withdraw_funder`, only what is not owed to traders) | | |
| | (none) | **Cannot** upgrade the code. `weekend_bell` has no upgrade function | | Immutable by design |
| Practice contract | same as v3 | Same code as v3, but its verifier is our mock verifier, which trusts our test signer. **In practice, we are the oracle.** | | Labelled as practice everywhere |
| Weekend Guard (deployed, `CBHKP3SA…VHRBT`) | `upgrade` | Replaces the guard's code | **none** | Upgradeable because it is a demo integration |
| | `set_verifier`, `set_mark_oracle` | Points the guard at another Pyth verifier or another forecast source | **none** | Roadmap: emit events, add a timelock |
| | `set_config`, `set_asset`, `remove_asset` | Changes the step cap, band and windows, and which tokens it prices | `ConfigSet`, `AssetSet`, `AssetRemoved` | `set_config` validates the values |
| | `set_admin` | Hands over the admin role | none | The new admin must sign too |
| Weekend Guard v2 (`CCIMYFD6…JXQV5`, admin `wb-g2-admin`, a new instance and the oracle of our [Blend testnet pool](../contracts/weekend-guard/BLEND.md); the guard above is untouched) | the guard's functions above, plus `set_mode`, `set_closures`, `set_fixed_price` and (v2.1, since 23 Dec) `set_mark_twap` | Switches between refusing (`Strict`) and serving the last good price with its true timestamp (`Hold`); sets market-closure dates such as holidays; gives a token a fixed price (for test USDC at $1); sets the averaging period of the weekend mark (60 to 3,600 s, default 300). **A fixed price overrides the oracle for that token** | `ModeSet`, `ClosuresSet`, `FixedSet`, `MarkTwapSet`; since v2.1 also `AdminSet`, `VerifierSet`, `MarkOracleSet`, `Upgraded` (v1 still has none on these) | Fixed prices are meant for the stablecoin leg only (testnet: test USDC at $1). The Blend pool has its own admin (a different testnet key) under Blend's own code and rules; ids and keys in [`deployment.v2.testnet.json`](../contracts/weekend-guard/deployment.v2.testnet.json) |
| Demo lender | (none) | No admin. The oracle, tokens and LTV are fixed when it is deployed (LTV capped at 90%) | | Immutable |
| Test-USDC faucet | `set_amount`, `withdraw` | Changes the drip size; takes the faucet's own test USDC | `AmountSet`, `Withdrawn` | Holds only worthless test USDC |
| Mock verifier | (none) | Trusts one signer key, fixed when it is deployed | | Used by practice and the synthetic demo only |

### What the Guard v2 admin could do to the Blend pool

The Guard v2 admin is the pool's price. With one key and no delay it could:
- call `remove_asset(wbTSLA)` then `set_fixed_price(wbTSLA, any price)`, and borrow the pool's test USDC up to its utilization cap against 1 wbTSLA;
- or `set_mark_oracle` to its own contract, or `set_verifier` to a permissive verifier, and serve any price;
- or widen `set_config` to a 50% step and a 50% band (the most `set_config` accepts);
- or `upgrade` the code.

Since the v2.1 upgrade on 23 Dec ([tx](https://stellar.expert/explorer/testnet/tx/688cbdf29845cc32a944ff79d65aef1537140369414ef0a4d55a1ee20ce7ce28)), Guard v2 emits an event on each of these admin changes: `AdminSet`, `VerifierSet`, `MarkOracleSet` and `Upgraded` (and `MarkTwapSet` for the new `set_mark_twap`), so a change is visible on chain the moment it lands. There is still no delay: an event tells depositors after the fact. Guard v1 (`CBHKP3SA…`) still emits none on these calls. On testnet this drains only worthless test USDC. Before any real use, these calls need a timelock with events, so a pool's depositors can leave before a change lands ([RISK.md](RISK.md)).

**Anyone can call:** `settle`, `settle_late` (each accepts only the one valid signed message), `void_market` (72 h after a missed settle, with refunds at frozen odds), `withdraw_funder` (funds go only to the funder), and the guard's `refresh` and `refresh_mark`.

**Test assets:** our accounts issue the test USDC and the test stocks (wbTSLA, wbQQQ, wbVOO), so they can mint more. They are worth nothing.

## What has been checked

- An internal review of `weekend_bell` with fixes and regression tests: [REVIEW_CONTRACT.md](REVIEW_CONTRACT.md). It is not a third-party audit.
- Automated checks of all contracts (property-based tests, fuzzing, `cargo audit`, clippy pedantic, Scout), with each finding triaged: [AUDIT.md](AUDIT.md). No bug found. Also not a third-party audit.
- The on-chain code matches the prebuilt Wasm in each `dist/` (sha256); CI and the demo check those hashes.
- The OpenZeppelin smart-account contracts, smart-account-kit and the Channels fee service are used as published on testnet, and we have not audited them. The Quick trades session key caps the amount at 100 test dollars, but not the recipient.

## Known limits

- One admin key per contract, with no timelock and no multisig.
- `price(asset, ts)` keeps only the last 32 forecast points, so many tiny trades can push older points out. `lastprice` is unaffected ([INTEGRATE.md](INTEGRATE.md)).
- **Flash push (fixed in Guard v2.1).** `refresh_mark` is permissionless. One transaction can buy, call `refresh_mark` and sell, so the market ends where it started and the push costs only the 1% fee each way: about $3.34 for a 3% move at b = 300. Guard v1 and v2 stored such a push, one 3% step at a time. Since 23 Dec the live Guard v2 runs v2.1 ([upgrade tx](https://stellar.expert/explorer/testnet/tx/688cbdf29845cc32a944ff79d65aef1537140369414ef0a4d55a1ee20ce7ce28)): `refresh_mark` stores the forecast's 5-minute time-weighted average, and a trade in the same transaction has zero weight. On testnet, [one attacker transaction](https://stellar.expert/explorer/testnet/tx/75016f52687be074703e916a828378c96159fdd731e019cb333d1a937a4514df) bought (forecast $100 → $106 mid-transaction), called `refresh_mark` on a Guard v2 and a Guard v2.1 and sold back: v2 stored $103.00, v2.1 $100.00, and the attacker paid 11.68 USDC in fees (`npm run demo:attack:atomic`). What v2.1 does not stop:
  - a push **held** in the open still counts for the time it is held: at most one 3% step per 5 minutes, inside ±10%, and anyone can trade against it meanwhile;
  - after trading closes on Sunday evening the forecast is frozen, so a push placed before the close must be held to settlement;
  - flooding more than 31 trades into one 5-minute period makes `refresh_mark` fail (`MarkUnavailable`). That freezes the guard on its last good price, but cannot move it;
  - the live **Guard v1** (`CBHKP3SA…`, admin key in GitHub Actions) still reads the forecast at call time. Lenders should use Guard v2.1 (`CCIMYFD6…`).
- **The forecast cannot leave about ±7% of Friday's close** on live markets (the outer ranges' midpoints), so the guard's ±10% band never binds there. Only the attack demo, which uses wider ranges, reaches it.
- Today's guard returns no price on weeknights and holidays. That is safe for the demo lender, which pauses, but a Blend pool would revert. Guard v2 fixes this; see the README.

## Before any mainnet use

A timelock or 2-of-N admin on `set_verifier` and the guard's `upgrade`, events on every guard setter (v2.1 has them; v1 does not), an independent audit, a paid Pyth Pro plan, and a legal review.
