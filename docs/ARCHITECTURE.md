# Architecture

Weekend Bell has four parts.

- **On chain:** the market contract `weekend_bell` (v3), and **Weekend Guard**, a SEP-40 oracle router that a lending pool can read, with a demo lender.
- **Off chain:** a keeper that carries Pyth's signed messages to the contract (run by hand for live weekends, and by GitHub Actions every 30 minutes for the practice sandbox), and a web app for traders, hosted on GitHub Pages.
- **External contracts** it relies on: Pyth's Lazer verifier and Stellar Asset Contract (SAC) tokens (test USDC as collateral, wbTSLA/wbQQQ/wbVOO test stocks for the lender).

```mermaid
flowchart TB
  subgraph pyth[Pyth Pro]
    API[REST API<br/>/v1/price, /v1/latest_price<br/>needs API key]
  end
  subgraph repo[This repo]
    FX[(fixtures/pyth<br/>local archive, not in git)]
    SY[Synthetic signer<br/>test key, demo default]
    K[keeper/<br/>TypeScript CLI<br/>+ GitHub Actions cron]
    W[web/<br/>React, Privy,<br/>Stellar Wallets Kit]
  end
  subgraph chain[Stellar testnet]
    WB[weekend_bell]
    V[Pyth Lazer verifier<br/>CAYFT5JE…RU52]
    MV[wb_mock_verifier<br/>synthetic mode only]
    T[USDC SAC]
    F[wb_faucet<br/>CAKVSSSX…QJEM]
    G[Weekend Guard<br/>CBHKP3SA…VHRBT]
    L[demo lender]
  end
  API -->|signed leEcdsa bytes| K
  FX -->|operator replays| K
  SY -->|npm run demo without a key| K
  K -->|create_market, settle,<br/>set_feed, bots| WB
  W -->|buy, sell, claim, refund<br/>simulate: quote_buy, odds, position| WB
  WB -->|verify_update| V
  WB -.->|verify_update, synthetic deployments| MV
  W -->|drip| F
  F -->|transfer| T
  WB -->|transfer| T
  G -->|lastprice weekend mark| WB
  G -->|refresh: verify_update| V
  L -->|lastprice| G
```

## Contract: `contracts/weekend-bell` (v3)

| File | Role |
|---|---|
| `lib.rs` | Entry points: admin (`set_feed`, `set_verifier`, `map_asset`), lifecycle (`create_market`, `buy`, `sell`, `settle`, `settle_late`, `claim`, `void_market`, `refund`, `withdraw_funder`), views (`get_market`, `odds`, `quote_buy`, `quote_sell`, `position`, `implied_open`, `mark_cost`) and the SEP-40 surface (`base`, `assets`, `decimals`, `resolution`, `price`, `prices`, `lastprice`) |
| `math.rs` | LMSR in i128 fixed point (1e18): `exp`, `ln`, log-sum-exp, cost, prices |
| `payload.rs` | Pure-Rust parser for Pyth's inner payload (property ids 0–13, including `feedUpdateTimestamp`) |
| `oracle.rs` | Cross-contract call to the verifier (`try_invoke_contract`), field checks and the v3 freshness rule |
| `storage.rs` | Instance (admin, token, verifier, count), persistent markets, positions, feed registry, token→symbol map, latest market and the 32-point mark history per symbol, with TTL extension |
| `events.rs`, `errors.rs` | Events `("wb", name, id)` and error codes 1–22 |
| `src/test/` | Unit, property, settlement, v3 (stale open, buckets, SEP-40, `mark_cost`), review regressions and a budget test: 58 tests. On a fresh clone they run on synthetic signed payloads (`contracts/pyth-sign`). When the private local archive `fixtures/pyth/` exists, they also settle every archived real open, and the 8 stale VOO weekends through `settle_late`. |

- **Other contracts in `contracts/`:**
  - `weekend-guard` (`wb_weekend_guard`, 31 tests) and `weekend-guard/lender` (`wb_weekend_lender`, 4 tests): see [`contracts/weekend-guard/README.md`](../contracts/weekend-guard/README.md).
  - `mock-verifier` (`wb_mock_verifier`): a stand-in for Pyth's verifier with the same envelope, the same hash and the same recovery. It trusts one test key and is used only for synthetic deployments (the practice sandbox and the keyless demo).
  - `faucet` (`wb_faucet`): drips 1,000 test USDC per address per 24 h. The recipient signs.
  - `pyth-sign`: a host-side signer for tests.
- The full v3 interface is in [`contracts/weekend-bell/INTERFACE.md`](../contracts/weekend-bell/INTERFACE.md).
- The prebuilt Wasm (`dist/weekend_bell.wasm`, 51,655 bytes) has its sha256 in `dist/weekend_bell.wasm.sha256`. CI and the demo check it.

**State**
- The contract keeps one `Market` record per market, holding:
  - parameters: symbol, feed, reference, open time, close time, b, fee, edges and prior
  - running totals: outstanding shares per range, collateral, fees and deposit
  - status and result
  - v2 fields: `replay`, `min_publishers`, `created_at` and `last_trade_ts`; v3: `settle_ts_us`
- Each user has one `Vec<i128>` of share counts per market, one per range (2–16 ranges; 11 by default, 12 with a 0 bps edge for exact Higher/Lower presets).
- No order book, no off-chain matching: every trade is priced by the contract.

**Trust**

| Role | Can | Cannot |
|---|---|---|
| Admin | create markets (with a funder), register symbol→feed and token→symbol, replace the verifier address | move user funds, change a market's parameters, pick a result |
| Funder | deposit the maximum loss; withdraw the rest plus fees after settle or void | withdraw before the market ends |
| Anyone | `settle` / `settle_late` with valid signed messages, `void_market` after the deadline, `withdraw_funder` (always pays the funder) | settle with any message other than the one exact open message (or, for a provably stale open, the one 09:35:00.000 message) |
| Users | `buy`, `sell` before the close; `claim` or `refund` their own position | touch another user's position |

## Keeper: `keeper/`

A TypeScript CLI on `@stellar/stellar-sdk` (`src/cli.ts` dispatches to `src/commands/*.ts`; ESLint, `tsc` and 19 unit tests in CI). Each command reads, simulates, signs and sends transactions and waits for the result.

- `demo`: the fresh-clone path. Throwaway keys, no Stellar CLI. With `PYTH_API_KEY` it uses real Pyth data and Pyth's verifier; without one, the synthetic oracle.
- `open-weekend`: computes the New York schedule (holidays, early closes) and fetches the Friday reference, stepping back 200 ms if that message is not regular-session. v3 markets default to 12 ranges with a 0 bps edge.
- `settle`: fetches the 09:30:00.000 message with `feedUpdateTimestamp`; if it is stale, fetches the 09:35:00.000 message and calls `settle_late`.
- `bots`: the labelled weekend crowd (two Sunday-perp-signal bots and a noise trader); `scoreboard`: writes `web/public/scoreboard.json` (derived numbers only, no prices).
- `sandbox:deploy` / `sandbox:cycle`: the rolling practice sandbox. `.github/workflows/sandbox-keeper.yml` runs `sandbox:cycle` at :02 and :32 every hour: it settles finished rounds on a synthetic signed open, withdraws, and opens the next SYNTH_A/B/C round.
- `deploy`, `replay`, `claim`, `faucet`, `status`, `fetch-pyth`, `extend-ttl`.

The keeper holds no special power over results. The contract checks every byte it carries. If no keeper runs, anyone with a Pyth key can call `settle`. If nobody does for 72 h, anyone can void the market.

See [`keeper/README.md`](../keeper/README.md).

## Web app: `web/`

Vite + React 19 + TypeScript on `@stellar/stellar-sdk`, hosted at https://leonardoryuta.github.io/weekend-bell/ by `.github/workflows/pages.yml`.

- **Pages:** Markets (practice and live, with a countdown to the next bell), Market detail, Scoreboard (`#/scoreboard`), How it works.
- **Market detail:**
  - **Pick a price range** (click one or more ranges, or the Higher / Lower / Flat / Big move presets) or **Draw the odds** (drag bars; the app buys only where your drawing is above the market).
  - A plain-language ticket: "If X opens between $a and $b on Monday you receive $c. You pay $d now. Max loss $d."
  - The position, the weekend-mark panel (`lastprice` via SEP-40) and, after settlement, the verified open with a link to the settle tx and **Claim**.
- **Wallets:** Google or email sign-in through Privy (an embedded Stellar wallet; shown when `VITE_PRIVY_APP_ID` is set), a **quick demo wallet** (a throwaway key kept in the browser, test only), or a browser extension through Stellar Wallets Kit: Varial (formerly Freighter), xBull, Lobstr, Albedo, Rabet, Hana. One-click setup does friendbot, the USDC trustline and the faucet drip.
- Screens (practice markets, synthetic prices): [market list](screenshots/practice-markets.jpg), [ticket](screenshots/pick-range-ticket.jpg), [sign-in options](screenshots/sign-in-options.jpg), [weekend mark](screenshots/weekend-mark-panel.png), [scoreboard](screenshots/scoreboard.jpg).
- **Reads:** contract simulations; settle tx links come from RPC `getEvents`. There is no off-chain indexer.
- **Quotes:** a trade is planned locally with the same LMSR maths, then quoted exactly by `quote_buy`, and submitted with a 1% slippage guard (`max_cost` / `min_return`).
- **Deployments:** the hosted site lands on the practice sandbox (`?deployment=sandbox`); the toggle switches to the live v3 deployment (`?deployment=main`). `?deployment=demo` reads your own `npm run demo`; `?mock=1` is an offline mock with invented instruments.
- **Attribution:** Pyth credit is shown wherever Pyth-verified prices appear (`PythCredit`).

## Data flow for one weekend

```mermaid
sequenceDiagram
  participant P as Pyth Pro API
  participant K as Keeper (anyone)
  participant WB as weekend_bell
  participant V as Pyth verifier
  participant U as Trader
  Note over K: Friday after 16:00 ET
  K->>P: price at Fri 15:59:59.800 ET (leEcdsa)
  K->>WB: create_market(ref_payload, open_ts, close_ts, b, fee, edges, prior)
  WB->>V: verify_update(ref_payload)
  V-->>WB: inner payload
  WB->>WB: check ts, channel 3, feed, regular session; take deposit
  Note over U: Weekend
  U->>WB: buy / sell (LMSR, fully paid)
  Note over WB: Sunday 18:00 ET, trading closes
  Note over K: Monday 09:30:00.000 ET
  K->>P: price at Mon 09:30:00.000 ET
  K->>WB: settle(open_payload)
  WB->>V: verify_update(open_payload)
  V-->>WB: inner payload
  WB->>WB: ts == open_ts exactly, channel, feed, session 0, publishers >= 3, fresh -> winning range
  Note over K,WB: If the 09:30:00.000 price is stale: settle fails (StaleOpen), keeper calls settle_late with the 09:35:00.000 message
  U->>WB: claim -> 1 USDC per winning share
```
