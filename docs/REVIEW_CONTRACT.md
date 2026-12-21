# Weekend Bell contract: security review

Scope: `contracts/weekend-bell/src` (lib.rs, math.rs, payload.rs, oracle.rs, storage.rs, events.rs, errors.rs, tests), checked against SPEC.md (now `docs/SPEC.md`) and INTERFACE.md. soroban-sdk 30.0.0.
Reviewed 2026-12-17. No source files were changed.

**State of the suite.** `cargo test` passes all 29 tests, including the Wasm budget test. The proofs below come from a throwaway test module that used a mock verifier, which strips the 71-byte envelope, and the real fixtures. That module has been removed from the repo. The fixes have permanent regression tests in `src/test/review.rs`.

| # | Severity | Title |
|---|---|---|
| C1 | **Critical** | Two addresses can take the funder's deposit and honest traders' money from a voided market, at no risk |
| H1 | **High** | Anyone can take over `lastprice(symbol)` (the SEP-40 "weekend mark") and the market list for about 20 tokens |
| M1 | Medium | Markets whose open is already past (replay) or whose `close_ts` is after the open can be drained by anyone who knows the open |
| M2 | Medium | Several realistic oracle conditions make a market unsettleable, which forces a void (and with it C1) |
| M3 | Medium | `void_market` overflows when `close_ts` or `open_ts_us` is huge, so the deposit is locked forever |
| L1–L7 | Low / Info | TTL, parameter sanity, oracle freshness, publisher count, stored empty positions, views on closed markets |

---

## C1 (Critical): void refunds of `net_paid` can be gamed with two addresses

**Where**
- `lib.rs:236-239`: `sell` lowers `net_paid` below zero.
- `lib.rs:342-368`: `refund` pays `min(net_paid, collateral)`, first come first served.
- `lib.rs:379`: `withdraw_funder` (Voided) reserves only `Σ max(0, net_paid)`.
- `lib.rs:568-574`: `update_liability`.

**Root cause.** `net_paid` is netted per address, and refunds pay only the positive side, `max(0, net_paid)`. Profit already taken by an address that ends net-negative (by selling) is never clawed back. Splitting one strategy across two addresses therefore turns a zero-sum round trip into a claim on the pool. Because refunds are first come, first served, the attacker can also go ahead of honest traders.

**Scenario.** The attacker holds **no shares at close**, so there is no settlement risk:
1. Alice buys X shares of a cheap bucket.
2. Bob buys Y ≫ X shares of the same bucket, which pushes its price towards 1.
3. Alice sells X near 1, a profit of P that Bob's slippage pays for.
4. Bob sells Y. Both positions are now empty. Alice's `net_paid` is −P and Bob's is +P.
5. If the market settles, the attacker has lost only fees and rounding. If it is voided, the attacker calls `void_market` and then `refund(bob)` in the same ledger and gets `min(P, collateral)`.

P is not limited by the deposit. It grows with the attacker's capital, so after the deposit is gone Bob's refund continues into honest traders' collateral.

**Proof.** `poc_void_sybil_zero_exposure_theft`, TSLA_2026-01-05, b = 100 tokens, fee 1%. Carol (honest) buys 100 shares of bucket 5; Alice and Bob each do one round trip of 1000 and 3000 shares in bucket 0.
```
attacker cost if the market SETTLES (fees+rounding): 69.913344 tokens
deposit 4605170187 | carol paid 442539856 refund Ok(Ok(6966592)) | bob refund 5036361875
| funder withdraw 703515016 | attacker net gain 4337228435
```
The attacker gains **433.7 tokens** and risks 69.9. The funder loses its whole 460.5-token deposit and keeps only the fees. Carol paid 44.25 tokens and gets **0.70** back.

**Why voids are realistic.**
- 12 VOO weekends in `fixtures/pyth/_unusable_VOO_*` have an open message with **no price** (publisherCount 1). `settle` returns `BadPayload` forever on those, so a void is certain.
- Monday holidays: the keeper must move `open_ts` to Tuesday (as for the 2026-01-20 and 2026-02-17 fixtures), and the contract does not check this.
- Signer rotation or expiry, an exponent change (M2), or no keeper with an API key for 72 h.

The attack is a free option whose price is the fee. With fee_bps = 0 it costs nothing.

**Fix (recommended): refund at the frozen pre-void odds.** This is linear in shares, so splitting across addresses gains nothing, and it never depends on the order of refunds.
- At `void_market`, compute the prices at the last state. This equals the state at close, because nobody can trade after close.
  ```rust
  let p = math::prices(&math::state(&ln_prior(&m), &to_arr(&m.shares), m.b), math::SCALE); // 1e18
  storage::set_void_prices(&env, id, &to_vec(&env, &p));
  // reserved = ceil(Σ_i shares_i * p_i / 1e18) <= max_i shares_i <= collateral (Σ p_i <= 1)
  storage::set_liability(&env, id, reserved);
  ```
- In `refund`, pay `Σ_i floor(pos_i * p_i / 1e18)`. The bound is pos ≤ 1e18 and p ≤ 1e18, so each product is at most 1e36 and fits in i128. Then subtract the payment from `reserved`. Allow a refund whenever the position holds shares, and drop the `net_paid <= 0` check.
- In `withdraw_funder` (Voided), pay `collateral − reserved + fees`.

With this fix the round-trip attacker holds no shares and gets 0. Total refunds can never exceed collateral, because Σ_i S_i·p_i ≤ max S_i. The worst left over: an attacker who holds a large one-sided position through close avoids exit slippage and can take up to `b·ln(1/p_min)` of the deposit. That attacker carries full outcome risk if the market settles, so a void must be foreseeable for it to pay. To shrink this further, pay `min(max(0, net_paid), mark value)` per address. That is still bounded by the mark value and still sybil-safe for round trips.

Do **not** use "pro-rata `net_paid` over `collateral − deposit`". Running the same attack against it still moves value from Carol to Bob, in proportion to Bob's share of the liability.

Also delete the "in theory" wording in INTERFACE.md Deviation 7.

---

## H1 (High): anyone can hijack `lastprice(symbol)` and the market list

**Where**
- `lib.rs:80-153`: `create_market` is permissionless, `symbol` is never tied to `feed_id`, `edges_bps` are unbounded, and `close_ts` has no upper bound.
- `lib.rs:138`: `set_latest(symbol)` on every create.
- `lib.rs:460-472`: `lastprice`.
- `lib.rs:599-616`: `implied_open_of` can go negative or overflow.

**Scenario.** An attacker:
- calls `create_market(symbol = "TSLA", feed_id = 1363 /* QQQ */, b = 1 token, edges = ±500_000..900_000 bps, close_ts = u64::MAX)` with a genuine QQQ reference;
- buys 20 shares of bucket 0.

`lastprice(Other("TSLA"))` now returns the attacker's mark. The market never closes, so the mark stays until someone creates a newer "TSLA" market, and the attacker can simply create another.

The same trick inserts a fake "TSLA" market into `market_count()` enumeration, which the web app uses.

**Proof.** `poc_lastprice_hijack`:
```
legit mark Some(PriceData { price: 4382345966, ... })
hijacked mark Some(PriceData { price: -545692008392, ... }) cost 20.0000005 tokens
```
The result is a **negative** price of −54,569 USD, served as a SEP-40 price.

**Fix**
- Gate `create_market` on `admin.require_auth()`; the `admin` field exists but nothing uses it. Or keep an admin-set registry of `symbol → feed_id` plus a funder allowlist, and update `Latest` only for registered pairs.
- Bound `edges_bps` to `[-10000, 10000]`.
- Require `close_ts <= open_ts_us / 1e6` (see M1) and `close_ts <= now + 7 days`.
- Clamp `implied_open` to be at least 0.
- Require a minimum `b` (for example 50 tokens) before a market can feed `lastprice`.
- Have the web app filter markets by admin, or show the funder and feed.

---

## M1 (Medium): trading is allowed after the outcome is public

**Where.** `lib.rs:96`. This is Deviation 1: only `close_ts > now` and `ref_ts_us < open_ts_us` are checked.

**Scenario.** For any replay market (open in the past), and for any live market where the keeper sets `close_ts` after the open (a DST or timezone slip), the winning bucket is public. It is in `fixtures/pyth/index.json` in this repo. Anyone can buy that bucket, settle, and claim, which drains up to the deposit `b·ln(1/p_min)`.

**Proof.** `poc_known_outcome_drains_deposit`: on TSLA_2026-01-05 (+224 bps, bucket 7), buying 2,000 shares of bucket 7 and claiming gives **+212.6 tokens** profit out of the 460.5-token deposit. Larger buys approach the full deposit.

**Fix**
- Enforce the SPEC rule `close_ts * 1_000_000 <= open_ts_us` for normal markets.
- For the demo, add an explicit `replay: bool`, accepted only from the admin, stored in `Market` and shown in the UI ("demo, outcome is public"). Cap `b` for replay markets and exclude them from `lastprice`.
- Testnet tokens make this harmless today, but any bot can drain a judge's demo market mid-demo.

---

## M2 (Medium): oracle conditions that make a market unsettleable

**Where.** `lib.rs:272-274` and `oracle.rs:326-352`, plus `storage.rs:420-426`, where the verifier address cannot be changed.

Each of the following sends the market to void, and today a void means C1:
1. **No price in the open tick.** The open message can lack a price; this is real for the `_unusable_VOO` weekends. The result is `BadPayload` forever.
2. **Exponent change.** If Pyth changes the feed's exponent between Friday and Monday, `obs.exponent != m.exponent` gives `BadPayload` forever. The two prices could be compared after normalising both to 7 decimals (`to_decimals`) instead.
3. **Signer rotation or expiry, or a verifier upgrade.** Archived messages stop verifying, or `pyth` points to a dead contract, and the address cannot be updated.
4. **Off-grid `open_ts_us`.** If `open_ts_us` is not on the 200 ms grid, or falls on a holiday Monday, no message exists. The contract does not check `open_ts_us % 200_000 == 0`.

**Fix**
- Reject off-grid timestamps at create.
- Compare prices in a common decimal scale.
- Consider a bounded fallback: accept the first regular-session message with a price in `[open_ts, open_ts + 5 s]`, with a short challenge window in which anyone can replace it with a valid message carrying an earlier timestamp.
- Optionally let the admin update `pyth`. This adds trust, so document it.

---

## M3 (Medium/Low): `void_market` overflow locks the deposit

**Where.** `lib.rs:326-327`: `start + VOID_AFTER` overflows for `close_ts` (or `open_ts_us / 1e6`) close to `u64::MAX`. `overflow-checks = true` is set in release.

**Proof.** `poc_void_overflow` gives `void_market -> Err(Err(Abort))`. Such a market can never be voided or settled, because `settle` requires `now >= close_ts`, so the deposit is locked. Traders can still sell, because trading never closes.

**Fix.** Use `saturating_add` and bound `close_ts` (for example `<= now + 30 days`) and `open_ts_us` (for example `<= close_ts·1e6 + 7 days`).

---

## Low / Informational

**L1. TTL.**
- `bump_instance` runs only in the constructor and `create_market` (`lib.rs:69,139`). The instance (token, pyth, count) is archived after 60 days without a new market, even while trading or claims continue.
- `storage::market` and `storage::position` reads never extend TTL (`storage.rs:473-496`). A winner's `Position` is last extended at that user's last trade, so a claim more than 60 days later needs a restore. Since protocol 23 the restore happens automatically in the transaction, at the caller's cost. **No funds are lost.**
- Fix: call `bump_instance` in every state-changing entrypoint; in `settle` and `void_market`, extend the market to the maximum TTL; in `claim` and `refund`, extend the market. Instance storage does not grow, because per-symbol and per-market data is persistent.

**L2. Reference and open are not tied to a weekend.** Any regular-session reference with a timestamp below `open_ts_us` is accepted (`lib.rs:96,105`), including one from months earlier. Fix: require `open_ts_us - ref_ts_us <= 4 days` and both timestamps on the 200 ms grid, and show `ref_ts` in the UI.

**L3. `lastprice` reports the ledger time.** Its `timestamp` is the ledger time, not the time of the last trade (`lib.rs:470`), so stale marks look fresh to SEP-40 consumers. Fix: store a `last_trade_ts` in the market.

**L4. No publisher-count floor.** A one-publisher aggregate can settle a market; the VOO open had publisherCount 1. Fix: parse property 3 and require, for example, at least 3 publishers at both reference and open.

**L5. Empty positions stay in storage.** A position with all shares sold is kept, so rent keeps accruing, and today it can still be refunded, which is the vehicle for C1. With the C1 fix, delete it when all shares reach 0.

**L6. Views answer for closed markets.** `quote_buy`, `quote_sell` and `odds` answer for closed, settled and voided markets. `position` returns zeros for a market that does not exist instead of `NotFound`. These are UI hazards only.

**L7. `implied_open` can overflow.** `p7 * weighted` (`lib.rs:615`) can exceed i128 only with extreme edges and a very large mantissa at exponent 0. Bounding the edges (H1) removes this.

---

## Checked and found sound

- **Auth.**
  - `create_market` needs the funder; `buy`, `sell`, `claim` and `refund` need the user.
  - `withdraw_funder` is permissionless but pays only `m.funder`.
  - No path moves another user's position or funds.
- **LMSR maths** (`math.rs`).
  - Overflow: `shares·SCALE ≤ 1e36` and `b·d ≈ Δs·SCALE ≤ 1e36`, both under i128 max (1.7e38). Fees stay far below the limit. Overflow checks are on in release.
  - Domains: `ln` is only called on `p·1e18/1e4 > 0` and on LSE sums ≥ 1e18. `exp_neg` clamps to y ≤ 0 and returns 0 below −42.
  - Precision: the f64 cross-checks pass. The error for the largest b (1e15) is about 1e-2 base units, which the 1-unit guard covers.
  - Rounding: costs round up +1 and proceeds round down −1, so every round trip, and every split of a trade, loses money for the trader. C is a potential function, so no sequence of trades can extract value.
- **Solvency.**
  - `collateral = deposit + C(q) + rounding ≥ s_i` for every i, since `C(q) ≥ b·ln p_i + s_i` and the deposit is at least `b·ln(1/p_min)`. The check after each trade is redundant but harmless.
  - After settlement, `withdraw_funder` leaves exactly `shares[winning]` and `claim` lowers both values together.
  - Double claims are impossible (the position is deleted). A claim after the funder withdraws is fine.
  - Proven in the existing `withdraw_before_claims_keeps_winners_whole` test and by the drained-to-zero assertions.
- **Oracle parser.**
  - Truncation, trailing bytes, unknown ids (above 13), over-length input, zero or negative price and a missing exponent are all rejected.
  - With several feeds in one payload the first copy of the feed wins; with a duplicate property the last copy wins. Both are acceptable because the payload is signed by Pyth.
  - The timestamp, channel, feed and session checks make the settlement message unique, so a valid message for another timestamp, feed, session or channel is rejected (tests cover each).
  - The reference cannot be manipulated beyond the funder's choice of timestamp (L2).
- **Lifecycle.**
  - Trading needs Open and `now < close_ts`.
  - Settle needs Open and `now >= close_ts`.
  - Void needs Open plus the deadline; `settle` and `void_market` are mutually exclusive.
  - Refund only in Voided, claim only in Settled.
  - Market ids are sequential, and a missing id gives `NotFound`.
- **Events and errors.** They match INTERFACE.md: topics `("wb", name, id)`, map data, error codes 1–16.
