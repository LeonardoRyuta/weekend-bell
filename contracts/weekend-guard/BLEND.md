# A Blend v2 pool priced by Weekend Guard v2 (testnet)

A real Blend v2 lending pool on Stellar testnet uses **Weekend Guard v2** as its oracle. It takes test wbTSLA as collateral and lends test USDC. On a weeknight, when the v1 guard returns `None`, it lent against the guard's held price. Every id and transaction is in [`deployment.v2.testnet.json`](deployment.v2.testnet.json); the steps are in [`scripts/blend-pool.sh`](scripts/blend-pool.sh).

| | Id (testnet) |
|---|---|
| Blend pool `WeekendGuard` (status 0, active) | `CDSZ2MMAW4TR2XCOGRCZ4D3XQ7Q74UPOV3VOSIX4CY3NHYJOI2T43HTZ` |
| Its oracle: Weekend Guard v2 | `CCIMYFD65BWZUU7W3J74MAHGOQDZZ4CKVREPF725S3CE2F3IUZ5JXQV5` |
| Backstop / pool factory / emitter | `CCWREBNM…AS27` / `CDGIJCN5…TIAF` / `CCCEUESJ…FVSM` |
| BLND:USDC comet LP (from Blend's comet factory) | `CA3RXYGK4QPWAQQ5RZCG2ORQVZFDNQBUWJ4XYGQNI67HC4VNT5XXXF7N` |

## Why Blend needed a v2 guard

Blend v2 reads every price through `Pool::load_price` ([`pool/src/pool/pool.rs`](https://github.com/blend-capital/blend-contracts-v2/blob/main/pool/src/pool/pool.rs)):

```rust
let price_data = oracle_client.lastprice(&Asset::Stellar(asset.clone())).unwrap_optimized();
if price_data.timestamp + 24 * 60 * 60 < e.ledger().timestamp() || price_data.price <= 0 {
    panic_with_error!(e, PoolError::InvalidPrice);
}
```

- A `None` makes the whole transaction revert: borrows, withdrawals and liquidations alike.
- The v1 guard returns `None` every weeknight (it serves Pyth only while 5 minutes fresh) and on holidays. A Blend pool on v1 would stop for about 17.5 hours of every weekday.

Guard v2 adds three things. All three are off by default, so a v1 configuration behaves exactly as before:

- **`Mode::Hold`:** when no source passes the guards, `lastprice` returns the newest price the guard served, with its true timestamp (`Verdict::Held`). Blend's own 24-hour rule then decides. Refused weekend marks are never recorded, so a held price always passed the guards when it was first served.
- **Market closures:** the admin sets holidays and early closes. A closure that touches a weekend joins it into one window, so the forecast covers Christmas Day, from Thursday's 18:00 UTC early close onwards.
- **Fixed prices:** the test USDC is priced at exactly $1.0000000, so one oracle prices both sides of the pool.

The caps are unchanged: each weekend step moves at most 3%, and the price stays within ±10% of Friday's close. The tests named below cover each case, with Blend's `load_price` rule copied into `blend_load_price`:

- `weeknight_strict_refuses_but_hold_serves_the_close_with_its_true_timestamp`
- `monday_handoff_strict_gap_hold_bridges_then_pyth_wins`
- `christmas_closure_joins_the_weekend`
- `hold_keeps_the_caps_under_a_100x_push_for_a_whole_weekend`
- `fixed_price_assets`

## What happened on chain (Wed 23 Dec 2026, about 02:08 UTC, a weeknight)

1. A Pyth Pro regular-session message from Tue 22 Dec 20:59:59 UTC was stored with `refresh`: TSLA at $392.11 ([tx](https://stellar.expert/explorer/testnet/tx/c8ce77dded16918520fbc41ef8acfba05d3c3e243760e79f2fed7f26c49248e8)).
2. At 02:05 UTC the two guards answered differently:
   - v2 `quote(wbTSLA)` returned `Held {3921100000, 1797973199}`;
   - the v1 guard returned `StalePrice, None`.
3. The lender supplied 1,000 USDC ([tx](https://stellar.expert/explorer/testnet/tx/f9a08928e2f5dc73629c94a8fe77ad82cd5b4005c48296f992c47e11a8e4b34e)).
4. The borrower supplied 10 wbTSLA as collateral and borrowed 500 USDC in one `submit` ([tx](https://stellar.expert/explorer/testnet/tx/f7b26490ede55cc303dcbc31355e399f00fd5e49117ffa704279c5bf0de9739e)). `get_positions` returns `collateral {0: 100000000}`, `liabilities {1: 5000000000}`.
5. **The limit was priced from the guard.** A second borrower posted 1 wbTSLA. The limit is 1 × $392.11 × 0.50 (c_factor) × 0.95 (l_factor) = $186.25.
   - Borrowing 186 USDC succeeded ([tx](https://stellar.expert/explorer/testnet/tx/ef6016ace9fb0f40cd07ae20e01bd2d908e8e11f980794ce32a9a295dc419caa)).
   - Borrowing 187 USDC was rejected in simulation with `Error(Contract, #1205)` (`InvalidHf`).

Price data: Pyth Pro (Pyth Network).

## Why our own backstop, and what it takes to use Blend's

The pool, pool factory, backstop and emitter run **Blend's own Wasm**, deployed from the code hashes Blend uploaded to testnet. They are not forks. We deployed our own backstop only because of how a pool is activated:

- A Blend pool can borrow only in status 0 or 1. To leave setup, its backstop deposit must meet `blnd^4 × usdc ≥ 100k^5` (whole tokens; `calc_pool_backstop_threshold` in `pool/src/pool/status.rs`), and less than 50% may be queued for withdrawal.
- On **Blend's shared testnet backstop** (`CBDVWXT4…CLZA`), whose comet holds 13.7M BLND and 1.02M USDC, that means about **20.9k LP tokens, or about 168k BLND and 12.5k USDC**.
- Blend's testnet faucet pays 5,000 BLND and 1,000 USDC once per account, so activation would take about 34 faucet accounts. We did not do that.
- On mainnet, a pool's backstop is funded by its backers, so the same threshold applies with real BLND:USDC LP.

To move this pool to Blend's testnet backstop, deposit the LP above to `CBDVWXT4…CLZA` for a pool deployed from Blend's factory (`CDV6RX4C…NTF6`), with the same oracle and reserves.

## Keeping it priced

A held price lasts 24 hours under Blend's rule. Someone has to keep the guard fresh:

- **Weekdays:** `refresh` with a Pyth regular-session message at least once a day, e.g. at the US close. A weekday-session refresh every 30 minutes keeps prices current.
- **Weekends and closures:** `refresh_mark` at least hourly. Each snapshot must pass the 3% step cap and the ±10% band.

`scripts/guard-keeper.mjs` does both:

```bash
GUARD_DEPLOYMENT=../deployment.v2.testnet.json SOURCE=<identity> node guard-keeper.mjs pyth|mark|quote
```

Without refreshes the pool keeps working until the newest held price is 24 hours old. After that Blend refuses to price wbTSLA until the next refresh, which is Blend's own rule doing its job.

## Attack real Blend: two pools, one push

`npm run demo:attack:blend` (about 7 minutes, no wallet or key; [tools/attack-blend.ts](../../tools/attack-blend.ts)) deploys **two** fresh Blend v2 pools the same way as `scripts/blend-pool.sh` (Blend's own Wasm, our test BLND, comet and backstop), with the same reserves and the same collateral. Only the oracle differs:

- pool **"raw"** reads the raw forecast: Weekend Bell's `lastprice` through a thin SEP-40 adapter ([`contracts/demo-raw-oracle`](../demo-raw-oracle/src/lib.rs), which adds a $1 test USDC), the "price from a thin market" design the YieldBlox pool was drained through;
- pool **"guarded"** reads a demo Weekend Guard **v2.2** with the [cost-of-corruption check](README.md#v22-a-cost-of-corruption-check-and-capacity-demo-instances-only) on: $100k secured (the wbSYN supply cap × $100), LTV 85.5% (0.90 × 0.95).

The attacker posts 100 wbSYN ($10,000) in each and pushes the forecast +20% (b = 300 USDC). Run of 23 Dec 2026 ([TESTNET_LOG](../../docs/TESTNET_LOG.md#attack-real-blend-two-blend-v2-pools-one-push-23-dec-2026)):

| | Pool "raw" | Pool "guarded" |
|---|---|---|
| Price Blend reads after the push | $120.00 | $100.00 (`Held`: the guard refused the step, `#15 Unaffordable`) |
| Borrow 10,259 USDC | **lent** ([tx](https://stellar.expert/explorer/testnet/tx/54498a034a6bf4a1b75f5b5daedcdc8745c21d52f8a9ebe58882ec9fcb2cf8a4)) | **refused by Blend: `Error(Contract, #1205)` InvalidHf** |
| Borrow at the honest limit (8,549) | not needed | lent ([tx](https://stellar.expert/explorer/testnet/tx/399cf9d632bb448ae36fd7d0beb8f84af8a0a9b94e1b04fe2327069761053ede)) |
| After the attacker sells back (net cost 18.27 USDC of fees) | 10,259 USDC of debt on $10,000 of collateral | 8,549 USDC of debt, within the honest limit |

Why the guard refused: moving this forecast by one 3% step needed only 27.85 USDC of capital, while one step could move 2,565 USDC of borrowing against a $100k pool. `capacity(wbSYN)` was 928 USDC. With the check set to a lender within capacity (secured = capacity / LTV), the same `refresh_mark` was accepted, capped at one step ($103.00, [tx](https://stellar.expert/explorer/testnet/tx/a63e9f9ac780dc1a28b1da4b88eb83181c902512253471d18dddac1655892ccf)), and Blend still refused the 10,259 borrow with `#1205`.

Honest limits of this demo: prices are synthetic (MOCK verifier); the ranges are wider than the live ones (±20% outer edges; a live forecast stops at about ±7%); the guard averages over 60 s instead of the live 300 s and steps every 60 s; and the raw pool's over-borrow is shown with a push held for a minute, though it would work in one transaction (buy, borrow, sell), which is how the YieldBlox pool was drained.
