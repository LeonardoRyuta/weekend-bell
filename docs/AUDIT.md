# Automated checks of the contracts

What we ran against `contracts/` on 24 Dec 2026, what each tool found, and what we did about it.

**Scope, honestly:** these are automated tools plus our own review. It is **not a third-party audit**. Nothing here holds real value (Stellar testnet only). The earlier manual review is [REVIEW_CONTRACT.md](REVIEW_CONTRACT.md); keys and admin powers are in [SECURITY.md](SECURITY.md).

**The deployed code did not change.** Everything added here is test code (`#[cfg(test)]` modules), a dev-dependency (`proptest`) and a separate fuzz crate outside the contracts workspace. After the changes we rebuilt every contract with `stellar contract build --optimize` (Stellar CLI 30.0.1) into a temporary folder and compared sha256 with the committed `dist/*.wasm.sha256`: all eight match. The same build before any change matched too (table at the end).

## Summary

| Tool | What it checks | Result |
|---|---|---|
| Property tests (`proptest` 1.6.0) | 16 invariants of the LMSR maths, whole markets, the guard rules and whole guarded weekends | All pass in CI (fixed seed). Long run with a new seed: about 7.2 million cases with a new seed, all pass |
| Mutation check of the property tests | Do the tests notice when the code is wrong? 15 hand-made bugs | 13 caught; the 2 not caught do not make the code unsafe (see below) |
| Fuzzing (`cargo-fuzz` 0.13.2, libFuzzer) | 3 targets: LMSR maths, both Pyth payload parsers (differential), guard rules | 71 million runs in 3 × 40 minutes, no crash or failed check |
| CoinFabrik Scout (`cargo-scout-audit`) | Soroban-specific lints | **Not run**: we could not get it to build on this machine (below) |
| `cargo audit` 0.23.0 (RustSec, 1,691 advisories) | Known vulnerable crates in `contracts/Cargo.lock` | 2 vulnerabilities, 2 unmaintained warnings, **none in the Wasm** (test-only dependencies of the Soroban host) |
| `cargo clippy -W clippy::pedantic` (clippy 0.1.100) | Style and cast lints beyond CI's `-D warnings` | 375 in contract source, 113 in tests; no bug. Each cast reviewed (below) |

No tool found a bug in the contracts.

## Property tests

Run with the other contract tests: `cd contracts && cargo test --lib` (CI's contract job runs exactly this). The seed is fixed so CI is reproducible; a different seed or more cases come from environment variables:

```sh
cd contracts
cargo test --lib proptests                                         # CI: the counts below
WB_PROP_CASES=100000 WB_PROP_SEED=7 cargo test --release --lib proptests -- --nocapture
```

The long run (24 Dec) used seed `20261224`, not CI's: the maths properties at 100,000 cases each (release build), the guard rules at 1,000,000 each, and the whole-contract properties at 200 to 1,000 cases each (debug build). In CI the 16 properties add about 85 s to `cargo test --lib` (measured locally: whole suite 101 s).

On failure, a test prints the shrunk (smallest) input that breaks it. Code: [`weekend-bell/src/test/proptests.rs`](../contracts/weekend-bell/src/test/proptests.rs), [`weekend-guard/src/test/proptests.rs`](../contracts/weekend-guard/src/test/proptests.rs).

### Weekend Bell (LMSR market)

Maths cases draw a market with 2 to 16 buckets, a random prior (each at least 1 bps, summing to 100%), `b` across the whole allowed range (1 to 10^8 tokens) and random share vectors up to 8·b per bucket.

| Invariant | CI cases | Long run |
|---|---|---|
| A buy costs at least its smallest leg and at most its largest leg (+2 units); a full set of one share per bucket costs one; buying more never costs less | 256 | 100,000 |
| Convexity: the second block of δ shares in a bucket costs at least the first | 256 | 100,000 |
| A buy sold straight back returns at least 2 base units less than it cost, before fees (never a profit) | 256 | 100,000 |
| Splitting a buy into two never makes it cheaper | 256 | 100,000 |
| Prices are in [0, 1]; at the 1e7 odds scale they sum to 1 within n units and never above; at 1e18 within 1e-12 | 256 | 100,000 |
| Solvency: deposit `b·ln(1/p_min)` plus what the shares cost covers the largest payout, for any outstanding shares | 256 | 100,000 |
| Whole market, settled: random `b`, fee (0 to 10%), 2 to 16 buckets and prior; up to 40 random buys, sells and waits by three traders. After every trade: contract balance = collateral + fees, collateral ≥ every bucket's shares, odds sum to 1, the forecast stays inside the bucket range and equals `lastprice`. After settling on the signed open: winners are paid exactly the winning shares and the contract ends at exactly 0 | 48 | 500 |
| Whole market, voided: same trading, then `void_market`. Every refund is paid in full at the frozen prices (the reserve never runs short), refunds never exceed collateral, the funder's withdrawal (before or after the refunds) is never negative, and the contract ends at exactly 0 | 48 | 500 |

### Weekend Guard

| Invariant | CI cases | Long run |
|---|---|---|
| The band clamp never leaves `reference ± band`, is the identity inside it, and reports clamping exactly when it changed the value | 1,024 | 1,000,000 |
| The TWAP ignores points stamped `now` (trades in the same transaction): same price and anchor with or without them | 1,024 | 1,000,000 |
| The TWAP lies between the smallest and largest point it uses, is anchored at or before the period start, and is unavailable exactly when the history does not reach back that far | 1,024 | 1,000,000 |
| A push held for h of the period's p seconds moves the average by exactly h/p of the push | 1,024 | 1,000,000 |
| Closed calendar with up to 16 random closures: a time is closed iff it is in a weekend or a closure; every moment from the window start to now is closed and maps to the same start (a window never splits) | 1,024 | 1,000,000 |
| Cost-of-corruption check: refuses exactly when `cost < secured × ltv × step × safety` (rounded up); `capacity` is the exact borrowing threshold | 1,024 | 1,000,000 |
| A whole weekend: random band (0.01% to 50%), step cap, minimum interval, Refuse or Clamp, Strict or Hold, an optional Monday holiday; up to 60 random mark moves (−99% to +10,000%), same-transaction pushes, refreshes and waits. Every stored step is within the cap of the previous one (the first from Friday's reference) and at least `min_interval` later; a same-transaction push never changes what is stored; a served weekend price is always inside the band; a held price is exactly the last price the guard served, with its own timestamp; Strict never serves a stale price | 64 | 1,000 |
| Cost-of-corruption on the real Weekend Bell Wasm: random depth, a random trade first, a random lender. `refresh_mark` refuses with `Unaffordable` exactly when the bell's own cheapest one-step `mark_cost` is below `required`, stores nothing when it refuses, and passes at exactly `required = cost` | 24 | 200 |

The earlier deterministic property tests (`props.rs`, `rules.rs`, `property_manipulation_is_bounded`) are unchanged.

### Do the tests catch bugs? (mutation check)

We put 15 small bugs into a copy of the contracts, one at a time, and ran only the property tests above.

| Bug put in | Caught by |
|---|---|
| Deposit 2% short of `b·ln(1/p_min)` | solvency, settled market, voided market |
| Sell proceeds rounded up instead of down | round trip |
| Sell proceeds add the rounding guard instead of withholding it | round trip |
| Void reserve 1% short | voided market |
| Refund not capped by the reserve, +1 unit | voided market |
| Forecast tails at ±300 bps instead of ±100 | settled market (forecast range) |
| No step cap in `refresh_mark` | whole weekend |
| No minimum interval | whole weekend |
| TWAP gives points stamped `now` one second of weight | 4 TWAP and weekend properties |
| Cost-of-corruption `required` rounded down | cost-of-corruption threshold |
| Check passes only at `required < cost` | cost-of-corruption on the real bell (the exact-boundary case) |
| Closure calendar walks back only one step | closed calendar |
| `Hold` serves a price one unit off the stored one | whole weekend |
| **Not caught:** no rounding guard (`ROUNDING_GUARD = 0`) | Buys still round up and sells down, so a round trip still cannot profit; the tests check that, not the extra unit |
| **Not caught:** buy cost rounded down, guard kept | Same: buy = floor + 1 and sell = floor − 1, still no profit |

## Fuzzing

`cargo-fuzz` needs nightly Rust and libFuzzer, which do not build on our Windows GNU toolchain, so we ran it on Linux (WSL2 Ubuntu, `nightly-2026-12-20`). Targets: [`contracts/fuzz/`](../contracts/fuzz/) (its own crate, not part of the contracts workspace or of CI).

```sh
cd contracts/fuzz
cargo +nightly fuzz run lmsr -- -max_total_time=2400
```

| Target | What it does | Result |
|---|---|---|
| `lmsr` | Random prior, `b` and up to 64 buys and sells inside the contract's bounds; after each trade: collateral covers every outcome, round trips never profit, prices sum to 1; any overflow panic is a finding | 2,860,800 runs, no failure |
| `payload` | Arbitrary bytes into both Pyth payload parsers (Weekend Bell's and the guard's). Neither may panic; both must accept and reject the same inputs and agree on every field they both read | 44,818,412 runs, no failure; the two parsers agreed on every input |
| `guard_rules` | Clamp, TWAP (including same-transaction points), closed calendar with 16 random closures, cost-of-corruption threshold | 23,659,971 runs, no failure |

## CoinFabrik Scout

We tried for about 1.5 hours and could not run Scout 0.3.19, so it found nothing because it never ran. What we tried:

- Windows (GNU toolchain): `cargo install cargo-dylint dylint-link cargo-scout-audit` fails building `windows-sys`/`getrandom`, which need `dlltool` and an assembler that this toolchain does not have.
- Linux (WSL2 Ubuntu): `cargo-dylint` and `dylint-link` 6.7.0 install with Rust 1.100.1. Scout's build script then installs the newest `dylint-link` again with its pinned `nightly-2025-09-18`, whose dependencies now need Rust 1.97, so it fails. We built Scout from its published source with that step skipped and it installed, but `cargo scout-audit` rebuilds the same step for its detector helper and fails the same way.

This is a toolchain problem in the current Scout release, not a result about our code. Running Scout is on the list for after the hackathon, on a clean Linux machine or in a CI job.

## cargo audit (RustSec)

`cargo audit` 0.23.0 (prebuilt release binary; building it from source on Windows GNU failed at `dlltool`), advisory database fetched 24 Dec 2026, 239 crates in `contracts/Cargo.lock`.

| Advisory | Crate | Where it comes from | Triage |
|---|---|---|---|
| RUSTSEC-2026-0387 (timing side channels) | `crypto-bigint` 0.5.5 | `soroban-env-host` → `elliptic-curve`; the host is only built for native tests (`soroban-sdk` `testutils`) | Accepted: not in any Wasm; our tests sign with a public test key |
| RUSTSEC-2026-0620 (AVX-512 scalar multiplication) | `curve25519-dalek` 4.1.3 | `soroban-env-host` → `ed25519-dalek`, native tests only | Accepted: not in any Wasm |
| RUSTSEC-2026-0543 (unmaintained) | `chrono` 0.4.46 | lockfile entry, not in the resolved native or Wasm graph | Accepted |
| RUSTSEC-2024-0436 (unmaintained) | `paste` 1.0.15 | proc macro of `ark-ff` under `soroban-env-host`, native tests only | Accepted |

`cargo tree -e normal --target wasm32v1-none -p <contract>` lists none of these four for any of the eight contracts. They go away when Stellar's `soroban-env-host` updates its dependencies.

## Clippy pedantic

`cargo clippy --workspace --all-targets -- -W clippy::pedantic`. CI already runs `cargo clippy --workspace --all-targets -- -D warnings` (the default lints) and that is clean. Pedantic adds:

| Lint | In contract source | Triage |
|---|---|---|
| `needless_pass_by_value` | 120 | False positive: Soroban entry points take `Env`, `Address`, `Vec` by value |
| `must_use_candidate` | 104 | Style. Contract functions are called through the host, where `#[must_use]` does nothing |
| `cast_lossless` | 44 | Style: widening casts (`u32 as i128`) that cannot lose data |
| `missing_errors_doc` | 38 | Docs: errors are documented once in `errors.rs` and INTERFACE.md |
| `cast_possible_truncation` / `cast_sign_loss` / `cast_possible_wrap` | 17 / 13 / 11 | Each reviewed. All are bounded by an earlier check: bucket counts ≤ 16, exponents in [−18, 0] (checked when the payload is read), `step_bps ≤ 5,000` (checked in `set_config`), `ref_exp − min(ref_exp, open_exp) ≥ 0`. The two `u64 as i64` / `u16 as i16` casts in the payload parsers are the intended two's-complement decoding; a wrapped price is ≤ 0 and rejected |
| `cast_precision_loss` | 6 | In `#[cfg(test)]` code inside `math.rs` (f64 cross-checks) |
| Other (12 lints, 1 to 4 each: `doc_markdown`, `manual_midpoint`, `items_after_statements`, …) | 22 | Style. `manual_midpoint` in `mids`: edges are within ±10,000 bps, so `(a + b) / 2` cannot overflow |

No source change was made for any of these, because every one would change the Wasm. If we touch the contracts again after the hackathon, we would add `#[must_use]` to the views and use `u32::try_from` where a bound is only implied.

## Deployed code unchanged

`stellar contract build --optimize --package <p> --out-dir <tmp>` (Stellar CLI 30.0.1, Rust 1.100.1), after all the changes above, compared with the committed `dist/` hashes:

| Package | Rebuilt sha256 | Committed file | Match |
|---|---|---|---|
| `weekend_bell` | `ae3cc74c47f3b962bb1f1d11281b1ac4fefe6ca96df06e1d24dec32d1badc925` | `weekend-bell/dist/weekend_bell.wasm.sha256` | yes |
| `wb_weekend_guard` (v2.2) | `44cc6799a5035d28d98009beb152a1cdceb101bb24a272cc41067b5b76f9fef7` | `weekend-guard/dist/wb_weekend_guard_v2_2.wasm.sha256` | yes |
| `wb_weekend_lender` | `7096f3a969084e0b88a17abf97a50c5db021865caa3062dce481dce18be4de82` | `weekend-guard/dist/wb_weekend_lender.wasm.sha256` | yes |
| `wb_grader` | `77ed7c34bef55ef411c3ff780fbb65a64d0306bab7c2f6c248223b95c7500259` | `wb-grader/dist/wb_grader.wasm.sha256` | yes |
| `wb_faucet` | `0d1c0c61f16d92a85dc01f51be2eed6aa91b86aa5d81e49c1a71e9fba8ff584a` | `faucet/dist/wb_faucet.wasm.sha256` | yes |
| `wb_mock_verifier` | `857207a5cce2824b33c165e48f0e3ebbda1b12e125bab4261de8c459d8d23de3` | `mock-verifier/dist/wb_mock_verifier.wasm.sha256` | yes |
| `wb_demo_attacker` | `c33f7276644984a516fcfa1aa5a785062554df4e0fb6dff50c7e71a6b89c2610` | `demo-attacker/dist/wb_demo_attacker.wasm.sha256` | yes |
| `wb_demo_raw_oracle` | `5dcf75299247f9faa60ff04b5c76d0794402ba72ac4b8e7268bc311d493654a8` | `demo-raw-oracle/dist/wb_demo_raw_oracle.wasm.sha256` | yes |

`npm run verify` compares the same files with the code on chain.

## Source verified by a third party (Soroban Verify)

[Soroban Verify](https://sv.blocksmith.co) by 57Blocks rebuilds a deployed contract from a public source tarball in its own sandbox and compares the bytes with the Wasm on chain. stellar.expert shows the result on the contract page. We submitted the deployed testnet contracts on 24 Dec 2026, from GitHub commit `4d7804a` (Guard v2.1 from `e753a8b`, Guard v1 from `e0435f0`).

| Contract | On-chain Wasm | Result |
|---|---|---|
| Grader (admin-less report card) [`CDVUMOJG…`](https://stellar.expert/explorer/testnet/contract/CDVUMOJGEJT666MASY47NQ37NG5CKND4RCSCLLBO5WNBWMWDTEXUCRTH) | `77ed7c34…` | **verified**, [result](https://sv.blocksmith.co/api/verification/v1/wasms/77ed7c34bef55ef411c3ff780fbb65a64d0306bab7c2f6c248223b95c7500259.json) |
| Faucet [`CAKVSSSX…`](https://stellar.expert/explorer/testnet/contract/CAKVSSSXMTLII76A5T2Z42AHCG2M5XGHA3UKLFLVXAHXO7EFO4DNQJEM) | `0d1c0c61…` | **verified**, [result](https://sv.blocksmith.co/api/verification/v1/wasms/0d1c0c61f16d92a85dc01f51be2eed6aa91b86aa5d81e49c1a71e9fba8ff584a.json) |
| Weekend Bell v3, Guard v2.1, Guard v2.2 demo, demo lender | see `npm run verify` | **mismatch** on the verifier's Linux (aarch64) builder |
| Guard v1 | | build failed (that commit's lockfile is stale) |

The mismatched contracts rebuild byte for byte on our machine (Windows, the same Stellar CLI 30.0.1 and Rust 1.100.1), and `npm run verify` checks their on-chain hashes against the committed `dist/` builds on every run. What differs on the verifier's builder is not yet known: the Wasm holds no file paths, and the build profile is deterministic (`codegen-units = 1`, `lto`, `strip`). After the freeze (28 Dec) we will build release Wasm on Linux in CI, so future deployments, and the upgradable guard, can be verified the same way.

## Not covered

- No third-party audit and no formal verification.
- The fuzzers cover the pure maths, the parsers and the guard rules, not whole contracts in a Soroban host (the property tests do that, with fewer cases).
- Pyth's signature verification is Pyth's contract; our tests use a mock verifier with the same check ([SECURITY.md](SECURITY.md)).
- The keeper (TypeScript) and the web app have their own tests but were not part of this run.
