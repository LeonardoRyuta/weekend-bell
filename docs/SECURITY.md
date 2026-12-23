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
| Weekend Guard v2 (`CCIMYFD6…JXQV5`, admin `wb-g2-admin`, a new instance and the oracle of our [Blend testnet pool](../contracts/weekend-guard/BLEND.md); the guard above is untouched) | the guard's functions above, plus `set_mode`, `set_closures`, `set_fixed_price` | Switches between refusing (`Strict`) and serving the last good price with its true timestamp (`Hold`); sets market-closure dates such as holidays; gives a token a fixed price (for test USDC at $1). **A fixed price overrides the oracle for that token** | `ModeSet`, `ClosuresSet`, `FixedSet` | Fixed prices are meant for the stablecoin leg only (testnet: test USDC at $1). The Blend pool has its own admin (a different testnet key) under Blend's own code and rules; ids and keys in [`deployment.v2.testnet.json`](../contracts/weekend-guard/deployment.v2.testnet.json) |
| Demo lender | (none) | No admin. The oracle, tokens and LTV are fixed when it is deployed (LTV capped at 90%) | | Immutable |
| Test-USDC faucet | `set_amount`, `withdraw` | Changes the drip size; takes the faucet's own test USDC | `AmountSet`, `Withdrawn` | Holds only worthless test USDC |
| Mock verifier | (none) | Trusts one signer key, fixed when it is deployed | | Used by practice and the synthetic demo only |

### What the Guard v2 admin could do to the Blend pool

The Guard v2 admin is the pool's price. With one key and no delay it could:
- call `remove_asset(wbTSLA)` then `set_fixed_price(wbTSLA, any price)`, and borrow the pool's test USDC up to its utilization cap against 1 wbTSLA;
- or `set_mark_oracle` to its own contract, or `set_verifier` to a permissive verifier, and serve any price;
- or widen `set_config` to a 50% step and a 50% band (the most `set_config` accepts);
- or `upgrade` the code.

`set_verifier`, `set_mark_oracle` and `upgrade` emit no event today. <!-- TODO-GUARDFIX: if the Guard v2 upgrade adds events, say which ones here and link the upgrade tx. --> On testnet this drains only worthless test USDC. Before any real use, these calls need a timelock with events, so a pool's depositors can leave before a change lands ([RISK.md](RISK.md)).

**Anyone can call:** `settle`, `settle_late` (each accepts only the one valid signed message), `void_market` (72 h after a missed settle, with refunds at frozen odds), `withdraw_funder` (funds go only to the funder), and the guard's `refresh` and `refresh_mark`.

**Test assets:** our accounts issue the test USDC and the test stocks (wbTSLA, wbQQQ, wbVOO), so they can mint more. They are worth nothing.

## What has been checked

- An internal review of `weekend_bell` with fixes and regression tests: [REVIEW_CONTRACT.md](REVIEW_CONTRACT.md). It is not a third-party audit.
- The on-chain code matches the prebuilt Wasm in each `dist/` (sha256); CI and the demo check those hashes.
- The OpenZeppelin smart-account contracts, smart-account-kit and the Channels fee service are used as published on testnet, and we have not audited them. The Quick trades session key caps the amount at 100 test dollars, but not the recipient.

## Known limits

- One admin key per contract, with no timelock and no multisig.
- `price(asset, ts)` keeps only the last 32 forecast points, so many tiny trades can push older points out. `lastprice` is unaffected ([INTEGRATE.md](INTEGRATE.md)).
- **Flash push.** `refresh_mark` is permissionless. One transaction can buy, call `refresh_mark` and sell, so the market ends where it started and the push costs only the 1% fee each way: about $3.34 for a 3% move at b = 300. The guard still moves at most 3% per 5 minutes and never past ±10% of Friday's close. <!-- TODO-GUARDFIX: if the upgrade lands, add: "Since <date>, Guard v2 reads the forecast as it stood 5 minutes earlier, so a push must stay on the market, where anyone can trade against it ([upgrade tx](…))." If it does not land, add: "Guard v2 still reads the current forecast; see RISK.md for the cost of repeated flash pushes." -->
- **The forecast cannot leave about ±7% of Friday's close** on live markets (the outer ranges' midpoints), so the guard's ±10% band never binds there. Only the attack demo, which uses wider ranges, reaches it.
- Today's guard returns no price on weeknights and holidays. That is safe for the demo lender, which pauses, but a Blend pool would revert. Guard v2 fixes this; see the README.

## Before any mainnet use

A timelock or 2-of-N admin on `set_verifier` and the guard's `upgrade`, events on every guard setter, an independent audit, a paid Pyth Pro plan, and a legal review.
